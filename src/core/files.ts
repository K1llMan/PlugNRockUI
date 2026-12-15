import { open } from '@tauri-apps/plugin-dialog';

import type { LoadedSong } from '../types';
import { SESSION } from './session';
import { LOCAL } from './songSource';
import { STATE, FLAGS } from './state';
import { ui, busy, idle, notice, lockInput, showHint } from './store';
import { ENGINE } from './audio';
import { FileAdapters } from './files/adapters';
import { processCDLC } from './files/worker/cdlcWorker';
import type { IFileSource } from './files/interfaces';
import { getLocaleDict } from './util';

export async function processSource(source: IFileSource) {
  if (FLAGS.opening)
    return;

  const noticeMessages = getLocaleDict('notice');

  FLAGS.opening = true; 
  lockInput(true);
  let cleared: Promise<void> = Promise.resolve();
  try {
    const faded = await ENGINE.fadeOutPlaying();
    if (STATE.playing) 
      ENGINE.pause();
    showHint(false);
    try { 
      ENGINE.init(); 
      ENGINE.ctx!.resume(); 
    } catch { /* без звука */ }

    let song: LoadedSong | null = null;
    cleared = SESSION.fadeTo(0).then(() => { 
      SESSION.restChart(); 
      STATE.visTo = 1; 
      ui.set({ title: source.name, artist: 'opening…', album: '' }); 
    });

    if (faded) { 
      idle(); 
      await cleared; 
      await SESSION.cameraAtRest(); 
    }

    busy(`${noticeMessages.reading} ${source.name}…`);
    try {
      song = await processCDLC(source);
    }
    catch (e) {
    }

    if (song) {
      await cleared;
      const old = LOCAL.cover;
      LOCAL.payload = song.payload; 
      LOCAL.cover = song.cover; 
      LOCAL.audio = song.audio; 
      LOCAL.stems = song.stems;
      if (old.startsWith('blob:') && old !== LOCAL.cover) 
        setTimeout(() => URL.revokeObjectURL(old), 2000);
      await SESSION.showSong();
      return;
    }
    LOCAL.payload = null; 
    LOCAL.audio = null; 
    LOCAL.stems = null;
    await cleared; 
    await SESSION.showSong();
  } catch (err) {
    let back = false;
    try { await cleared; await SESSION.showSong(true); back = true; } catch { /* песни не было */ }
    notice(`${noticeMessages.cantOpen} ${(err as Error).message}`);
    setTimeout(idle, 8000);
    if (!back) { ui.set({ title: noticeMessages.noSongTitle, artist: noticeMessages.noSongInfoHint }); showHint(true); }
  } finally { 
    FLAGS.opening = false; 
    lockInput(false); 
  }  
}

export const pickFiles = async () => {
  const path = await open({
    multiple: false,
    directory: false,
    filters: [
      {
        name: 'Arrangements',
        extensions: ['psarc', 'xml', 'feedpak', 'sloppak', 'json']
      }
    ]
  });

  if (!path) return;
  processSource(await FileAdapters.fromTauriPath(path));
}
