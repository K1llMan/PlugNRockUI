import { FING_MOVE, FING_Z, FONT, FW, GREY_NOTE, INLAY, LOOK_BACK, NECK_END, PITCH, YLO, ZFAR } from '../core/const';
import type { EngineState } from '../core/state';
import { clamp, lerp, lowerBound, rgba, shade, sstep, sustained, tint } from '../core/util';
import type { Pt, Surface } from './surface';
import type { Raster, RasterGradient } from './raster';
import { fretMid, fretX, type CameraController } from './camera';
import { Sprites } from './sprites';
import { bendY, fingerPills, nameY, noteX, numFadeIn, Parts, vibY } from './parts';
import { SpeakerSideFx, type SideFx } from './sideFx';
import type { ChartProcessor } from '../core/chart';
import type { LoopController } from '../core/loop';
import type { ChordEv, RAnchor, RNote } from '../types';
import type { GuitarHostWsClient } from '../core/websocket/guitarHostWsClient';
import { NotesDetector } from '../core/noteDetector';

/** Статическая конфигурация рендера: палитра и константы грифа. */
export interface HighwayConfig {
  /** Цвета струн, от нижней к верхней; если не заданы — берутся из state.laneColors. */
  laneColors?: string[];
  /** Цвет струны, для которой в палитре нет места. */
  fallbackLane: string;
  /** Цвет нот вне активного цикла. */
  greyColor: string;
  /** Лады с декоративными инлеями. */
  inlays: Set<number>;
  /** Путь к изображениям с ладами. */
  inlayImage?: string,
  /** Номер последнего лада (длина грифа). */
  maxFret: number;
  /** Окно захвата камеры по времени, сек. */
  lookBack: number;
  /** Элемент боковой сцены (заменяемое фоновое оформление); по умолчанию — точечные «колонки». */
  sideFx?: SideFx;
}

export const DEFAULT_HIGHWAY_CONFIG: HighwayConfig = {
  fallbackLane: '#9aa7b2',
  greyColor: GREY_NOTE,
  inlays: INLAY,
  maxFret: 24,
  lookBack: LOOK_BACK,
  inlayImage: new URL(`/src/assets/inlays/numbers.svg`, import.meta.url).href
};

/* ------------------------- Интерфейсы внедрения зависимостей ------------------------- */

/** Все зависимости Highway, внедряемые через конструктор. */
export interface HighwayDeps {
  /** Состояние движка (STATE). */
  state: EngineState;
  /** Гитарный хост (CONTEXT.GuitarHost): передаётся детектору нот. */
  guitarHost: GuitarHostWsClient;
  /** Растровая поверхность (SURFACE): общий растр и resize. */
  surface: Surface;
  /** Камера хайвэя (CAMERA): проекция кадра и оси грифа. */
  camera: CameraController;
  /** Геометрия прокрутки (G): sc/hor, обновляется на месте (updGeom). */
  geom: { sc: number; hor: number };
  /** Чартовый процессор (CHART): индексы анкоров при отрисовке. */
  chart: ChartProcessor;
  /** Контроллер лупа (LOOP): выделение фразовой полосы при отрисовке. */
  loop: LoopController;
}

// --- настройка подсветки взятых нот -----------------------------------------
const HOT_ATT = 0.03;    // сек — нарастание свечения после атаки
const HOT_FADE = 0.30;   // сек — затухание после того, как нота перестала звучать
const HOT_BURST = 0.18;  // сек — время жизни кольца-вспышки
const HOT_ZERO = { k: 0, b: 0 }; // общий «холодный» результат (только чтение)
const TAIL_MIN_A = 0.6;  // минимальная видимость хвоста сустейна у горизонта
const HAND_CHORD_TOL = 0.05; // сек — допуск сопоставления аккорда с началом хэнд-шейпа
const STR_L = -1.0;      // левый конец струн (в ладах): насколько струны выступают за нулевой порожек
const TUNE_L = -0.5;     // x названий нот строя (в ладах): ближе к порожку, чем конец струны

/** Один элемент упорядоченного «слоя» нот/аккордов, летящих к камере. */
interface DrawItem { d: number; n: RNote | null; ev: ChordEv | null }
/** Последняя взятая нота на струне (для колебания и подсветки). */
interface LaneHit { still: boolean; n: RNote; age: number; held: boolean }
/** Горизонтальный кусок грифа между двумя «разрезами» (долями/анкерами). */
interface BoardSeg { f0: number; f1: number; z0: number; z1: number; ta: number; tb: number; al: number; k: number }

/** Всё, что посчитано один раз на кадр и передаётся в проходы отрисовки. */
interface View {
  W: number; H: number;
  t: number; tEnd: number; off0: number; nStr: number;
  A: RAnchor[]; ai: number; curA: RAnchor;
  P(x: number, y: number, z: number): Pt | null;
  yOf(s: number): number; yTop: number; yBot: number;
  /** Время → координата глубины. */
  zOf(tau: number): number;
  /** Время → затухание вдали (с учётом общей видимости). */
  fog(tau: number): number;
  outside(tt: number): boolean;
  /** Лады текущего анкера: [zf0, zf1]. */
  zf0: number; zf1: number;
  /** Пикселей на лад у нижней струны возле камеры. */
  ppf: number;
  items: DrawItem[]; act: number[];
  hot: Set<RNote>
}

/**
 * Рендер «хайвэя» в стиле Rocksmith 2014.
 * Конструктор принимает canvas, конфигурацию и внедрённые зависимости HighwayDeps
 * (состояние, гитарный хост, растровая поверхность, камера, геометрия прокрутки, чартовый процессор); `draw(dt)`
 * выполняет кадр как последовательность независимых проходов (см. draw).
 * Примечание: общие примитивы (parts/sprites/surface) рисуют в тот же 2D-контекст,
 * поэтому canvas должен быть тем же элементом, что передан в surface.attach.
 */
export class Highway {
  readonly canvas: HTMLCanvasElement;
  readonly ctx: Raster;
  readonly cfg: HighwayConfig;
  readonly state: EngineState;
  readonly notesDetector: NotesDetector;
  readonly sprites: Sprites;
  /** Отрисовка частей UI (хвосты, аккорды, пиллюли, оверлеи); зависимости внедрены. */
  readonly parts: Parts;
  /** Элемент боковой сцены (по умолчанию «колонки»); заменяется через HighwayConfig.sideFx. */
  readonly sideFx: SideFx;
  /** Растровая поверхность (canvas + бэкенд 2D/WebGL); внедрена через конструктор. */
  private readonly surface: Surface;
  /** Камера хайвэя: проекция кадра и оси грифа; внедрена через конструктор. */
  private readonly camera: CameraController;
  /** Чартовый процессор: индексы анкоров при отрисовке; внедрён через конструктор. */
  private readonly chart: ChartProcessor;
  /** Геометрия прокрутки (sc/hor); внедрена через конструктор, обновляется на месте (updGeom). */
  private readonly geom: { sc: number; hor: number };

  private W = 1; private H = 1; private cw = -1; private ch = -1;
  private inlayImage: HTMLImageElement;

  /** Память подсветки: когда нота зазвучала и когда отзвучала. */
  private hotMem = new WeakMap<RNote, { on: number; off: number }>();

  /** Кэш осветлённых цветов: glow()/rgba() понимают только #rrggbb. */
  private liteCache = new Map<string, string>();

  /** Подсветка ладов от звучащих нот: интенсивность, вспышка атаки, цвет струны. */
  private fretK = new Float32Array(0);
  private fretB = new Float32Array(0);
  private fretCol: string[] = [];

