import { FLAGS, chartTime, STATE, type EngineState } from './state';
import { emitFrame, ui } from './store';
import { ENGINE, type AudioEngine } from './audio';
import { CHART, type ChartProcessor } from './chart';
import { LOOP_LEAD } from './const';
import type { Highway } from '../render/highway';
import { SURFACE, type Surface } from '../render/surface';

const STEPS = [1, 0.85, 0.72, 0.6, 0.5];

/* ------------------------- Интерфейсы внедрения зависимостей ------------------------- */

/** Все зависимости FrameLoop, внедряемые через конструктор. */
export interface FrameLoopDeps {
  state: EngineState;
  /** Флаги сессии (FLAGS): opening — пропуск кадров до начала воспроизведения. */
  flags: { opening: boolean };
  /** Аудио-движок (ENGINE): время песни, метроном, перемотка лупа; pump() также планирует нот синтезатора. */
  engine: AudioEngine;
  /** Чартовый процессор (CHART): обновление HUD и определение текущей секции для лупа. */
  chart: ChartProcessor;
  /** Поверхность рендера (SURFACE): пересчёт размеров при смене dynScale. */
  surface: Surface;
  /** UI-стор (ui): публикация fps/dynScale. */
  ui: typeof ui;
}

/** Адаптивное разрешение рендера: подстройка dynScale по истории FPS. */
class AutoResolution {
  private peak = 0; private low = 0; private high = 0;
  private ceil = 1; private ceilUntil = 0; private upAt = 0;
  /** Поверхность рендера: resize при смене dynScale; внедрена через конструктор. */
  private readonly surface: Surface;

  constructor(surface: Surface) { this.surface = surface; }

  reset(state: EngineState) { this.ceil = 1; state.dynScale = 1; }

  update(state: EngineState, span: number) {
    if (!state.autoScale || !state.playing || document.hidden || state.fps < 4) { this.low = this.high = 0; return; }
    const now = performance.now();
    this.peak = Math.max(this.peak * 0.999, Math.min(state.fps, 240));
    if (this.peak < 20) return;
    this.low = state.fps < this.peak * 0.8 ? this.low + span : 0;
    this.high = state.fps > this.peak * 0.95 ? this.high + span : 0;
    const i = STEPS.findIndex((v) => v <= state.dynScale + 0.001);
    if (this.low >= 1 && i < STEPS.length - 1) {
      if (now - this.upAt < 4000) { this.ceil = STEPS[i + 1]; this.ceilUntil = now + 30000; }
      state.dynScale = STEPS[i + 1]; this.low = this.high = 0; this.surface.resize();
    } else if (this.high >= 4 && i > 0) {
      if (now > this.ceilUntil) this.ceil = 1;
      if (STEPS[i - 1] <= this.ceil + 0.001) {
        state.dynScale = STEPS[i - 1];
        this.low = this.high = 0;
        this.upAt = now;
        this.surface.resize();
      }
    }
  }
}

/**
 * Кадровый цикл: rAF-цикл со временем, видимостью, лупом, отрисовкой и FPS-учётом.
 * Зависимости внедряются через конструктор (FrameLoopDeps); общий экземпляр — FRAMES (синглтон в конце модуля).
 */
export class FrameLoop {
  private readonly deps: FrameLoopDeps;
  private readonly ar: AutoResolution;
  private running = false;
  private last = 0; private acc = 0; private frames = 0; private fpsT = 0; private skip = 0;
  /** Экземпляр хайвэя для покадровой отрисовки; внедряется из UI при монтировании canvas. */
  private hw: Highway | null = null;

  constructor(deps: FrameLoopDeps) {
    this.deps = deps;
    this.ar = new AutoResolution(deps.surface);
  }

  private get state(): EngineState { return this.deps.state; }

  /** Подключает хайвей к кадровому циклу (null — отключает отрисовку). */
  setHighway(hw: Highway | null) { this.hw = hw; }

  start() {
    if (this.running)
      return;

    this.running = true;
    this.last = performance.now();
    requestAnimationFrame((now) => this.frame(now));
  }

  resetAutoResolution() { this.ar.reset(this.state); }

  private frame(now: number) {
    const state = this.state;
    if (this.deps.flags.opening && !state.playing && ++this.skip & 1) {
      requestAnimationFrame((t) => this.frame(t));
      return;
    }

    const dt = Math.min(0.1, (now - this.last) / 1000); this.last = now;
    state.time = this.deps.engine.songTime();
    this.stepVisibility(dt);
    this.stepLoop();

    if (!state.tabView)
      this.hw?.draw(dt);

    emitFrame(state.time);
    this.deps.chart.updateHud(state.time, chartTime());
    this.deps.engine.pump();

    this.acc += dt;
    this.frames++;

    if (now - this.fpsT > 250) {
      state.fps = this.frames / Math.max(0.001, this.acc);
      this.ar.update(state, (now - this.fpsT) / 1000);
      this.deps.ui.set({ fps: Math.round(state.fps), dynScale: state.dynScale });
      this.acc = 0; this.frames = 0; this.fpsT = now;
    }

    requestAnimationFrame((t) => this.frame(t));
  }

  private stepVisibility(dt: number) {
    const state = this.state;
    if (state.vis !== state.visTo) {
      const step = dt / (state.visDur || 0.42);
      state.vis = state.visTo > state.vis ? Math.min(state.visTo, state.vis + step) : Math.max(state.visTo, state.vis - step);
    }
  }

  private stepLoop() {
    const state = this.state;
    if (!state.loop || !state.playing || !state.duration) return;
    if (!state.loopSel && (!state.loopB || state.time < state.loopA - LOOP_LEAD - 0.3 || state.time > state.loopB + 0.3)) {
      const s = this.deps.chart.sectionAt(state.time); if (s) { state.loopA = s.start; state.loopB = s.end; }
    }
    if (state.loopB && state.time >= state.loopB - 0.02)
      this.deps.engine.seek(Math.max(0, state.loopA - LOOP_LEAD));
  }
}

/** Общий экземпляр кадрового цикла (композиционный корень): session и опции UI работают с одним и тем же STATE. */
export const FRAMES = new FrameLoop({
  state: STATE,
  flags: FLAGS,
  engine: ENGINE,
  chart: CHART,
  surface: SURFACE,
  ui,
});