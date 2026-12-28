import type { Section } from '../types';
import { LANE, type InstrumentType } from './const';

export interface UiState {
  title: string; artist: string; album: string; cover: string; hasArt: boolean; hasSong: boolean;
  tuning: { name: string; notes: string; capo: string } | null;
  arrs: { name: string }[]; arrIdx: number; stems: { id: string }[]; stemId: string;
  sections: Section[]; toneChanges: { t: number }[]; duration: number; bpm: number; fps: number; dynScale: number;
  playing: boolean; loop: boolean; loopSel: boolean; muted: boolean; clickOn: boolean; synthOn: boolean;
  master: number; clickLevel: number; synthLevel: number; songRate: number; noteSpeed: number; camRate: number; zoom: number;
  showCells: boolean; showNums: boolean; showLabels: boolean; showLyrics: boolean; autoPan: boolean; showFingers: boolean;
  invert: boolean; lefty: boolean; showChord: boolean; showDiagram: boolean; showHit: boolean; showSideFx: boolean; fx: boolean;
  autoScale: boolean; rscale: number; hwRenderer: 'canvas2d' | 'webgl'; offMs: number; offMsg: string; tabView: boolean; tabRev: number; cfgOpen: boolean;
  laneColors: string[];
  msg: string; msgKind: 'busy' | 'plain' | 'hide'; hint: boolean; locked: boolean; dropActive: boolean;
  server: boolean; lyricError: string; secIdx: number; secName: string;
  tone: { label: string; raw: string; descriptors?: string[]; flash: boolean; first: boolean } | null; 
  locale: string; guitarCfgOpen: boolean; guitarHostConnected: boolean; driver: string; guitarType: InstrumentType; guitarTuning: number; 
  autoPitch: boolean; tuningShift: boolean; pitch: number; guitarVolume: number; guitarVolumeBalance: number; enableTuner: boolean; tuner: number;
  searchOpen: boolean;
  /** Прогресс извлечения метаданных поиска: null — не идёт. */
  extractProgress: { done: number; total: number } | null;
}
const initial: UiState = {
  title: '', artist: '', album: '', cover: '', hasArt: false, hasSong: false, tuning: null,
  arrs: [], arrIdx: 0, stems: [], stemId: '', sections: [], toneChanges: [], duration: 0, bpm: 0, fps: 0, dynScale: 1,
  playing: false, loop: false, loopSel: false, muted: false, clickOn: false, synthOn: false,
  master: 100, clickLevel: 40, synthLevel: 60, songRate: 100, noteSpeed: 200, camRate: 50, zoom: 1,
  showCells: true, showNums: true, showLabels: true, showLyrics: true, autoPan: true, showFingers: true,
  invert: false, lefty: false, showChord: true, showDiagram: true, showHit: true, showSideFx: true, fx: true, autoScale: false, rscale: 1, hwRenderer: 'canvas2d',
  offMs: 0, offMsg: 'Positive offset = chart later than the audio.', tabView: false, tabRev: 0, cfgOpen: false,
  msg: 'Starting…', msgKind: 'busy', hint: false,
  locked: false, dropActive: false, server: false, lyricError: '', secIdx: -1, secName: '', tone: null, 
  locale: '', guitarCfgOpen: false, guitarHostConnected: false, driver: '', guitarType: 'guitar', guitarTuning: 0, autoPitch: true, tuningShift: false,
  pitch: 0, guitarVolume: 1, guitarVolumeBalance: 0, enableTuner: false, tuner: 0,
  searchOpen: false,
  extractProgress: null,
  laneColors: LANE
};
/**
 * UI-стор: единый экземпляр создаётся фабрикой createUiStore() в композиционном
 * корне (core/app.ts) и передаётся зависимостям через конструкторы/React Context.
 */
export interface UiStore {
  get(): UiState;
  set(p: Partial<UiState>): void;
  sub(f: () => void): () => void;
  onFrame(f: (t: number) => void): () => void;
  emitFrame(t: number): void;
  busy(msg: string): void;
  notice(msg: string): void;
  idle(): void;
  showHint(hint: boolean): void;
  inputLocked(): boolean;
  lockInput(on: boolean): void;
}

export function createUiStore(): UiStore {
  let state = initial;
  const subs = new Set<() => void>();
  const fsubs = new Set<(t: number) => void>();
  let lock = 0;
  const set = (p: Partial<UiState>) => {
    let ch = false;
    for (const k in p)
      if (!Object.is(state[k as keyof UiState], p[k as keyof UiState])) {
        ch = true;
        break;
      }
    if (!ch)
      return;
    state = { ...state, ...p };
    subs.forEach((f) => f());
  };
  return {
    get: () => state,
    set,
    sub(f) {
      subs.add(f);
      return () => {
        subs.delete(f);
      };
    },
    onFrame(f) { fsubs.add(f); return () => { fsubs.delete(f); }; },
    emitFrame(t) { fsubs.forEach((f) => f(t)); },
    busy: (msg) => set({ msg, msgKind: 'busy' }),
    notice: (msg) => set({ msg, msgKind: 'plain' }),
    idle: () => set({ msgKind: 'hide' }),
    showHint: (hint) => set({ hint }),
    inputLocked: () => lock > 0,
    lockInput(on) {
      lock = Math.max(0, lock + (on ? 1 : -1));
      set({ locked: lock > 0 });
      if (lock > 0) { const el = document.activeElement as HTMLElement | null; if (el && el !== document.body) el.blur?.(); }
    },
  };
}