  constructor(canvas: HTMLCanvasElement, cfg: HighwayConfig, deps: HighwayDeps) {
    this.canvas = canvas;
    this.surface = deps.surface;
    this.camera = deps.camera;
    this.chart = deps.chart;
    this.geom = deps.geom;
    // Общий растр создаёт surface.attach (тот же canvas); parts/sprites рисуют в него же.
    this.ctx = deps.surface.ctx;
    this.cfg = cfg;
    this.state = deps.state;
    this.notesDetector = new NotesDetector(deps.state, deps.guitarHost);
    // Кэш и отрисовка спрайтов: растровая поверхность, шрифт и утилиты цвета инжектируются через конструктор.
    this.sprites = new Sprites(deps.surface, FONT, { clamp, rgba, shade, tint });
    // Части UI: поверхность, камера, чартовый процессор, контроллер лупа и геометрия прокрутки инжектируются через конструктор.
    this.parts = new Parts({ surface: deps.surface, camera: deps.camera, chart: deps.chart, loop: deps.loop, geom: deps.geom });
    // Боковой элемент сцены: свой экземпляр из конфига либо дефолтный «динамик» (нужно state для битов).
    this.sideFx = cfg.sideFx ?? new SpeakerSideFx(deps.surface, deps.state);

    // Загрузка всех ладов из одного файла
    this.inlayImage = new Image();
    if (this.cfg.inlayImage)
      this.inlayImage.src = this.cfg.inlayImage;
  }

  /** Кадр целиком: подготовить состояние кадра, затем проходы слева направо по глубине. */
  draw(dt: number) {
    const v = this.prep(dt);
    if (!v) return;
    if (this.state.showSideFx) this.sideFx.draw(v.W, v.H, v.t, this.state.vis);
    this.drawBackdrop(v);
    this.drawFretGuides(v);
    this.drawBoard(v);
    this.drawHands(v);
    this.drawZoneNumbers(v);
    this.drawInlays(v);
    this.drawFrets(v);
    this.drawCapo(v);
    this.drawStrings(v);
    this.drawTuneNames(v);
    for (const it of v.items) {
      if (it.ev)
        this.drawChordEv(v, it.ev);
      else
        this.drawNote(v, it.n as RNote);
    }
    this.drawHeads(v);
    this.drawFingers(v);
    this.drawActiveZone(v);
    this.drawOverlay(v);
  }

  /** Освобождает ресурсы бокового элемента (если у него есть dispose). */
  dispose() {
    this.sideFx.dispose?.();
  }

  /**
   * Осветление к белому с результатом строго в #rrggbb.
   * util.tint() даёт 'rgb(...)', а glow() дописывает alpha hex-суффиксом,
   * поэтому в glow/rgba/drawTail/drawHead можно отдавать только hex.
   */
  private lite(col: string, k: number): string {
    const q = Math.round(clamp(k, 0, 1) * 24), key = col + '|' + q;
    const cached = this.liteCache.get(key);
    if (cached) return cached;
    let r = 255, g = 255, b = 255;
    if (col.charCodeAt(0) === 35) { // '#'
      const h = col.slice(1);
      if (h.length === 3 || h.length === 4) { r = parseInt(h[0] + h[0], 16); g = parseInt(h[1] + h[1], 16); b = parseInt(h[2] + h[2], 16); }
      else if (h.length >= 6) { r = parseInt(h.slice(0, 2), 16); g = parseInt(h.slice(2, 4), 16); b = parseInt(h.slice(4, 6), 16); }
    } else {
      const m = col.match(/\d+(\.\d+)?/g);
      if (m && m.length >= 3) { r = +m[0]; g = +m[1]; b = +m[2]; }
    }
    if (!Number.isFinite(r)) r = 255;
    if (!Number.isFinite(g)) g = 255;
    if (!Number.isFinite(b)) b = 255;
    const t = q / 24, ch = (v: number) => clamp(Math.round(lerp(v, 255, t)), 0, 255).toString(16).padStart(2, '0');
    const out = '#' + ch(r) + ch(g) + ch(b);
    this.liteCache.set(key, out);
    return out;
  }

  /**
   * «Зачёт» ноты: k — ровное свечение, пока нота звучит; b — вспышка атаки.
   * Оба значения 0..1 и уже умножены на st.vis. Считается идемпотентно в кадре.
   */
  private hotK(v: View, n: RNote): { k: number; b: number } {
    const t = v.t, hot = v.hot.has(n);
    let m = this.hotMem.get(n);
    if (hot) {
      // повторная атака / перемотка назад — перезапускаем огибающую
      if (!m || t < m.on - 1e-3) { m = { on: t, off: t }; this.hotMem.set(n, m); }
      else m.off = t;
    } else if (!m) return HOT_ZERO;
    const rel = t - m.off;
    if (rel > HOT_FADE || rel < -1e-3) return HOT_ZERO;
    const age = Math.max(0, t - m.on), vis = this.state.vis;
    const tail = clamp(1 - rel / HOT_FADE, 0, 1);
    return {
      k: clamp(age / HOT_ATT, 0, 1) * tail * vis,
      b: Math.exp(-age / HOT_BURST) * tail * vis
    };
  }

  /** Аддитивное свечение, не оставляющее следов в состоянии контекста. */
  private hotGlow(col: string, x: number, y: number, rx: number, ry: number, a: number) {
    if (a <= 0.01 || rx <= 0 || ry <= 0) return;
    const c = this.ctx;
    c.save(); c.globalCompositeOperation = 'lighter';
    this.surface.glow(col, x, y, rx, ry, clamp(a, 0, 1));
    c.restore();
  }

  /** Расходящееся кольцо в момент взятия: k = 1 (атака) → 0 (затухло). */
  private hotRing(x: number, y: number, rot: number, rx: number, ry: number, k: number, col: string) {
    if (k <= 0.02) return;
    const c = this.ctx, e = 1 - k;
    c.save();
    c.globalCompositeOperation = 'lighter';
    c.translate(x, y); c.rotate(rot);
    c.globalAlpha = clamp(k * k, 0, 1);
    c.strokeStyle = this.lite(col, 0.7);
    c.lineWidth = Math.max(1, ry * 0.4 * k);
    c.beginPath(); c.ellipse(0, 0, rx * (1 + e * 1.7), ry * (1 + e * 2.1), 0, 0, Math.PI * 2); c.stroke();
    c.restore();
  }

  // --- подготовка кадра -------------------------------------------------------

  /** Сбрасывает трансформацию, чистит фон, считает камеру и собирает слой нот. */
  private prep(dt: number): View | null {
    const st = this.state, c = this.ctx;
    this.syncSize();
    const W = this.W, H = this.H;
    c.setTransform(this.surface.dpr, 0, 0, this.surface.dpr, 0, 0);
    c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
    c.fillStyle = '#000'; c.fillRect(0, 0, W, H);
    if (!st.all.length && !st.resting) {
      c.fillStyle = '#4d5a68'; c.font = "13px 'Segoe UI',system-ui,sans-serif"; c.textAlign = 'center';
      c.fillText('this arrangement has no notes to draw', W / 2, H / 2); c.textAlign = 'left';
      return null;
    }
    const t = st.time - st.offMs / 1000, tEnd = t + this.geom.hor, nStr = st.nStr;
    const yOf = (s: number) => { const k = clamp(s, 0, nStr - 1); return YLO + (st.invert ? k : nStr - 1 - k) * PITCH; };
    const A = st.anchors, ai = this.chart.anchorIdx(t), curA = A[ai];
    // lookAhead = видимый горизонт: кадрируем только позиции, ноты которых видны
    const camC = this.camera.update(dt, t, curA, this.cfg.lookBack, this.geom.hor);
    const cam = this.camera.build(W, H, nStr, st.zoom);
    const zf0 = curA.fret - 1, zf1 = Math.min(this.cfg.maxFret, curA.fret + curA.width - 1);
    const yTop = YLO + (nStr - 1) * PITCH, yBot = YLO;
    const pNear = this.camera.project(fretX(camC), yBot, 0), ppf = pNear ? pNear.s * FW : cam.ppf;
    const off0 = st.offMs / 1000;
    const lpA = st.loop && st.loopB ? st.loopA - off0 - 0.005 : -Infinity;
    const lpB = st.loop && st.loopB ? st.loopB - off0 - 0.005 : Infinity;
    const v: View = {
      W, H, t, tEnd, off0, nStr, A, ai, curA,
      P: (x, y, z) => this.camera.project(x, y, z),
      yOf, yTop, yBot,
      zOf: (tau) => -(tau - t) * this.geom.sc,
      fog: (tau) => clamp((tEnd - tau) / (this.geom.hor * 0.3), 0, 1) * st.vis,
      outside: (tt) => tt < lpA || tt >= lpB,
      zf0, zf1, ppf,
      items: [],
      act: new Array(nStr).fill(0),
      hot: new Set(this.notesDetector.notes())
    };
    this.collect(v);
    return v;
  }

