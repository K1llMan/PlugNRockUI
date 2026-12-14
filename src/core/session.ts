import type { Arrangement, SongPayload } from '../types';
import type { EngineState } from './state';
import { ui, busy, idle, notice, showHint, lockInput } from './store';
import { AUDIO, loadAudio, pause, play, seek, setWaiting } from './audio';
import { buildPhrases, loadSongData, resetLyricTold, selectArrangement, resetHud, applyOffset } from './chart';
import { SEL } from './loop';
import { REST_HEAD_START } from './const';
import { resize } from '../render/surface';
import { camera } from '../render/camera';
import { startFrames } from './frame';
import { SYNTH } from './synth';
import { loadPrefs } from './prefs';
import { TauriContext } from './tauri/tauriContext';
import { getLocaleDict } from './util';

export const LOCAL: {
  payload: SongPayload | null;
  cover: string;
  audio: Blob | null;
  stems: Map<string, Blob> | null;
} =
{
  payload: null,
  cover: '',
  audio: null,
  stems: null
};

let firstSong = true;

export function fadeTo(state: EngineState, v: number) {
  state.visTo = v;
  return new Promise<void>((res) => {
    const t0 = performance.now();
    const chk = () => { if (Math.abs(state.vis - v) < 0.01 || performance.now() - t0 > 900) { state.vis = v; res(); } else setTimeout(chk, 40); };
    chk();
  });
}
export const cameraAtRest = () => new Promise<void>((r) => setTimeout(r, REST_HEAD_START * 1000));
export function restChart(state: EngineState) {
  state.all = []; state.chords = []; state.hands = []; state.holds = []; state.hits = []; state.syn = []; state.phrases = [];
  state.lyrics = []; state.lyrPairs = []; state.beats = []; state.sections = [];
  state.tones = { base: '', changes: [], names: {} };
  state.anchors = [{ t: 0, fret: 6, width: 4, row: false }];
  state.maxSus = 0; state.capo = 0; state.resting = true; state.time = 0; AUDIO.offset = 0;
  SEL.i0 = SEL.i1 = -1; SEL.drag = null;
  state.loop = false; state.loopSel = false; state.loopB = 0;
  resetHud();
  ui.set({ loop: false, loopSel: false, arrs: [], arrIdx: 0, tuning: null, stems: [], stemId: '', sections: [], toneChanges: [], tone: null, secIdx: -1, secName: '', hasSong: false, hasArt: false, cover: '', tabRev: ui.get().tabRev + 1 });
}

