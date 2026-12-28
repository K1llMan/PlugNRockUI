import type { Arrangement, Beat, ChordEv, Hold, LyricBlock, LyricLine, PhraseBar, RAnchor, RHand, RNote, Section, SongMeta, SynEvent, ToneDescription } from '../types';
import { LANE, SCROLL_BASE, ZFAR } from './const';
import type { UiStore } from './store';

export interface EngineState {
  meta: Partial<SongMeta>; 
  arrs: Arrangement[]; 
  arrIdx: number; 
  beats: Beat[]; 
  sections: Section[]; 
  stems: { id: string; file: string }[];
  all: RNote[]; 
  chords: ChordEv[]; 
  anchors: RAnchor[]; 
  hands: RHand[]; 
  phrases: PhraseBar[]; 
  phReal: boolean;
  capo: number; 
  nStr: number; 
  maxSus: number; 
  fMin: number; 
  fMax: number; 
  duration: number; 
  time: number;
  playing: boolean; 
  loop: boolean; 
  muted: boolean; 
  offMs: number; 
  master: number; 
  clickLevel: number; clickOn: boolean; 
  rate: number;
  vis: number; visTo: number; visDur: number; 
  resting: boolean; 
  synthOn: boolean; synthLevel: number; syn: SynEvent[];
  speed: number; 
  zoom: number; 
  showCells: boolean; 
  showNums: boolean; 
  showLabels: boolean; 
  autoPan: boolean;
  showFingers: boolean;
  invert: boolean; 
  lefty: boolean; 
  tabView: boolean; 
  showChord: boolean; 
  showDiagram: boolean; 
  showHit: boolean; 
  /** Показывать боковой элемент сцены (заменяемое фоновое оформление). */
  showSideFx: boolean; 
  camRate: number;
  holds: Hold[]; 
  hits: number[]; 
  lyrics: LyricLine[]; 
  lyrPairs: LyricBlock[]; 
  showLyrics: boolean;
  fx: boolean; rscale: number;
  autoScale: boolean; dynScale: number; 
  /** Рендер хайвэя: классический Canvas2D или WebGL2. */
  hwRenderer: 'canvas2d' | 'webgl';
  /** Цвета струн (палитра настраивается в опциях). */
  laneColors: string[];
  tones: { 
    base: string; 
    changes: { t: number; name: string }[];
    names: Record<string, ToneDescription> 
  };
  fps: number; 
  bpm: number; 
  loopA: number; 
  loopB: number; 
  loopSel: boolean; 
  tuneNames: string[];
  locale: string;
  autoPitch: boolean;
  /** Смещать позиции нот/якорей/аккордов под строй гитары (посеместровый сдвиг). */
  tuningShift: boolean;
  guitarVolume: number; 
  guitarVolumeBalance: number;
  [k: string]: unknown;
}

/** Создаёт состояние движка со значениями по умолчанию. */
export function createState(): EngineState {
  return {
    meta: {}, arrs: [], arrIdx: 0, beats: [], sections: [], stems: [], all: [], chords: [], anchors: [], hands: [],
    phrases: [], phReal: false, capo: 0, nStr: 6, maxSus: 0, fMin: 1, fMax: 12, duration: 0, time: 0,
    playing: false, loop: false, muted: false, offMs: 0, master: 1, clickLevel: 0.4, clickOn: false, rate: 1,
    vis: 1, visTo: 1, visDur: 0, resting: false, synthOn: false, synthLevel: 0.6, syn: [],
    speed: 2, zoom: 1, showCells: true, showNums: true, showLabels: true, autoPan: true, showFingers: true,
    invert: false, lefty: false, tabView: false, showChord: true, showDiagram: true, showHit: true, showSideFx: true, camRate: 0.5,
    holds: [], hits: [], lyrics: [], lyrPairs: [], showLyrics: true,
    fx: true, rscale: 1, autoScale: false, dynScale: 1, hwRenderer: 'canvas2d', laneColors: [...LANE],
    tones: { base: '', changes: [], names: {} }, fps: 0, bpm: 0, loopA: 0, loopB: 0, loopSel: false, tuneNames: [],
    locale: '', autoPitch: true, tuningShift: false, guitarVolume: 1, guitarVolumeBalance: 0
  };
}

/** Флаги сессии: opening — пропуск кадров до начала воспроизведения. */
export interface Flags { opening: boolean }
export function createFlags(): Flags { return { opening: false }; }

/** Геометрия прокрутки (sc/hor), обновляется на месте через updGeom. */
export interface Geom { sc: number; hor: number }
export function createGeom(): Geom { return { sc: SCROLL_BASE, hor: ZFAR / SCROLL_BASE }; }
export function updGeom(state: EngineState, geom: Geom, ui: UiStore) {
  geom.sc = SCROLL_BASE * state.speed; geom.hor = ZFAR / geom.sc;
  ui.set({ noteSpeed: Math.round(state.speed * 100) });
}

export const chartTime = (state: EngineState) => state.time - state.offMs / 1000;
export const currentArr = (state: EngineState) => state.arrs[state.arrIdx] || null;