  /** Собирает видимые ноты/аккорды (от дальних к ближним), подсветку струн и ладов. */
  private collect(v: View) {
    const st = this.state, cfg = this.cfg;
    const nf = cfg.maxFret + 2;
    if (this.fretK.length !== nf) {
      this.fretK = new Float32Array(nf); this.fretB = new Float32Array(nf);
      this.fretCol = new Array(nf).fill('#ffb01f');
    } else { this.fretK.fill(0); this.fretB.fill(0); }

    for (let i = lowerBound(st.all, 't', v.t - st.maxSus - 0.3); i < st.all.length; i++) {
      const n = st.all[i];
      if (n.t > v.tEnd) break;
      if (n.hide) continue;
      const d = n.t - v.t;
      const { k: hk, b: hb } = this.hotK(v, n);
      const outside = v.outside(n.t), hot = v.hot.has(n) && !outside;
      // взятую ноту держим в слое, пока догорает вспышка у плоскости камеры
      if (d < -0.25 && n.t + n.sus < v.t && hk <= 0.01) continue;
      v.items.push({ d, n, ev: null });
      const s = clamp(n.s, 0, v.nStr - 1);
      const lit = d >= 0 ? clamp(1 - d / 1.6, 0, 1) : n.t + n.sus > v.t ? 1 : clamp(1 + d / 0.25, 0, 1);
      if (lit * st.vis > v.act[s]) v.act[s] = lit * st.vis;
      if (hot) v.act[s] = Math.max(v.act[s], st.vis);
      else if (hk > 0.01 && !outside) v.act[s] = Math.max(v.act[s], hk);

      // линии ладов: правая граница ячейки (f) и та, за которой зажат палец (f-1).
      // для открытой струны f = 0 — светится нулевой порожек.
      if (hk > 0.01 && !outside) {
        const f = clamp(Math.round(n.f), 0, cfg.maxFret), hue = this.lane(s);
        if (hk > this.fretK[f]) { this.fretK[f] = hk; this.fretB[f] = hb; this.fretCol[f] = hue; }
        if (f > 0 && hk * 0.5 > this.fretK[f - 1]) {
          this.fretK[f - 1] = hk * 0.5; this.fretB[f - 1] = hb * 0.5; this.fretCol[f - 1] = hue;
        }
      }
    }
    for (let i = lowerBound(st.chords, 't', v.t - 0.16); i < st.chords.length; i++) {
      const ev = st.chords[i];
      if (ev.t > v.tEnd) break;
      v.items.push({ d: ev.t - v.t + 1e-6, n: null, ev });
    }
    v.items.sort((p, q) => q.d - p.d);
  }

  /** Синхронизирует CSS-размеры с буфером canvas (меняется только при resize()). */
  private syncSize() {
    const cv = this.canvas;
    if (cv.width === this.cw && cv.height === this.ch) return;
    this.cw = cv.width; this.ch = cv.height;
    const r = cv.getBoundingClientRect();
    this.W = Math.max(1, Math.round(r.width)); this.H = Math.max(1, Math.round(r.height));
  }

  // --- мелкие помощники отрисовки ---------------------------------------------

  private lane(s: number) {
    // Палитра из config либо из переданного состояния (живое обновление цветов без пересоздания рендера).
    const pal = this.cfg.laneColors ?? this.state.laneColors;
    return pal[s] || this.cfg.fallbackLane;
  }

  private quad(a: Pt | null, b: Pt | null, c: Pt | null, d: Pt | null, fill: string | RasterGradient) {
    if (!a || !b || !c || !d) return;
    const g = this.ctx;
    g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.lineTo(c.x, c.y); g.lineTo(d.x, d.y);
    g.closePath(); g.fillStyle = fill; g.fill();
  }
  private seg(a: Pt | null, b: Pt | null) {
    if (!a || !b) return;
    const g = this.ctx; g.moveTo(a.x, a.y); g.lineTo(b.x, b.y);
  }
  /** Начинает путь по ломаной (stroke выполняет вызывающий код). */
  private poly(L: Pt[]) {
    const g = this.ctx;
    g.beginPath(); g.moveTo(L[0].x, L[0].y);
    for (let i = 1; i < L.length; i++) g.lineTo(L[i].x, L[i].y);
  }

  // --- проходы ----------------------------------------------------------------

  /** Размытое свечение за концом грифа. */
  private drawBackdrop(v: View) {
    const mid = (fretX(v.curA.fret - 1) + fretX(Math.min(this.cfg.maxFret, v.curA.fret + v.curA.width - 1))) / 2;
    const p = v.P(mid, 0, -ZFAR);
    if (p) this.surface.glow('#0a3a6a', p.x, p.y + v.H * 0.05, v.W * 0.3, v.H * 0.2, 0.55);
  }

  /** Бирюзовые линии ладов, уходящие вглубь. */
  private drawFretGuides(v: View) {
    const c = this.ctx;
    c.lineWidth = 1;
    for (let f = 0; f <= this.cfg.maxFret; f++) {
      const a = v.P(fretX(f), 0, 0), b = v.P(fretX(f), 0, -ZFAR);
      if (!a || !b || Math.max(a.x, b.x) < -60 || Math.min(a.x, b.x) > v.W + 60) continue;
      const g = c.createLinearGradient(a.x, a.y, b.x, b.y);
      g.addColorStop(0, 'rgba(0,176,170,0.46)'); g.addColorStop(0.65, 'rgba(0,150,160,0.20)'); g.addColorStop(1, 'rgba(0,150,160,0)');
      c.strokeStyle = g; c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
    }
  }

  /** Гриф: сегменты между долями/анкерами — сначала заливки, затем кромки. */
  private drawBoard(v: View) {
    const segs = this.boardSegs(v);
    for (const s of segs) this.fillBand(v, s);
    for (const s of segs) this.strokeBand(v, s);
  }

  /** Разрезы грифа (доли и начала анкеров), от дальнего края к ближнему. */
  private boardSegs(v: View): BoardSeg[] {
    const st = this.state, A = v.A;
    const cuts: { t: number; k: number }[] = [{ t: v.t, k: 0 }];
    for (let i = lowerBound(st.beats, 'time', v.t + 0.0005); i < st.beats.length && st.beats[i].time < v.tEnd; i++)
      cuts.push({ t: st.beats[i].time, k: st.beats[i].measure >= 0 ? 2 : 1 });
    for (let i = v.ai + 1; i < A.length && A[i].t < v.tEnd; i++) cuts.push({ t: A[i].t, k: 0 });
    cuts.sort((p, q) => p.t - q.t);
    const segs: BoardSeg[] = [];
    for (let i = cuts.length - 1; i >= 0; i--) {
      const ta = cuts[i].t, tb = i + 1 < cuts.length ? cuts[i + 1].t : v.tEnd;
      if (tb - ta < 0.002) continue;
      const al = v.fog((ta + tb) / 2);
      if (al <= 0.01) continue;
      const an = A[this.chart.anchorIdx((ta + tb) / 2)];
      segs.push({ f0: an.fret, f1: Math.min(this.cfg.maxFret, an.fret + an.width - 1), z0: v.zOf(ta), z1: v.zOf(tb) - 0.004, ta, tb, al, k: cuts[i].k });
    }
    return segs;
  }

  private fillBand(v: View, s: BoardSeg) {
    const c1 = `rgba(7,30,60,${(0.92 * s.al).toFixed(3)})`, c2 = `rgba(26,92,168,${(0.3 * s.al).toFixed(3)})`;
    const size = 0.05;
    for (let f = s.f0; f <= s.f1; f++) {
      const xa = fretX(f - 1), xb = fretX(f);
      this.quad(v.P(xa, 0, s.z0), v.P(xb, 0, s.z0), v.P(xb, 0, s.z1), v.P(xa, 0, s.z1), c1);
      if (this.state.fx)
        this.quad(v.P(xa + FW * size, 0, s.z0), v.P(xb - FW * size, 0, s.z0), v.P(xb - FW * size, 0, s.z1), v.P(xa + FW * size, 0, s.z1), c2);
    }
  }

