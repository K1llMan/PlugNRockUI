import { defaultLocale } from "intlayer";

import { updGeom, type EngineState, type Geom } from './state';
import type { UiStore } from './store';
import { clamp } from './util';
import { LANE } from './const';
import type { AudioEngine } from './audio';
import type { Surface } from '../render/surface';
import type { TauriContext } from './tauri/tauriContext';

const storageItemName = 'plugNRock.prefs';

export const PREFS: Record<string, [number, number] | 0 | string | string[]> = {
  speed: [0.6, 2], 
  zoom: [0.55, 3], 
  camRate: [0.3, 2.5], 
  master: [0, 1], 
  clickLevel: [0, 1], 
  synthLevel: [0, 1],
  rscale: [0.2, 1], 
  hwRenderer: 'canvas2d',
  autoScale: 0, 
  showCells: 0, 
  showNums: 0, 
  showLabels: 0, 
  showLyrics: 0, 
  autoPan: 0,
  showFingers: 0, 
  invert: 0, 
  lefty: 0, 
  tabView: 0, 
  showChord: 0, 
  showDiagram: 0, 
  showHit: 0, 
  showSideFx: 0, 
  clickOn: 0, 
  synthOn: 0, 
  muted: 0, 
  fx: 0,
  locale: defaultLocale,
  autoPitch: 0,
  tuningShift: 0,
  guitarVolume: 0,
  guitarVolumeBalance: 0,
  laneColors: LANE
};
export type PrefKey = keyof typeof PREFS;

/** Зависимости, нужные для применения/сохранения настроек (удовлетворяются App и SessionDeps). */
export interface PrefsDeps {
  ui: UiStore;
  geom: Geom;
  surface: Surface;
  engine: AudioEngine;
  tauri: TauriContext;
}

export const getStorageItem = (): Record<string, unknown> => JSON.parse(localStorage.getItem(storageItemName) || '{}') || {};

let timer = 0;
export function savePrefs(state: EngineState) {
  clearTimeout(timer);
  timer = window.setTimeout(() => {
    const o: Record<string, unknown> = {};
    for (const k in PREFS) 
      o[k] = state[k];
    try { 
      localStorage.setItem(storageItemName, JSON.stringify(o)); 
    } catch { /* приватный режим */ }
  }, 350);
}
export async function loadPrefs(state: EngineState, deps: PrefsDeps) {
  try {
    let p: Record<string, unknown> | null = null;

    if (!p) 
      p = getStorageItem();
    for (const k in PREFS) {
      const v = p![k], cur = state[k];
      if (Array.isArray(cur)) {
        if (Array.isArray(v) && v.every((x) => typeof x === 'string')) state[k] = v;
        continue;
      }
      if (typeof v !== typeof cur) 
        continue;
      const r = PREFS[k];
      state[k] = r && !Array.isArray(r) ? 
        (
          typeof r === 'string' 
          ? v || r
          : clamp(v as number, r[0], r[1])
        ) 
        : v;
    }
  } catch { /* значения по умолчанию */ }
  pushPrefs(state, deps);
}
export function pushPrefs(state: EngineState, deps: PrefsDeps) {
  deps.ui.set({
    noteSpeed: Math.round(state.speed * 100), 
    camRate: Math.round(state.camRate * 100), 
    zoom: state.zoom,
    master: Math.round(state.master * 100), 
    clickLevel: Math.round(state.clickLevel * 100), 
    synthLevel: Math.round(state.synthLevel * 100),
    muted: state.muted, 
    clickOn: state.clickOn, 
    synthOn: state.synthOn, 
    showCells: state.showCells, 
    showNums: state.showNums,
    showLabels: state.showLabels, 
    showLyrics: state.showLyrics, 
    autoPan: state.autoPan, 
    showFingers: state.showFingers,
    invert: state.invert, 
    lefty: state.lefty, 
    showChord: state.showChord, 
    showDiagram: state.showDiagram, 
    showHit: state.showHit,
    showSideFx: state.showSideFx,
    fx: state.fx, 
    autoScale: state.autoScale, 
    rscale: state.rscale, 
    hwRenderer: state.hwRenderer,
    tabView: state.tabView,
    locale: state.locale,
    autoPitch: state.autoPitch,
    tuningShift: state.tuningShift,
    guitarVolume: state.guitarVolume,
    guitarVolumeBalance: state.guitarVolumeBalance,
    laneColors: state.laneColors
  });
  updGeom(state, deps.geom, deps.ui);
  deps.surface.resize();
}
export function setPref(state: EngineState, key: PrefKey, value: number | boolean | string | string[], deps: PrefsDeps) {
  state[key] = value;
  switch (key) {
    case 'master': if (!state.muted && deps.engine.gain) deps.engine.gain.gain.value = state.master; break;
    case 'muted': if (deps.engine.gain) deps.engine.gain.gain.value = state.muted ? 0 : state.master; break;
    case 'clickLevel': if (deps.engine.gainClick) deps.engine.gainClick.gain.value = state.clickLevel; break;
    case 'synthLevel': if (deps.engine.synth.out) deps.engine.synth.out.gain.value = state.synthLevel; break;
    case 'clickOn': if (state.clickOn) deps.engine.syncBeats(); break;
    case 'synthOn': state.synthOn ? deps.engine.synth.sync() : deps.engine.synth.kill(); break;
    case 'rscale': deps.surface.resize(); break;
    case 'autoScale': state.dynScale = 1; deps.surface.resize(); break;
    case 'speed': updGeom(state, deps.geom, deps.ui); break;
    case 'guitarVolume': deps.tauri.GuitarHost.setVolume(state.guitarVolume); break;
    case 'guitarVolumeBalance': deps.tauri.GuitarHost.setVolumeBalance(state.guitarVolumeBalance); break;
    case 'tabView': if (!value) deps.surface.resize(); break;
    default: break;
  }

  pushPrefs(state, deps);
  savePrefs(state);
}