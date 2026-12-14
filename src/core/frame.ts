import { FLAGS, chartTime, type EngineState } from './state';
import { emitFrame, ui } from './store';
import { songTime, seek, pump } from './audio';
import { SYNTH } from './synth';
import { sectionAt, updateHud } from './chart';
import { LOOP_LEAD } from './const';
import { draw } from '../render/highway';
import { resize } from '../render/surface';

const AR = { peak: 0, low: 0, high: 0, ceil: 1, ceilUntil: 0, upAt: 0 };
const STEPS = [1, 0.85, 0.72, 0.6, 0.5];

export const resetAutoResolution = (state: EngineState) => { 
  AR.ceil = 1; 
  state.dynScale = 1; 
};

function autoResolution(state: EngineState, span: number) {
  if (!state.autoScale || !state.playing || document.hidden || state.fps < 4) { AR.low = AR.high = 0; return; }
  const now = performance.now();
  AR.peak = Math.max(AR.peak * 0.999, Math.min(state.fps, 240));
  if (AR.peak < 20) return;
  AR.low = state.fps < AR.peak * 0.8 ? AR.low + span : 0;
  AR.high = state.fps > AR.peak * 0.95 ? AR.high + span : 0;
  const i = STEPS.findIndex((v) => v <= state.dynScale + 0.001);
  if (AR.low >= 1 && i < STEPS.length - 1) {
    if (now - AR.upAt < 4000) { AR.ceil = STEPS[i + 1]; AR.ceilUntil = now + 30000; }
    state.dynScale = STEPS[i + 1]; AR.low = AR.high = 0; resize(state);
  } else if (AR.high >= 4 && i > 0) {
    if (now > AR.ceilUntil) AR.ceil = 1;
    if (STEPS[i - 1] <= AR.ceil + 0.001) { 
      state.dynScale = STEPS[i - 1]; 
      AR.low = AR.high = 0; 
      AR.upAt = now; 
      resize(state); 
    }
  }
}
let running = false, last = performance.now(), acc = 0, n = 0, fpsT = 0, skip = 0;

export function startFrames(state: EngineState) { 
  if (running) 
    return; 

  running = true; 
  last = performance.now(); 
  requestAnimationFrame((now) => frame(now, state)); 
}

function frame(now: number, state: EngineState) {
  if (FLAGS.opening && !state.playing && ++skip & 1) { 
    requestAnimationFrame((t) => frame(t, state)); 
    return; 
  }

  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  state.time = songTime();
  if (state.vis !== state.visTo) {
    const step = dt / (state.visDur || 0.42);
    state.vis = state.visTo > state.vis ? Math.min(state.visTo, state.vis + step) : Math.max(state.visTo, state.vis - step);
  }
  if (state.loop && state.playing && state.duration) {
    if (!state.loopSel && (!state.loopB || state.time < state.loopA - LOOP_LEAD - 0.3 || state.time > state.loopB + 0.3)) {
      const s = sectionAt(state.time); if (s) { state.loopA = s.start; state.loopB = s.end; }
    }
    if (state.loopB && state.time >= state.loopB - 0.02) 
      seek(Math.max(0, state.loopA - LOOP_LEAD));
  }

  if (!state.tabView) 
    draw(dt);

  emitFrame(state.time);
  updateHud(state.time, chartTime());
  pump(); 
  SYNTH.pump();

  acc += dt; 
  n++;

  if (now - fpsT > 250) {
    state.fps = n / Math.max(0.001, acc);
    autoResolution(state, (now - fpsT) / 1000);
    ui.set({ fps: Math.round(state.fps), dynScale: state.dynScale });
    acc = 0; n = 0; fpsT = now;
  }

  requestAnimationFrame((t) => frame(t, state));
}