  /**
   * Перспективная линия, уходящая вглубь: залитая трапеция с шириной,
   * пропорциональной масштабу на каждом конце (worldW * s). В отличие от stroke
   * с постоянной lineWidth, не рвётся толщиной на стыках сегментов и плавно
   * сужается к горизонту (ширина на стыке совпадает у соседних сегментов).
   */
  private taperLine(a: Pt, b: Pt, worldW: number, minW: number, maxW: number, fill: string | RasterGradient): void {
    const c = this.ctx;
    const wa = clamp(worldW * a.s, minW, maxW), wb = clamp(worldW * b.s, minW, maxW);
    const dx = b.x - a.x, dy = b.y - a.y;
    const len = Math.sqrt(dx * dx + dy * dy);
    if (len < 1e-6) return;
    const nx = -dy / len * 0.5, ny = dx / len * 0.5;
    c.beginPath();
    c.moveTo(a.x + nx * wa, a.y + ny * wa);
    c.lineTo(b.x + nx * wb, b.y + ny * wb);
    c.lineTo(b.x - nx * wb, b.y - ny * wb);
    c.lineTo(a.x - nx * wa, a.y - ny * wa);
    c.closePath();
    c.fillStyle = fill;
    c.fill();
  }

  /** Альфа по туману вдоль линии a→b: solid, если туман постоянен, иначе градиент. */
  private fogGrad(v: View, a: Pt, b: Pt, ta: number, tb: number, k: number, rgb: string): string | RasterGradient {
    const fa = k * v.fog(ta), fb = k * v.fog(tb);
    if (Math.abs(fa - fb) < 0.004) return `rgba(${rgb},${fa.toFixed(3)})`;
    const g = this.ctx.createLinearGradient(a.x, a.y, b.x, b.y);
    g.addColorStop(0, `rgba(${rgb},${fa.toFixed(3)})`);
    g.addColorStop(1, `rgba(${rgb},${fb.toFixed(3)})`);
    return g;
  }

  private strokeBand(v: View, s: BoardSeg) {
    const st = this.state, c = this.ctx;
    c.lineCap = 'butt';
    // Внутренние линии ладов и кромки зоны: сужаются к горизонту (ширина ∝
    // масштабу на каждом конце), поэтому не рвутся толщиной между тактами.
    for (let f = s.f0; f < s.f1; f++) {
      const a = v.P(fretX(f), 0, s.z0), b = v.P(fretX(f), 0, s.z1);
      if (a && b) this.taperLine(a, b, FW * 0.022, 0.8, 2.2, this.fogGrad(v, a, b, s.ta, s.tb, 0.85, '0,196,232'));
    }
    for (const f of [s.f0 - 1, s.f1]) {
      const a = v.P(fretX(f), 0, s.z0), b = v.P(fretX(f), 0, s.z1);
      if (a && b) this.taperLine(a, b, FW * 0.045, 1.1, 4.2, this.fogGrad(v, a, b, s.ta, s.tb, 1, '70,236,255'));
    }
    if (st.showCells && s.k) {
      const a = v.P(fretX(s.f0 - 1), 0, s.z0), b = v.P(fretX(s.f1), 0, s.z0);
      if (a && b) {
        if (s.k === 2) this.taperLine(a, b, FW * 0.03, 1, 3, this.fogGrad(v, a, b, s.ta, s.tb, 0.62, '150,214,244'));
        else {
          c.strokeStyle = `rgba(84,150,196,${(0.34 * s.al).toFixed(3)})`; c.lineWidth = 1;
          c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
        }
      }
    }

    // --- линии ладов, на которых сейчас звучат ноты ---
    if (st.fx) {
      c.save(); c.globalCompositeOperation = 'lighter';
      for (let f = Math.max(0, s.f0 - 1); f <= s.f1; f++) {
        const hk = f < this.fretK.length ? this.fretK[f] : 0;
        if (hk <= 0.02) continue;
        const p0 = v.P(fretX(f), 0, s.z0), p1 = v.P(fretX(f), 0, s.z1);
        if (!p0 || !p1) continue;
        c.globalAlpha = clamp(0.75 * hk * s.al, 0, 1);
        this.taperLine(p0, p1, FW * 0.05 * (1 + 0.8 * this.fretB[f]), 1.2, 5, this.lite(this.fretCol[f] || '#ffb01f', 0.45));
      }
      c.restore();
    }
  }

  /** Вертикальные полосы хэнд-шейпов (арпеджио — фиолетовым). */
  private drawHands(v: View) {
    const st = this.state, A = v.A, t = v.t;
    for (let i = Math.max(0, lowerBound(st.hands, 't', t - 30)); i < st.hands.length; i++) {
      const h = st.hands[i];
      if (h.t > v.tEnd) break;
      if (h.t1 < t) continue;
      const ta = Math.max(h.t, t), tb = Math.min(h.t1, v.tEnd);
      if (tb - ta < 0.02) continue;
      const an = A[this.chart.anchorIdx(h.t + 0.002)], z0 = v.zOf(ta), z1 = v.zOf(tb), wd = FW * 0.085;
      const al = (v.fog(ta) + v.fog(tb)) / 2, col = h.arp ? 'rgba(190,170,255,' : 'rgba(70,240,255,';
      const xL = fretX(an.fret - 1), xR = fretX(Math.min(this.cfg.maxFret, an.fret + an.width - 1));
      for (const x of [xL, xR])
        this.quad(v.P(x - wd, 0, z0), v.P(x + wd, 0, z0), v.P(x + wd, 0, z1), v.P(x - wd, 0, z1), col + (0.92 * al).toFixed(3) + ')');
      // Крышка на дальнем торце боковых линий.
      this.capEnd(v, xL, xR, z1, col, al);
      // Крышка на ближнем торце («открытие») — только если в начале хэнд-шейпа нет
      // аккорда: с аккордом торец и так закрыт рамкой аккорда.
      const ci = lowerBound(st.chords, 't', h.t - HAND_CHORD_TOL);
      const hasChord = ci < st.chords.length && st.chords[ci].t <= h.t + HAND_CHORD_TOL;
      if (!hasChord) this.capEnd(v, xL, xR, z0, col, al);
    }
  }

  /** Горизонтальная крышка, замыкающая торец полосы хэнд-шейпа; толщина — как перекладина рамки аккорда. */
  private capEnd(v: View, xL: number, xR: number, z: number, col: string, al: number) {
    const a = v.P(xL, 0, z), b = v.P(xR, 0, z);
    if (!a || !b) return;
    const c = this.ctx;
    c.lineCap = 'butt';
    c.strokeStyle = col + (0.92 * al).toFixed(3) + ')';
    c.lineWidth = Math.max(1, clamp(a.s * FW * 0.085, 1.2, 9) * 0.45);
    c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
  }

  /** Номера ладов на самом грифе (у строк с якорями). */
  private drawZoneNumbers(v: View) {
    const st = this.state, A = v.A, t = v.t, inlay = this.cfg.inlays;
    if (!st.showNums) return;
    for (let i = v.ai + 1; i < A.length && A[i].t < v.tEnd; i++) {
      const an = A[i]; if (!an.row) continue;
      const z = v.zOf(an.t) + FW * 0.3, al = v.fog(an.t) * clamp((an.t - t - 0.25) / 0.5, 0, 1);
      if (al <= 0.02) continue;
      for (let f = Math.max(1, an.fret - 3); f <= Math.min(this.cfg.maxFret, an.fret + an.width + 4); f++) {
        const inZone = f >= an.fret && f < an.fret + an.width;
        if (!inZone && !inlay.has(f)) continue;
        const p = v.P(fretMid(f), 0, z); if (!p) continue;
        const fs = p.s * FW * 0.46, nIn = numFadeIn(fs);
        if (nIn <= 0) continue;
        this.sprites.label(this.state, String(f), p.x, p.y, fs, inZone ? '#a9dcec' : '#1f8f88', (inZone ? 0.85 : 0.75) * al * nIn, null, this.camera.neckAxes(fretMid(f), 0, z));
      }
    }
  }

