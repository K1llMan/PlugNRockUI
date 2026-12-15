import { open } from '@tauri-apps/plugin-dialog';

import type { LoadedSong } from '../types';
import type { App } from './app';
import { FileAdapters } from './files/adapters';
import { processCDLC } from './files/worker/cdlcWorker';
import type { IFileSource } from './files/interfaces';
import { getLocaleDict } from './util';

export async function processSource(source: IFileSource, app: App) {
  if (app.flags.opening)
    return;

  const noticeMessages = getLocaleDict('notice');

  app.flags.opening = true;
  app.ui.lockInput(true);
  let cleared: Promise<void> = Promise.resolve();
  try {
    const faded = await app.engine.fadeOutPlaying();
    if (app.state.playing)
      app.engine.pause();
    app.ui.showHint(false);
    try {
      app.engine.init();
      app.engine.ctx!.resume();
    } catch { /* без звука */ }

    let song: LoadedSong | null = null;
    cleared = app.session.fadeTo(0).then(() => {
      app.session.restChart();
      app.state.visTo = 1;
      app.ui.set({ title: source.name, artist: 'opening…', album: '' });
    });

    if (faded) {
      app.ui.idle();
      await cleared;
      await app.session.cameraAtRest();
    }

    app.ui.busy(`${noticeMessages.reading} ${source.name}…`);
    try {
      song = await processCDLC(source);
    }
    catch (e) {
    }

    if (song) {
      await cleared;
      const old = app.local.cover;
      app.local.payload = song.payload;
      app.local.cover = song.cover;
      app.local.audio = song.audio;
      app.local.stems = song.stems;
      if (old.startsWith('blob:') && old !== app.local.cover)
        setTimeout(() => URL.revokeObjectURL(old), 2000);
      await app.session.showSong();
      return;
    }
    app.local.payload = null;
    app.local.audio = null;
    app.local.stems = null;
    await cleared;
    await app.session.showSong();
  } catch (err) {
    let back = false;
    try { await cleared; await app.session.showSong(true); back = true; } catch { /* песни не было */ }
    app.ui.notice(`${noticeMessages.cantOpen} ${(err as Error).message}`);
    setTimeout(() => app.ui.idle(), 8000);
    if (!back) { app.ui.set({ title: noticeMessages.noSongTitle, artist: noticeMessages.noSongInfoHint }); app.ui.showHint(true); }
  } finally {
    app.flags.opening = false;
    app.ui.lockInput(false);
  }
}

export const pickFiles = async (app: App) => {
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
  processSource(await FileAdapters.fromTauriPath(path), app);
}