export async function showSong(state: EngineState, noPlay?: boolean) {
  const noticeMessages = getLocaleDict('notice');

  showHint(false);
  busy(noticeMessages.readingChart);
  const d: SongPayload = LOCAL.payload!;
  if ((d as unknown as { error?: string }).error) throw new Error((d as unknown as { error: string }).error);
  if (AUDIO.playing) pause();
  AUDIO.buf = null; AUDIO.offset = 0; AUDIO.playing = false;
  state.time = 0; state.playing = false; state.offMs = 0; state.bpm = 0; state.loopB = 0; state.loop = false; state.loopSel = false;
  SYNTH.kill();
  resetLyricTold();
  resetHud();
  ui.set({ playing: false, loop: false, loopSel: false, offMs: 0, lyricError: '' });
  loadSongData(d);
  state.duration = +(d.meta && d.meta.duration) || 0;

  if (state.beats.length > 3) {
    const gaps: number[] = [];
    for (let i = 1; i < state.beats.length; i++) { const g = state.beats[i].time - state.beats[i - 1].time; if (g > 0.08 && g < 2) gaps.push(g); }
    gaps.sort((a, b) => a - b);
    if (gaps.length) state.bpm = 60 / gaps[gaps.length >> 1];
  }
  const coverSrc = LOCAL.payload ? LOCAL.cover : '/api/art?' + Date.now();
  ui.set({
    title: state.meta.title || '—', artist: state.meta.artist || '—',
    album: [state.meta.album, state.meta.year].filter(Boolean).join(' · ') || '',
    cover: state.meta.cover ? coverSrc : '', hasArt: !!state.meta.cover && !!coverSrc,
    hasSong: true, bpm: state.bpm, duration: state.duration, stemId: '',
  });
  camera.keepOnLoad = camera.active; state.resting = false; state.vis = 0; state.visTo = 1;
  selectArrangement(0); camera.keepOnLoad = false;
  const q = new URLSearchParams(firstSong ? location.search : ''); firstSong = false;
  if (q.has('arr')) selectArrangement(Math.min(parseInt(q.get('arr')!, 10) || 0, Math.max(0, state.arrs.length - 1)));
  if (q.has('t')) seek(Math.min(parseFloat(q.get('t')!) || 0, Math.max(0, state.duration - 0.1)));
  if (q.has('cfg')) ui.set({ cfgOpen: true });
  if (q.has('off')) applyOffset(Math.max(-60000, Math.min(60000, Math.round(parseFloat(q.get('off')!) || 0))));
  const cum = +(state.meta.note_offset_ms || 0);
  ui.set({ offMsg: cum ? `this pack has already been shifted ${cum > 0 ? '+' : ''}${cum} ms in total` : 'Positive offset = chart later than the audio.' });
  resize(state);
  startFrames(state);
  busy(noticeMessages.decodingAudio);
  try {
    await loadAudio('');
    buildPhrases();
    ui.set({ duration: state.duration, tabRev: ui.get().tabRev + 1 });
  }
  catch (err) {
    console.warn('audio unavailable:', err);
    notice(noticeMessages.cantDecodeAudio);
    setTimeout(idle, 6000); return;
  }
  idle();
  SYNTH.setAll(d.arrangements.map((v: Arrangement) => ({ a: v })));
  SYNTH.solo(null);

  if (AUDIO.silent) {
    notice(noticeMessages.noAudio);
    setTimeout(idle, 7000);
  }
  if (noPlay || q.has('paused'))
    return;
  play();
  if (AUDIO.ctx && AUDIO.ctx.state === 'suspended') {
    setWaiting(true);
    notice(noticeMessages.ready);
  }
}
export async function changeStem(state: EngineState, id: string) {
  const noticeMessages = getLocaleDict('notice');

  const keep = state.time, was = state.playing;
  pause();
  busy(noticeMessages.decodingAudio);
  try { await loadAudio(id); } finally { idle(); }
  seek(Math.min(keep, state.duration - 0.05));
  ui.set({ stemId: id });
  if (was) play();
}
export async function saveOffset(state: EngineState) {
  const ms = state.offMs;
  if (!ms) {
    ui.set({ offMsg: 'offset is 0 - nothing to save.' });
  }
}

function initGuitarHostHandlers() {
  const host = TauriContext.GuitarHost;

  // Соединение с гитарным хостом
  host.connect();
  host.on('open', () => {
    ui.set({ guitarHostConnected: true });
    console.log('Guitar host connected.');
    const s = ui.get();

    host.setVolume(s.guitarVolume);
    host.setVolumeBalance(s.guitarVolumeBalance);
    host.enableTuner(s.enableTuner);
    host.onMessage('tuner', (f) => ui.set({ tuner: f }));
  });

  host.on('close', () => {
    ui.set({ guitarHostConnected: false });
    console.log('Guitar host disconnected.');
  });
}

export async function boot(state: EngineState) {
  const noticeMessages = getLocaleDict('notice');
  
  lockInput(true);
  try {
    await loadPrefs(state);
    busy(noticeMessages.starting);

    await TauriContext.init();
    
    initGuitarHostHandlers();

    restChart(state);
    resize(state);
    startFrames(state);

    idle();
    showHint(true);
  } catch (err) {
    ui.set({ msg: 'Could not start: ' + (err as Error).message, msgKind: 'plain' });
    console.error(err);
  }
  finally {
    lockInput(false);
  }
}