  private drawInlays(v: View) {
    const c = this.ctx;
    const inlay = this.cfg.inlays;
    const img = this.inlayImage;
    const isSvgReady = Boolean(img && img.complete && img.naturalWidth > 0);

    // Базовый размер инкрустации в мировых координатах грифа
    const baseSize = FW * 0.8;

    for (let f = 1; f <= this.cfg.maxFret; f++) {
      // Если используется SVG-атлас — проходим по всем ладам до 24 (пустые слоты в SVG прозрачны),
      // иначе проверяем стандартный набор this.cfg.inlays для фоллбэка
      if (!isSvgReady && !inlay.has(f)) continue;
      if (isSvgReady && f > 24) continue;

      const inZone = f > v.zf0 && f <= v.zf1;
      const fx = fretMid(f);

      if (isSvgReady && img) {
        // Центр грифа по вертикали (12 и 24 лады уже вертикально сдвоены внутри самого SVG)
        const yy = (v.yBot + v.yTop) / 2;
        const pCenter = v.P(fx, yy, 0);
        if (!pCenter || pCenter.x < -60 || pCenter.x > v.W + 60) continue;

        // Вычисляем локальные векторы перспективы в плоскости грифа
        const delta = 1.0;
        const pRight = v.P(fx + delta, yy, 0);
        const pDown = v.P(fx, yy + delta, 0);
        if (!pRight || !pDown) continue;

        const ux = (pRight.x - pCenter.x) / delta;
        const uy = (pRight.y - pCenter.y) / delta;
        const vx = (pDown.x - pCenter.x) / delta;
        const vy = (pDown.y - pCenter.y) / delta;

        // Координаты вырезки в .svg (шаг 100px на каждый лад)
        const sx = (f - 1) * 100;
        const sy = 0;
        const sw = 100;
        const sh = 200;

        // Размеры на грифе
        const w = baseSize;
        const h = baseSize * 2;

        c.save();
        c.transform(ux, uy, vx, vy, pCenter.x, pCenter.y);

        c.globalAlpha = inZone ? 1.0 : 0.78;
        if (inZone) {
          c.filter = 'brightness(1.2) drop-shadow(0 0 6px rgba(226, 189, 74, 0.65))';
        }

        // Правильное положение инкрустации
        if (this.state.invert) {
          if (this.state.lefty)
            c.scale(1, 1);
          else
            c.scale(-1, 1);
        }
        else {
          if (this.state.lefty)
            c.scale(-1, -1);
          else
            c.scale(1, -1);
        }
        c.drawImage(img, sx, sy, sw, sh, -w / 2, -h / 2, w, h);
        c.restore();
      } else {
        // Фоллбэк: ваша исходная отрисовка эллипсов, пока SVG-файл еще не загрузился
        const ys = f % 12 === 0
          ? [lerp(v.yBot, v.yTop, 0.25), lerp(v.yBot, v.yTop, 0.75)]
          : [(v.yBot + v.yTop) / 2];

        for (const yy of ys) {
          const p = v.P(fx, yy, 0);
          if (!p || p.x < -40 || p.x > v.W + 40) continue;

          const r = p.s * FW * 0.105;
          c.globalAlpha = inZone ? 0.95 : 0.8;
          c.fillStyle = inZone ? '#b08a22' : '#0c5f58';
          c.beginPath();
          c.ellipse(p.x, p.y, r, r * 0.92, 0, 0, Math.PI * 2);
          c.fill();

          c.lineWidth = Math.max(1, r * 0.16);
          c.strokeStyle = inZone ? '#e2bd4a' : '#17877c';
          c.stroke();
        }
      }
    }

    c.globalAlpha = 1;
  }

  /** Ладовые порожки с тенью и градиентом (нулевой — широкий) + свечение взятого лада. */
  private drawFrets(v: View) {
    const st = this.state, c = this.ctx;
    c.lineCap = 'round';
    for (let f = 0; f <= this.cfg.maxFret; f++) {
      const a = v.P(fretX(f), v.yBot - PITCH * 0.55, 0), b = v.P(fretX(f), v.yTop + PITCH * 0.55, 0);
      if (!a || !b || a.x < -30 || a.x > v.W + 30) continue;
      const inZone = f >= v.zf0 && f <= v.zf1, lw = clamp(a.s * FW * (f === 0 ? 0.09 : 0.045), 1.2, f === 0 ? 12 : 6);
      c.strokeStyle = 'rgba(0,0,0,0.55)'; c.lineWidth = lw + 2;
      c.beginPath(); c.moveTo(a.x + 1.5, a.y); c.lineTo(b.x + 1.5, b.y); c.stroke();
      const g = c.createLinearGradient(a.x - lw, 0, a.x + lw, 0);
      if (f === 0) { g.addColorStop(0, '#8d8676'); g.addColorStop(0.5, '#e9e2cf'); g.addColorStop(1, '#7d7666'); }
      else if (inZone) { g.addColorStop(0, '#7a4a1c'); g.addColorStop(0.45, '#e6a35a'); g.addColorStop(1, '#6a3f18'); }
      else { g.addColorStop(0, '#241a12'); g.addColorStop(0.45, '#5b4530'); g.addColorStop(1, '#1e160f'); }
      c.strokeStyle = g; c.lineWidth = lw;
      c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();

      // --- нота звучит на этом ладу: ореол + аддитивная кромка ---
      const hk = f < this.fretK.length ? this.fretK[f] : 0;
      if (hk > 0.01 && st.fx) {
        const hb = this.fretB[f], hue = this.fretCol[f] || '#ffb01f';
        const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, ry = Math.abs(b.y - a.y) * 0.56;
        this.hotGlow(this.lite(hue, 0.35), mx, my, lw * (2.6 + 2.4 * hb), ry, 0.5 * hk + 0.45 * hb);
        c.save();
        c.globalCompositeOperation = 'lighter';
        c.globalAlpha = clamp(0.85 * hk * st.vis, 0, 1);
        c.strokeStyle = this.lite(hue, clamp(0.6 + 0.35 * hb, 0, 1));
        c.lineWidth = lw * (0.75 + 0.9 * hb);
        c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
        c.restore();
      }
    }
    c.lineCap = 'butt';
  }

  private drawCapo(v: View) {
    const st = this.state;
    if (st.capo <= 0 || st.capo > this.cfg.maxFret) return;
    const a = v.P(fretMid(st.capo) + FW * 0.2, v.yBot - PITCH * 0.7, 0), b = v.P(fretMid(st.capo) + FW * 0.2, v.yTop + PITCH * 0.7, 0);
    if (!a || !b) return;
    const c = this.ctx;
    c.lineCap = 'round'; c.strokeStyle = 'rgba(210,214,222,0.92)'; c.lineWidth = clamp(a.s * FW * 0.16, 3, 16);
    c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke(); c.lineCap = 'butt';
    this.sprites.label(this.state, 'CAPO', b.x, b.y - v.ppf * 0.22, clamp(v.ppf * 0.16, 9, 16), '#d2d6de', 0.9, null);
  }

