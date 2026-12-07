import { open } from '@tauri-apps/plugin-dialog';
import { getIntlayer } from 'intlayer';

import type { LoadedSong } from '../types';
import { LOCAL, showSong, restChart, fadeTo, cameraAtRest } from './session';
import { STATE, FLAGS } from './state';
import { ui, busy, idle, notice, lockInput, showHint } from './store';
import { audioInit, AUDIO, pause, fadeOutPlaying } from './audio';
import { FileAdapters } from './files/adapters';
import type { IFileSource } from './files/interfaces';
import { processCDLC } from './files/worker/cdlcWorker';

const noticeMessages = getIntlayer('notice');

export async function processSource(source: IFileSource) {
  if (FLAGS.opening)
    return;

  FLAGS.opening = true; 
  lockInput(true);
  let cleared: Promise<void> = Promise.resolve();
  try {
    const faded = await fadeOutPlaying();
    if (STATE.playing) 
      pause();
    showHint(false);
    try { 
      audioInit(); 
      AUDIO.ctx!.resume(); 
    } catch { /* без звука */ }

    let song: LoadedSong | null = null;
    cleared = fadeTo(0).then(() => { 
      restChart(); 
      STATE.visTo = 1; 
      ui.set({ title: source.name, artist: 'opening…', album: '' }); 
    });

    if (faded) { 
      idle(); 
      await cleared; 
      await cameraAtRest(); 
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
      await showSong();
      return;
    }
    LOCAL.payload = null; 
    LOCAL.audio = null; 
    LOCAL.stems = null;
    await cleared; 
    await showSong();
  } catch (err) {
    let back = false;
    try { await cleared; await showSong(true); back = true; } catch { /* песни не было */ }
    notice(`${noticeMessages.cantOpen} ${(err as Error).message}`);
    setTimeout(idle, 8000);
    if (!back) { ui.set({ title: 'Play Song', artist: 'no song open' }); showHint(true); }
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
