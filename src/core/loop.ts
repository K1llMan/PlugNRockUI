import { STATE, type EngineState } from './state';
import { ui } from './store';
import { HOLD_MS, LOOP_LEAD } from './const';
import { clamp } from './util';
import { ENGINE, type AudioEngine } from './audio';
import { CHART, type ChartProcessor } from './chart';

/* ------------------------- Интерфейсы внедрения зависимостей ------------------------- */

/** Состояние выделения фразовой полосы (бывший объект SEL). */
export interface LoopSelection {
  /** Индекс первой фразы выделенного диапазона (-1 — выделения нет). */
  i0: number;
  /** Индекс последней фразы выделенного диапазона (-1 — выделения нет). */
  i1: number;
  /** Активный drag указателя по фразовой полосе; null — drag не идёт. */
  drag: null | { a: number; b: number; t0: number; moved: boolean; x: number };
}

/** Все зависимости LoopController, внедряемые через конструктор. */
export interface LoopDeps {
  /** Состояние движка (STATE). */
  state: EngineState;
  /** UI-стор (ui): публикация loop/loopSel. */
  ui: typeof ui;
  /** Аудио-движок (ENGINE): перемотка и запуск воспроизведения при старте лупа. */
  engine: AudioEngine;
  /** Чартовый процессор (CHART): текущая секция для лупа секции. */
  chart: ChartProcessor;
}

/**
 * Контроллер лупа: выделение фразовой полосы, диапазон лупа (по тактам или по секции),
 * drag указателя по фразовой полосе.
 * Зависимости внедряются через конструктор (LoopDeps); общий экземпляр — LOOP (синглтон в конце модуля).
 */
export class LoopController {
  private readonly deps: LoopDeps;
  /** Состояние выделения фразовой полосы: общее для chart/session/рендера/UI (бывший SEL). */
  readonly sel: LoopSelection = { i0: -1, i1: -1, drag: null };

  constructor(deps: LoopDeps) { this.deps = deps; }

  private get state(): EngineState { return this.deps.state; }

  /** Выделенный диапазон фраз [i0, i1] либо null; учитывает активный drag. */
  selRange(): [number, number] | null {
    const d = this.sel.drag;
    if (d && (d.moved || performance.now() - d.t0 >= HOLD_MS)) return [Math.min(d.a, d.b), Math.max(d.a, d.b)];
    return this.sel.i0 >= 0 && this.sel.i1 < this.state.phrases.length ? [this.sel.i0, this.sel.i1] : null;
  }

  /** Перемотка к audioT (с упреждением LOOP_LEAD) и запуск, если песня на паузе. */
  loopStartAt(audioT: number) {
    this.deps.engine.seek(Math.max(0, audioT - LOOP_LEAD));
    if (!this.state.playing) this.deps.engine.play();
  }

  /** Устанавливает луп по диапазону фраз [i0, i1] и запускает его. */
  setLoopBars(i0: number, i1: number) {
    const ph = this.state.phrases, off = this.state.offMs / 1000;
    if (!ph[i0] || !ph[i1]) return;
    this.sel.i0 = i0; this.sel.i1 = i1;
    this.state.loop = true; this.state.loopSel = true;
    this.state.loopA = Math.max(0, ph[i0].t0 + off); this.state.loopB = ph[i1].t1 + off;
    this.deps.ui.set({ loop: true, loopSel: true });
    this.loopStartAt(this.state.loopA);
  }

  /** Сбрасывает выделение фраз и, если шёл луп по выделению, выключает его. */
  clearLoopBars() {
    if (this.sel.i0 < 0 && !this.state.loopSel) return;
    this.sel.i0 = this.sel.i1 = -1;
    if (this.state.loopSel) { this.state.loop = false; this.state.loopSel = false; this.state.loopB = 0; this.deps.ui.set({ loop: false, loopSel: false }); }
  }

  /** Переключает луп по текущей секции (или снимает луп по выделению). */
  toggleSectionLoop() {
    if (this.state.loopSel) { this.clearLoopBars(); return; }
    this.state.loop = !this.state.loop; this.deps.ui.set({ loop: this.state.loop });
    const s = this.deps.chart.sectionAt(this.state.time);
    if (this.state.loop && s) { this.state.loopA = s.start; this.state.loopB = s.end; } else this.state.loopB = 0;
  }

  /** Начинает drag указателя по фразовой полосе с фразы i в точке x. */
  barDragStart(i: number, x: number) { this.sel.drag = { a: i, b: i, t0: performance.now(), moved: false, x }; }

  /** Продолжает drag к фразе i. */
  barDragMove(i: number) { const d = this.sel.drag; if (d && i !== d.b) { d.b = i; d.moved = true; } }

  /** Завершает drag: удержание/перетаскивание — луп по выделению, иначе перемотка к фразе либо seekTo. */
  barDragEnd(cancelled: boolean, seekTo: (x: number) => number) {
    const d = this.sel.drag; if (!d) return;
    this.sel.drag = null; if (cancelled) return;
    const held = d.moved || performance.now() - d.t0 >= HOLD_MS;
    const ph = this.state.phrases, off = this.state.offMs / 1000;
    if (held) this.setLoopBars(Math.min(d.a, d.b), Math.max(d.a, d.b));
    else if (this.sel.i0 >= 0) this.loopStartAt(ph[clamp(d.a, this.sel.i0, this.sel.i1)].t0 + off);
    else this.deps.engine.seek(seekTo(d.x));
  }
}

/**
 * Общий экземпляр контроллера лупа (композиционный корень): chart, session, рендер и UI
 * работают с одним и тем же состоянием выделения и диапазонов лупа.
 */
export const LOOP = new LoopController({
  state: STATE,
  ui,
  engine: ENGINE,
  chart: CHART,
});

/*
 * Разрыв цикла chart ↔ loop: chart.ts не импортирует loop.ts на этапе выполнения
 * (только type), поэтому вычисляется раньше и CHART уже создан. Контроллер лупа
 * внедряется в чартовый процессор здесь, после создания синглтона LOOP.
 */
CHART.setLoop(LOOP);