  /** Струны: прямые либо с колебанием/изгибом; взятая струна горит и дрожит. */
  private drawStrings(v: View) {
    const st = this.state, c = this.ctx, t = v.t;
    const sxR = Math.max(NECK_END + 3 * FW, this.camera.camX + 40 * FW);
    const struck: (LaneHit | null)[] = new Array(v.nStr).fill(null);
    for (let i = lowerBound(st.all, 't', t + 1e-6) - 1; i >= 0; i--) {
      const n = st.all[i], age = t - n.t;
      if (age > Math.max(1, st.maxSus + 0.1)) break;
      const si = clamp(n.s, 0, v.nStr - 1);
      if (struck[si]) continue;
      const held = sustained(n) && age < n.sus;
      struck[si] = { still: !!n.mt || (age > 1 && !held), n, age, held };
    }
    for (let s = 0; s < v.nStr; s++) {
      const y = v.yOf(s), col = this.lane(s);
      const raw = struck[s];
      const hs = raw && !v.outside(raw.n.t) ? this.hotK(v, raw.n) : HOT_ZERO, hk = hs.k;
      const k = Math.max(v.act[s], hk);
      const lw = clamp(v.ppf * (0.03 - s * 0.0028), 1, 5.5);
      const hit = raw && (!raw.still || hk > 0.01) ? raw : null;
      let swing = !hit || st.vis < 0.05 ? 0
        : PITCH * (hit.n.pm ? 0.09 : 0.17) * (hit.n.ac ? 1.25 : 1) * Math.exp(-hit.age / (hit.n.pm ? 0.06 : hit.held ? Math.max(0.6, hit.n.sus * 0.7) : 0.3)) * st.vis;
      if (hit && hk > 0.01) swing = Math.max(swing, PITCH * (hit.n.pm ? 0.06 : 0.15) * hk);
      const u = hit && hit.held ? (t - hit.n.t) / hit.n.sus : 0;
      const push = hit && hit.held ? bendY(hit.n, u) + vibY(hit.n, t) : 0;
      let pts: Pt[];
      let ghost: [Pt[], Pt[]] | null = null;
      if (swing < PITCH * 0.006 && Math.abs(push) < PITCH * 0.01) {
        const a = v.P(fretX(STR_L), y, 0), b = v.P(sxR, y, 0);
        if (!a || !b) continue;
        pts = [a, b];
      } else {
        const n = (hit as LaneHit).n, xp = n.f > 0 ? noteX(n, (hit as LaneHit).held ? u : 0, 0) : fretX(0);
        const ph = Math.sin((hit as LaneHit).age * Math.PI * 2 * (19 + s * 2.3));
        const shape = (x: number) => x <= xp ? 0 : 1 - Math.exp(-(x - xp) / (FW * 1.5));
        const rest = (x: number) => x <= 0 ? 0 : x <= xp ? push * (x / Math.max(xp, 1e-6)) : push * (1 - (x - xp) / (sxR - xp));
        const xs = [fretX(STR_L), 0];
        if (xp > 0.0001) xs.push(xp);
        for (let q = 1; q <= 14; q++) { const x = xp + q * FW * 0.5; if (x < sxR) xs.push(x); }
        xs.push(sxR);
        pts = []; const up: Pt[] = [], dn: Pt[] = [];
        for (const x of xs) {
          const w = shape(x) * swing, r0 = rest(x), q = v.P(x, y + r0 + w * ph, 0);
          if (!q) continue;
          pts.push(q);
          if (swing >= PITCH * 0.02) { const e1 = v.P(x, y + r0 + w, 0), e2 = v.P(x, y + r0 - w, 0); if (e1 && e2) { up.push(e1); dn.push(e2); } }
        }
        if (pts.length < 2) continue;
        if (up.length > 1) ghost = [up, dn];
      }
      if (k > 0.02 && st.fx) {
        c.globalCompositeOperation = 'lighter';
        c.strokeStyle = rgba(this.lite(col, 0.4 * hk), clamp(0.36 * k + 0.5 * hk, 0, 1));
        c.lineWidth = lw * (3.8 + 3.2 * hk);
        this.poly(pts); c.stroke(); c.globalCompositeOperation = 'source-over';
      }
      if (ghost) {
        c.strokeStyle = rgba(col, 0.3); c.lineWidth = Math.max(1, lw * 0.7); c.lineJoin = 'round';
        this.poly(ghost[0]); c.stroke(); this.poly(ghost[1]); c.stroke();
      }
      c.strokeStyle = k > 0.02 ? this.lite(col, clamp(0.25 * k + 0.5 * hk, 0, 0.9)) : col;
      c.globalAlpha = clamp(0.5 + 0.5 * k, 0, 1); c.lineWidth = lw * (1 + 0.35 * k + 0.5 * hk); c.lineJoin = 'round';
      this.poly(pts); c.stroke(); c.globalAlpha = 1;
    }
  }

  /** Названия нот строя у нулевого лада. Без подложки — боковая сцена (динамики) видна из-за них. */
  private drawTuneNames(v: View) {
    const st = this.state;
    const nm = st.tuneNames;
    for (let s = 0; s < v.nStr; s++) {
      const p = v.P(fretX(TUNE_L), v.yOf(s), 0), col = this.lane(s);
      if (p && nm[s] && p.x > -20 && p.x < v.W + 20) this.sprites.label(this.state, nm[s], p.x, p.y, clamp(v.ppf * 0.17, 10, 20), col, 0.9 * st.vis, col);
    }
  }

  private drawChordEv(v: View, ev: ChordEv) {
    const st = this.state, c = this.ctx, t = v.t, A = v.A;
    const d = ev.t - t, an = A[this.chart.anchorIdx(ev.t + 0.002)];
    const x0 = fretX(an.fret - 1), x1 = fretX(Math.min(this.cfg.maxFret, an.fret + an.width - 1));
    const a = d < 0 ? clamp(1 + d / 0.15, 0, 1) : v.fog(ev.t);
    if (a <= 0.01) return;
    let top = YLO + PITCH * 1.25;
    if (!ev.rep) { let hiY = -Infinity; for (const cn of ev.notes) hiY = Math.max(hiY, v.yOf(cn.s)); top = hiY + PITCH * 0.95; }
    ev.landed = d < 0;
    const z = d < 0 ? 0 : v.zOf(ev.t), near = clamp(1 - d / 1.2, 0, 1);
    this.parts.drawChordBox(this.sprites, this.state, ev, x0, x1, top, z, a, near);
    // «зачёт» аккорда: доля звучащих нот → аддитивная подсветка рамки
    if (st.fx && !v.outside(ev.t) && ev.notes.length) {
      let sum = 0; for (const cn of ev.notes) sum += this.hotK(v, cn).k;
      const lit = clamp(sum / ev.notes.length, 0, 1);
      if (lit > 0.02) {
        c.save(); c.globalCompositeOperation = 'lighter';
        this.parts.drawChordBox(this.sprites, this.state, ev, x0, x1, top, z, a * 0.55 * lit, 1);
        c.restore();
      }
    }
  }

  /** Нота в полёте: хвост сустейна, корпус, свечение, номер лада + «зачёт». */
  private drawNote(v: View, n: RNote) {
    const st = this.state, c = this.ctx, A = v.A, t = v.t, cfg = this.cfg;
    const d = n.t - t, s = clamp(n.s, 0, v.nStr - 1), grey = v.outside(n.t);
    const { k: hk, b: hb } = this.hotK(v, n);
    const lit = grey ? 0 : hk;                                   // вне цикла не подсвечиваем
    const hue = grey ? cfg.greyColor : this.lane(s);
    const col = lit > 0.01 ? this.lite(hue, 0.35 * lit) : hue;   // hex! уходит в glow/rgba/drawHead
    const y = v.yOf(s);
    const an = A[this.chart.anchorIdx(n.t + 0.002)], ax0 = fretX(an.fret - 1), ax1 = fretX(Math.min(cfg.maxFret, an.fret + an.width - 1));
    const zoneMid = (ax0 + ax1) / 2, open = n.f <= 0;
    const tw = open ? (ax1 - ax0) * 0.5 : FW * 0.13;

    if (sustained(n)) {
      // хвост должен оставаться видимым у горизонта — нота ещё звучит
      const tailFog = (tau: number) => Math.max(v.fog(tau), TAIL_MIN_A * st.vis);
      this.parts.drawTail(n, t, y, col, zoneMid, tw, tailFog);
      // второй, аддитивный слой хвоста — «нота звучит прямо сейчас»
      if (lit > 0.01 && st.fx) {
        c.save(); c.globalCompositeOperation = 'lighter';
        this.parts.drawTail(n, t, y, this.lite(hue, 0.5), zoneMid, tw, (tau) => tailFog(tau) * 0.6 * lit);
        c.restore();
      }
    }
    if (n.linked || d < 0) return;
    const z = v.zOf(n.t), al = v.fog(n.t);
    if (al <= 0.01) return;
    const inChord = n.ch !== undefined;

    if (open) {
      const hh = PITCH * 0.16;
      const a = v.P(ax0, y - hh, z), b = v.P(ax1, y - hh, z), cc = v.P(ax1, y + hh, z), e = v.P(ax0, y + hh, z);
      if (!a || !b || !cc || !e) return;
      if (!inChord) {
        c.strokeStyle = rgba(col, clamp((0.7 + 0.3 * lit) * al, 0, 1));
        c.lineWidth = clamp(a.s * FW * 0.03, 1, 3) * (1 + 0.5 * lit);
        c.beginPath(); this.seg(v.P(ax0, 0, z), v.P(ax0, y, z)); this.seg(v.P(ax1, 0, z), v.P(ax1, y, z)); c.stroke();
      }
      c.globalAlpha = al;
      this.quad(a, b, cc, e, n.pm || n.mt ? rgba(col, clamp(0.45 + 0.4 * lit, 0, 1)) : col);
      c.strokeStyle = this.lite(col, clamp(0.5 + 0.45 * lit, 0, 1));
      c.lineWidth = clamp(a.s * FW * 0.018, 0.8, 2) * (1 + 0.7 * lit);
      c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.lineTo(cc.x, cc.y); c.lineTo(e.x, e.y); c.closePath(); c.stroke();
      c.globalAlpha = 1;
      const mx = (a.x + b.x) / 2, my = (a.y + e.y) / 2, rw = Math.abs(b.x - a.x);
      // Palm mute / mute на открытой струне. Белый крест полного глушения (mute)
      // показываем только при включённых подписях. Логика повторяет «головку»
      // прижатой ноты (sprites.headShape): mute — маленькая штриховая отметка,
      // palm mute — компактный обрезанный крестик «как у головки» (не по всей планке).
      if (n.pm || n.mt) {
        const isMute = n.mt;
        if (!isMute || st.showLabels) {
          c.save();
          c.globalAlpha = al;
          if (isMute) {
            // Fret-hand mute (n.mt): маленький штриховой крест по центру планки того же
            // размера, что у «головки» прижатой ноты — не растянут по планке.
            const midW = (ax0 + ax1) / 2;
            const cl = v.P(midW - FW * 0.3, y, z), cr = v.P(midW + FW * 0.3, y, z);
            const xw = cl && cr ? Math.max(Math.hypot(cr.x - cl.x, cr.y - cl.y) / 2, 2.5) : 2.5;
            const hhx = xw * (PITCH * 0.41) / (FW * 0.3);
            const u = hhx * 0.72;
            const ox = (a.x + b.x + cc.x + e.x) / 4, oy = (a.y + b.y + cc.y + e.y) / 4;
            c.translate(ox, oy);
            this.sprites.muteCross(c, u * 1.25, u, '#fff', Math.max(1.3, hhx * 0.34));
          } else {
            // Palm mute (n.pm): компактный крестик «как у прижатой ноты» — тот же размер
            // и вид (sprites.palmMuteCross), а не растянутый по всей планке. Габариты —
            // эквивалентные головке (xw/hhx той же формулы, что и у «головки» drawNote и
            // у отметки mt выше), по центру планки, повёрнут вдоль неё. Тёмная середина.
            const midW = (ax0 + ax1) / 2;
            const cl = v.P(midW - FW * 0.3, y, z), cr = v.P(midW + FW * 0.3, y, z);
            const ox = (a.x + b.x + cc.x + e.x) / 4, oy = (a.y + b.y + cc.y + e.y) / 4;
            if (cl && cr) {
              const xw = Math.max(Math.hypot(cr.x - cl.x, cr.y - cl.y) / 2, 2.5);
              const hhx = xw * (PITCH * 0.41) / (FW * 0.3);
              const rot = Math.atan2(cr.y - cl.y, cr.x - cl.x);
              c.save();
              c.translate(ox, oy);
              c.rotate(rot);
              this.sprites.palmMuteCross(c, xw, hhx, col, 'rgba(0,0,0,0.3)');
              c.restore();
            }
          }
          c.restore();
        }
      }
      if (d < 0.9) this.surface.glow(col, mx, my, rw * 0.6, Math.max(6, a.s * PITCH * 1.2), 0.3 * (1 - d / 0.9) * al);
      if (lit > 0.01) {
        this.hotGlow(this.lite(hue, 0.45), mx, my, rw * 0.8, Math.max(8, a.s * PITCH * 2.4), (0.55 * lit + 0.5 * hb) * al);
        this.hotRing(mx, my, 0, rw * 0.5, Math.max(3, a.s * PITCH * 0.5), hb * al, hue);
      }
      return;
    }

    const xc = fretMid(n.f), pl = v.P(xc - FW * 0.3, y, z), pr = v.P(xc + FW * 0.3, y, z);
    if (!pl || !pr) return;
    const cx = (pl.x + pr.x) / 2, cy = (pl.y + pr.y) / 2;
    if (cx < -80 || cx > v.W + 80) return;
    const hw = Math.hypot(pr.x - pl.x, pr.y - pl.y) / 2, hh = hw * (PITCH * 0.41) / (FW * 0.3);
    const rot = Math.atan2(pr.y - pl.y, pr.x - pl.x);

    if (!inChord) {
      this.quad(v.P(xc - FW * 0.46, 0, z + FW * 0.22), v.P(xc + FW * 0.46, 0, z + FW * 0.22),
        v.P(xc + FW * 0.46, 0, z - FW * 0.22), v.P(xc - FW * 0.46, 0, z - FW * 0.22),
        `rgba(122,176,196,${(0.42 * al).toFixed(3)})`);
      const base = v.P(xc, 0, z);
      if (base) {
        c.strokeStyle = rgba(col, clamp((0.85 + 0.15 * lit) * al, 0, 1));
        c.lineWidth = clamp(hw * 0.11, 1, 4) * (1 + 0.5 * lit);
        c.beginPath(); c.moveTo(base.x, base.y); c.lineTo(cx, cy + hh); c.stroke();
      }
    }
    this.sprites.setSkew(v.P(xc, y + PITCH * 0.4, z), v.P(xc, y - PITCH * 0.4, z));
    const gk = sstep(1 - d / 1.4);
    if (gk > 0.01 && !grey) this.surface.glow(col, cx, cy, hw * 2.3, hh * 3.6, 0.4 * gk * gk * al, true);
    if (lit > 0.01) {
      this.hotGlow(this.lite(hue, 0.4), cx, cy, hw * (2.8 + 1.2 * hb), hh * (4.4 + 2.0 * hb), (0.6 * lit + 0.7 * hb) * al);
      const pb = v.P(xc, 0, z);
      if (pb) this.hotGlow(this.lite(hue, 0.3), pb.x, pb.y, hw * 2.4, hh * 1.1, 0.45 * lit * al);
    }
    const swell = 1 + 0.08 * hb;
    this.sprites.drawHead(this.state, cx, cy, rot, hw * swell, hh * swell, col, n, al, grey ? 0 : Math.max(gk, lit));
    if (lit > 0.01) this.hotRing(cx, cy, rot, hw, hh, hb * al, hue);

    if (st.showNums && n.lab) {
      const p = v.P(xc, 0, z + FW * (inChord ? 0.62 : 0.6));
      if (p) {
        const fs = p.s * FW * 0.5, na = al * clamp((d * this.geom.sc - 0.12) / 0.8, 0, 1), nIn = numFadeIn(fs);
        if (nIn > 0 && na * nIn > 0.02)
          this.sprites.label(this.state, String(n.f), p.x, p.y, fs,
            grey ? '#aab2ba' : (lit > 0.01 ? this.lite('#ffab1f', 0.6 * lit) : '#ffab1f'), na * nIn,
            !grey && d < 1.2 && na > 0.5 ? 'rgba(255,150,0,0.8)' : null,
            this.camera.neckAxes(xc, 0, z + FW * (inChord ? 0.62 : 0.6)));
      }
    }
  }

  /** Рамки взятых нот у плоскости камеры + вспышка «зачёта». */
  private drawHeads(v: View) {
    const st = this.state, c = this.ctx, t = v.t, cfg = this.cfg;
    for (const it of v.items) {
      const n = it.n;
      if (!n || n.f <= 0) continue;
      const d = n.t - t, held = d < 0 && n.t + n.sus > t && sustained(n);
      const { k: hk, b: hb } = this.hotK(v, n);
      const outside = v.outside(n.t), lit = outside ? 0 : hk;
      if (!held && (d > 0.75 || d < -0.22) && lit <= 0.01) continue;
      if (n.linked && !held && lit <= 0.01) continue;
      const s = clamp(n.s, 0, v.nStr - 1), hue = outside ? cfg.greyColor : this.lane(s);
      const col = lit > 0.01 ? this.lite(hue, 0.4 * lit) : hue; // hex для glow/rgba
      const y = v.yOf(s);
      const u = held ? (t - n.t) / n.sus : 0;
      const xc = noteX(n, u, 0), yy = y + (held ? bendY(n, u) + vibY(n, t) : 0);
      const pl = v.P(xc - FW * 0.34, yy, 0), pr = v.P(xc + FW * 0.34, yy, 0);
      if (!pl || !pr) continue;
      const cx = (pl.x + pr.x) / 2, cy = (pl.y + pr.y) / 2, rot = Math.atan2(pr.y - pl.y, pr.x - pl.x);
      const sk = this.sprites.setSkew(v.P(xc, yy + PITCH * 0.4, 0), v.P(xc, yy - PITCH * 0.4, 0));
      let hw = Math.hypot(pl.x - pr.x, pl.y - pr.y) / 2, hh = sk > 0 ? sk / 2 : hw * (PITCH * 0.4) / (FW * 0.34);
      let a: number;
      if (held) { a = 1; this.surface.glow(col, cx, cy, hw * 2.6, hh * 4.2, 0.55); }
      else if (d >= 0) a = 0.25 + 0.75 * (1 - d / 0.75);
      else { const k = clamp(-d / 0.22, 0, 1); a = 1 - k; hw *= 1 + 0.3 * k; hh *= 1 + 0.22 * k; this.surface.glow(col, cx, cy, hw * 2.8, hh * 4.6, 0.75 * (1 - k)); }
      if (lit > 0.01) {
        a = Math.max(a, lit);
        this.hotGlow(this.lite(hue, 0.45), cx, cy, hw * (3.0 + 1.4 * hb), hh * (5.0 + 2.4 * hb), (0.65 * lit + 0.8 * hb) * st.vis);
        const pb = v.P(xc, 0, 0);
        if (pb) this.hotGlow(this.lite(hue, 0.3), pb.x, pb.y, hw * 2.6, hh * 1.2, 0.5 * lit * st.vis);
      }
      c.save(); this.sprites.headFrame(cx, cy, rot);
      c.globalAlpha = clamp(a * st.vis, 0, 1); c.lineJoin = 'round';
      this.surface.rr(-hw, -hh, hw * 2, hh * 2, hh * 0.3, c);
      if (held || d < 0 || lit > 0.01) { c.fillStyle = rgba(col, clamp((held ? 0.45 : 0.35) + 0.4 * lit, 0, 1)); c.fill(); }
      c.strokeStyle = held || d < 0.12 ? this.lite(col, 0.55) : col;
      c.lineWidth = Math.max(1.5, hh * (0.34 + 0.3 * lit)); c.stroke();
      if (lit > 0.01) { // белая кромка «взято»
        c.globalCompositeOperation = 'lighter';
        c.globalAlpha = clamp(0.9 * lit * st.vis, 0, 1);
        c.strokeStyle = this.lite(hue, 0.85); c.lineWidth = Math.max(1, hh * 0.18); c.stroke();
      }
      c.restore(); c.globalAlpha = 1;
      if (lit > 0.01) this.hotRing(cx, cy, rot, hw, hh, hb * st.vis, hue);
    }
  }

  /** Пиллюли пальцев (аппликатура) и имя аккорда у держания. */
  private drawFingers(v: View) {
    const st = this.state;
    if (st.showFingers && st.holds.length) for (const m of fingerPills(this.state, v.t, v.yOf)) {
      const kk = sstep(m.k) * st.vis, z = (1 - kk) * FING_Z;
      const pa = v.P(m.x, m.ya, z), pb = v.P(m.x, m.yb, z), pt = v.P(m.x, m.yt, z);
      if (pa && pb && pt && pa.x > -40 && pa.x < v.W + 40) this.parts.drawPill(this.sprites, this.state, pa, pb, pt, pt.s * FW * 0.15, m.g, kk, this.camera.neckAxes(m.x, m.yt, z));
    }
    if (st.showChord && st.holds.length) {
      const k = lowerBound(st.holds, 't', v.t + 1e-6) - 1, h = st.holds[k], nx = st.holds[k + 1];
      if (h && h.name && v.t <= h.t1 + 0.3) {
        let a = clamp((h.t1 + 0.3 - v.t) / 0.3, 0, 1);
        if (nx && nx.name) a = Math.min(a, clamp((nx.t - 0.22 - v.t) / 0.2, 0, 1));
        const an = v.A[this.chart.anchorIdx(h.t + 0.002)], p = v.P(fretX(an.fret - 1), nameY(this.state), 0);
        if (p) this.parts.chordName(this.sprites, this.state, h.name, p, p.s, a * st.vis, this.camera.neckAxes(fretX(an.fret - 1), nameY(this.state), 0));
      }
    }
  }

  /** Подсветка активных ладов + переход зоны к следующему якорю. */
  private drawActiveZone(v: View) {
    const t = v.t, cfg = this.cfg, inlay = cfg.inlays;
    let za = v.zf0, zb = v.zf1;
    const nx = v.A[v.ai + 1];
    if (nx) {
      const n0 = nx.fret - 1, n1 = Math.min(cfg.maxFret, nx.fret + nx.width - 1);
      if (n0 !== v.zf0 || n1 !== v.zf1) {
        const D = Math.min(FING_MOVE, Math.max(nx.t - v.curA.t, 0.12)), u = clamp((t - (nx.t - D)) / D, 0, 1);
        za = lerp(v.zf0, n0, u); zb = lerp(v.zf1, n1, u);
      }
    }
    for (let f = 1; f <= cfg.maxFret; f++) {
      const g = clamp(Math.min(f, zb) - Math.max(f - 1, za), 0, 1);
      if (g <= 0.001 && !inlay.has(f)) continue;
      const p = v.P(fretMid(f), 0, FW * 0.4);
      if (!p || p.x < -30 || p.x > v.W + 30) continue;
      const fs = p.s * FW * 0.4;
      if (fs < 6) continue;
      const ax = this.camera.neckAxes(fretMid(f), 0, FW * 0.4);
      if (g < 0.999 && inlay.has(f)) this.sprites.label(this.state, String(f), p.x, p.y, fs * 0.92, '#1c8f86', 0.85 * (1 - g), null, ax);
      if (g > 0.001) this.sprites.label(this.state, String(f), p.x, p.y, fs * (0.92 + 0.08 * g), '#ffb01f', g, 'rgba(255,140,0,0.75)', ax);
    }
  }

  /** Экран поверх хайвэя: полоса фраз, индикатор попадания, диаграмма аккорда. */
  private drawOverlay(v: View) {
    const st = this.state;
    this.parts.drawPhraseBars(this.state, v.t, v.off0);
    if (st.showHit) this.parts.drawHitLight(this.state, v.t);
    if (st.showDiagram && st.holds.length) this.parts.drawChordDiagram(this.state, v.t, v.curA);
  }
}

/**
 * Создаёт рендер для данного canvas. Все зависимости (состояние, гитарный хост,
 * поверхность, камера, геометрия прокрутки, чартовый процессор, контроллер лупа)
 * передаются через HighwayDeps; config — по умолчанию.
 */
export function attachHighway(canvas: HTMLCanvasElement, deps: HighwayDeps, config: HighwayConfig = DEFAULT_HIGHWAY_CONFIG): Highway {
  return new Highway(canvas, config, deps);
}
