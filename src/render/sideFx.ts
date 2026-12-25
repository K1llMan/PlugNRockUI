import { clamp, lowerBound } from '../core/util';
import type { EngineState } from '../core/state';
import type { Raster } from './raster';
import type { Surface } from './surface';

/**
 * Элемент боковой сцены — заменяемое фоновое оформление (динамик, видео, картинка, своё).
 * Рисуется в экранном пространстве позади грифа. Кастомизация = замена самого элемента:
 * реализуйте этот интерфейс и передайте экземпляр через HighwayConfig.sideFx.
 */
export interface SideFx {
  /** Отрисовка элемента. t — время чарта (сек), vis — видимость сцены 0..1. */
  draw(W: number, H: number, t: number, vis: number): void;
  /** Опционально: освободить ресурсы (видео, слушатели и т.п.) при уничтожении хайвэя. */
  dispose?(): void;
}

/* ---------------------------------------------------------------------------------------
 * Внутренняя настройка дефолтного элемента. Это не публичный API кастомизации — внешний
 * вид меняется заменой элемента (SideFx), а не параметрами. Порт референса
 * rocksmith-speaker-animation.html: dot-matrix динамик (3 яруса), волновая сетка на «полу»
 * дорожки и мерцающие фон-частицы. Пульсация динамиков привязана к играющим нотам (state.all).
 * --------------------------------------------------------------------------------------- */

/** Ярусы динамика: концентрические точечные кольца на разной глубине (обруч → конус → крышка). */
const TIERS = [
  { r0: 175, r1: 235, z0: 25, z1: 0, rings: 6, per: 76, dot: 3.1, bright: 1.0, cap: false },
  { r0: 112, r1: 152, z0: -55, z1: -30, rings: 5, per: 68, dot: 2.3, bright: 0.78, cap: false },
  { r0: 0, r1: 88, z0: -115, z1: -95, rings: 9, per: 56, dot: 1.65, bright: 0.62, cap: true },
];
/** Поворот динамика к центру сцены и фокусное расстояние проекции. */
const ROT_Y = -0.58, ROT_X = -0.14, FOCAL = 520;
/** Множитель размера динамика: масштабирует модель в projSpk; FOCAL/SPK_OFF
 * масштабируются вместе с ней, поэтому перспектива идентична немасштабированной. */
const SPK_SCALE = 1.5;
/** Наклон «пола» дорожки (рад) и смещения проекции динамика/дорожки по глубине. */
const LANE_PITCH = 0.36, LANE_OFF = 220, SPK_OFF = 260;
/** Тригонометрия углов поворота/наклона — считается один раз (проекция по точкам горячая). */
const CY = Math.cos(ROT_Y), SY = Math.sin(ROT_Y);
const CX = Math.cos(ROT_X), SX = Math.sin(ROT_X);
const CP = Math.cos(LANE_PITCH), SP = Math.sin(LANE_PITCH);
/** Плотность волновой сетки (столбцов вдоль, рядов вглубь). */
const WAVE_COLS = 40, WAVE_ROWS = 28;
/** Число мерцающих фон-частиц. */
const PART_N = 90;
/** Окно поиска (сек) звучащих нот для пульса динамиков: хвост самой старой ноты в нём уже ~0.01. */
const NOTE_RING = 2.5;
/** Цвета точек ярусов динамика (от внешнего обруча к центру), формат 'r,g,b'. */
const TIER_COL = ['195,248,185', '165,235,185', '130,210,180'];
/** Цвета гало частиц (розовая / зелёная) и их ярких ядер (формат 'r,g,b'). */
const PART_GLOW = ['#ff6ec8', '#5fdcb4'], PART_CORE = ['255,235,250', '215,255,230'];

/** Точка динамика в локальном 3D-пространстве (до поворота и проекции). */
interface SpkPt { x: number; y: number; z: number; tier: number; dot: number; bright: number }
/** Точка волновой сетки: нормированные координаты + мировые x/z на «полу». */
interface WavePt { nc: number; nr: number; x: number; z: number }
/** Мерцающая фоновая частица: мировые координаты + посчитанные на кадр экранные. */
interface Part {
  x: number; y: number; z: number; size: number; pink: boolean;
  vx: number; vy: number; sway: number; phase: number; flick: number;
  sx: number; sy: number; ok: boolean; alpha: number; radius: number;
}

/** Строит точки динамика: кольца ярусов со сдвигом чередующихся рядов (шахматная плотность). */
function buildSpeaker(): SpkPt[] {
  const pts: SpkPt[] = [];
  TIERS.forEach((tr, tier) => {
    for (let r = 0; r < tr.rings; r++) {
      const u = tr.rings > 1 ? r / (tr.rings - 1) : 0;
      const radius = tr.r0 + (tr.r1 - tr.r0) * u;
      let z = tr.z0 + (tr.z1 - tr.z0) * u;
      if (tr.cap) z += Math.cos(u * Math.PI * 0.5) * 14; // купол пылезащитного колпачка
      if (radius === 0) { pts.push({ x: 0, y: 0, z, tier, dot: tr.dot, bright: tr.bright }); continue; }
      const count = tr.cap ? Math.max(6, Math.round(tr.per * u)) : tr.per;
      const off = (r % 2) * (Math.PI / count);
      for (let i = 0; i < count; i++) {
        const a = (i / count) * Math.PI * 2 + off;
        pts.push({ x: Math.cos(a) * radius, y: Math.sin(a) * radius, z, tier, dot: tr.dot, bright: tr.bright });
      }
    }
  });
  return pts;
}

/** Строит сетку волн: левая половина сцены (от -620 слева до 80 у центра), вглубь по z. */
function buildWaves(): WavePt[] {
  const pts: WavePt[] = [];
  for (let row = 0; row < WAVE_ROWS; row++) {
    const nr = row / (WAVE_ROWS - 1);
    for (let col = 0; col < WAVE_COLS; col++) {
      const nc = col / (WAVE_COLS - 1);
      pts.push({ nc, nr, x: -620 + nc * 700, z: -60 + nr * 1020 });
    }
  }
  return pts;
}

/** Бакет точек одного стиля для батчевой отрисовки: плоский массив [x, y, r, …] + fillStyle. */
interface DotBucket { pts: number[]; style: string }

/**
 * Рисует бакеты путями: по одному fill() на бакет вместо точки-по-точки. На WebGL-
 * бэкенде (RasterGL) каждый fill — отдельный draw-call со своей загрузкой буфера,
 * поэтому это главная оптимизация dot-matrix эффекта: ~2000 точек вместо ~2000
 * draw-call'ов за кадр дают десятки.
 */
function flushBuckets(ctx: Raster, buckets: Iterable<DotBucket>): void {
  for (const bk of buckets) {
    const pts = bk.pts;
    if (!pts.length) continue;
    ctx.fillStyle = bk.style;
    ctx.beginPath();
    for (let i = 0; i < pts.length; i += 3) {
      // moveTo в правую точку круга: arc начнёт новую подобласть и не соединит
      // линию с предыдущей точкой.
      ctx.moveTo(pts[i] + pts[i + 2], pts[i + 1]);
      ctx.arc(pts[i], pts[i + 1], pts[i + 2], 0, Math.PI * 2);
    }
    ctx.fill();
  }
}

/**
 * Дефолтный боковой элемент: тёмно-бирюзовая сцена с парой зеркальных dot-matrix
 * динамиков, волнами и мерцающими частицами (в духе фона Rocksmith 2014). Рисуется позади грифа.
 * Динамики колеблются в такт играющим нотам; волны и частицы живут на собственном реальном
 * времени (не зависят от частоты кадров и паузы). Богаче всего эффект смотрится на Canvas2D.
 * Все ~3000 точек кадра рисуются батчами (flushBuckets): точки одного стиля идут в один
 * путь/один fill — это критично для WebGL-бэкенда, где каждый fill — отдельный draw-call.
 */
export class SpeakerSideFx implements SideFx {
  private readonly surface: Surface;
  private readonly state: EngineState;
  private readonly spk = buildSpeaker();
  private readonly waves = buildWaves();
  private parts: Part[] = [];
  private clock = 0;       // реальное время (волны/частицы), сек
  private lastNow = -1;    // performance.now() предыдущего кадра, сек
  /** Пульс ярусов динамика от играющих нот — считается один раз за кадр, а не на точку. */
  private readonly tierPulse: number[] = TIERS.map(() => 0);
  /** Масштаб сцены относительно эталонной высоты окна 720 px; пересчитывается каждый кадр в draw().
   *  Камера хайвэя масштабируется от высоты окна (k = H/2/tan(FOV/2)), поэтому боковая сцена
   *  растёт/уменьшается синхронно с грифом при изменении размеров окна. */
  private u = 1;

  constructor(surface: Surface, state: EngineState) {
    this.surface = surface;
    this.state = state;
  }

  draw(W: number, H: number, t: number, vis: number) {
    if (vis <= 0.01 || W < 2 || H < 2) return;
    // Реальное время для волн/частиц: стабильная скорость при любой частоте кадров.
    const now = performance.now() / 1000;
    const dt = this.lastNow < 0 ? 1 / 60 : Math.min(0.1, now - this.lastNow);
    this.lastNow = now;
    this.clock += dt;

    const ctx = this.surface.ctx;
    const spkX = W * 0.14, spkY = H * 0.46;   // динамики слева и справа, повёрнуты к центру
    const laneX = W * 0.44, laneY = H * 0.62; // точка схода перспективы «пола» дорожки
    // Все фиксированные размеры сцены ниже умножаются на u — эталон 720p, как перспектива камеры хайвэя.
    this.u = H / 720;

    // 1) Фон: тёмная база + бирюзовые свечения. surface.glow уважает state.fx и сбрасывает
    //    composite-операцию, поэтому все свечения рисуются ДО аддитивного блока точек.
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#03080d';
    ctx.fillRect(0, 0, W, H);
    this.surface.glow('#14424c', (spkX + laneX) / 2, spkY, W * 0.6, H * 0.75, 0.8 * vis);
    this.surface.glow('#7fe0b8', spkX - 20, spkY, 300 * this.u, 300 * this.u, 0.13 * vis);
    this.surface.glow('#7fe0b8', W - spkX + 20, spkY, 300 * this.u, 300 * this.u, 0.13 * vis);

    // 2) Частицы: обновить и нарисовать мягкие гало (пока composite ещё не 'lighter').
    this.updateParts(W, H, dt, laneX, spkY);
    for (const p of this.parts) {
      if (!p.ok) continue;
      const gr = p.radius * 3.6;
      this.surface.glow(PART_GLOW[p.pink ? 0 : 1], p.sx, p.sy, gr, gr, p.alpha * 0.55 * vis);
    }

    // 3) Аддитивный блок точек: волны → ядра частиц → динамики (левый и зеркальный правый).
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    //this.drawWaves(ctx, W, laneX, laneY, vis);
    this.drawCores(ctx, vis);
    this.drawSpeaker(ctx, spkX, spkY, t, vis, 1);
    this.drawSpeaker(ctx, W - spkX, spkY, t, vis, -1);
    ctx.restore();
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
  }

  /** Огибающая играющих нот: сумма атак звучащих нот с мягкой сатурацией (по state.all).
   * Каждая нота (кроме продолжений сустейна — `linked`, у них атака уже была на родительской)
   * даёт быструю атаку (~20 мс) и экспоненциальный спад, привязанный к сустейну (потолок 1.2 с);
   * аккорды и быстрые проходы суммируются и держат динамик «поднятым». */
  private notePulse(tau: number): number {
    const notes = this.state.all;
    if (!notes.length) return 0;
    let sum = 0;
    for (let i = lowerBound(notes, 't', tau - NOTE_RING); i < notes.length; i++) {
      const n = notes[i];
      if (n.t > tau) break;
      if (n.linked) continue;
      const age = tau - n.t;
      const sus = clamp(n.sus, 0.12, 1.2);
      sum += (1 - Math.exp(-age / 0.02)) * Math.exp(-age / (sus * 0.45));
    }
    return 1 - Math.exp(-sum * 1.8);
  }

  /** Проекция точки динамика: поворот к центру сцены + перспектива (тригонометрия — константы модуля).
   * dir = 1 — левый динамик, dir = -1 — правый: зеркало относительно вертикальной оси инвертирует x
   * и знак синуса ROT_Y (глубина z2 и наклон не меняются — оба динамика освещены и пульсируют одинаково).
   * Модель масштабируется на SPK_SCALE * u (u — масштаб окна, см. draw); FOCAL/SPK_OFF масштабируются
   * вместе с ней — перспектива идентична немасштабированной, только крупнее. */
  private projSpk(x: number, y: number, z: number, ox: number, oy: number, dir: number) {
    const k = SPK_SCALE * this.u;
    x *= k * dir; y *= k; z *= k;
    const sy = SY * dir;
    const x1 = x * CY - z * sy, z1 = z * CY + x * sy;
    const y2 = y * CX - z1 * SX, z2 = z1 * CX + y * SX;
    const fk = FOCAL * k;
    const s = fk / (fk + z2 + SPK_OFF * k);
    return { x: ox + x1 * s, y: oy + y2 * s, s, z: z2 };
  }

  /** Проекция точки «пола» дорожки: горизонтальная плоскость с перспективой вдаль (тригонометрия — константы модуля).
   *  Мировые координаты и оптика (FOCAL/LANE_OFF) масштабируются на u: s инвариантен, а экранные смещения
   *  растут пропорционально окну — перспектива идентична эталонной, только крупнее (тот же приём, что в projSpk). */
  private projLane(x: number, y: number, z: number, hx: number, hy: number) {
    const m = this.u;
    x *= m; y *= m; z *= m;
    const y1 = y * CP - z * SP, z1 = z * CP + y * SP;
    const fk = FOCAL * m;
    const s = fk / (fk + z1 + LANE_OFF * m);
    return { x: hx + x * s, y: hy + y1 * s, s, z: z1 };
  }

  /** Волны на «полу» дорожки (только левая половина): колыхание + подсветка гребней.
   * Точки батчатся по квантованному цвету+альфе (один fill на бакет). */
  private drawWaves(ctx: Raster, W: number, laneX: number, laneY: number, vis: number) {
    const halfX = W * 0.5, time = this.clock;
    const buckets = new Map<number, DotBucket>();
    for (const wp of this.waves) {
      const w1 = Math.sin(wp.nc * 7.5 - time * 1.2 + wp.nr * 4.0) * 34;
      const w2 = Math.cos(wp.nc * 4.2 + wp.nr * 6.5 - time * 0.8) * 22;
      const pr = this.projLane(wp.x, 120 + w1 + w2, wp.z, laneX, laneY);
      if (pr.s <= 0.1 || pr.x > halfX) continue;
      const crest = clamp((-w1 - w2 + 40) / 85, 0, 1);
      const fadeX = Math.sin(wp.nc * Math.PI), fadeZ = Math.sin(wp.nr * Math.PI);
      const cFade = clamp((halfX - pr.x) / (W * 0.12), 0, 1);
      const a = (0.16 + crest * 0.72) * Math.pow(fadeX, 0.65) * Math.pow(fadeZ, 0.8) * cFade * vis;
      if (a <= 0.02) continue;
      const r = (40 + crest * 55 * (1 - wp.nc)) | 0, g = (130 + crest * 90 - wp.nc * 40) | 0, b = (215 + crest * 40) | 0;
      // Ключ бакета: цвет, квантованный до 3 бит на канал, + альфа до 4 бит; стиль
      // берётся из точного цвета первой точки бакета (квантование лишь группирует,
      // шаг ≤ 1/32 на канал — на мелких точках незаметно).
      const key = (((r >> 5) << 10) | ((g >> 5) << 7) | ((b >> 5) << 4) | Math.min(15, (a * 16) | 0));
      let bk = buckets.get(key);
      if (!bk) { bk = { pts: [], style: `rgba(${r},${g},${b},${a.toFixed(3)})` }; buckets.set(key, bk); }
      bk.pts.push(pr.x, pr.y, Math.max(0.4, (1.35 + crest * 1.75) * pr.s * this.u));
    }
    flushBuckets(ctx, buckets.values());
  }

  /** Ядра частиц (яркий центр поверх гало) — в аддитивном блоке; батч по цвету+альфе. */
  private drawCores(ctx: Raster, vis: number) {
    const buckets = new Map<number, DotBucket>();
    for (const p of this.parts) {
      if (!p.ok || p.alpha <= 0.02) continue;
      const a = clamp(p.alpha * vis, 0, 1);
      const ci = p.pink ? 0 : 1;
      const key = (ci << 4) | Math.min(15, (a * 16) | 0);
      let bk = buckets.get(key);
      if (!bk) { bk = { pts: [], style: `rgba(${PART_CORE[ci]},${a.toFixed(3)})` }; buckets.set(key, bk); }
      bk.pts.push(p.sx, p.sy, Math.max(0.4, p.radius * 0.55));
    }
    flushBuckets(ctx, buckets.values());
  }

  /** Динамик: точечные ярусы, каждый «качает»ся в такт играющим нотам с небольшой задержкой яруса.
   * Пульс считается один раз за кадр на ярус (а не на точку); точки батчатся по ярусу
   * и квантованной альфе (один fill на бакет). dir — сторона зеркала (см. projSpk). */
  private drawSpeaker(ctx: Raster, sx: number, sy: number, t: number, vis: number, dir: number) {
    const idle = 0.5 + 0.5 * Math.sin(this.clock * 1.3);
    const floor = 0.12 * idle * idle;
    const tp = this.tierPulse;
    // Волна от центра к обручу: ярусу даётся всё меньшая задержка.
    for (let tier = 0; tier < tp.length; tier++)
      tp[tier] = Math.max(this.notePulse(t - (2 - tier) * 0.08), floor);
    const buckets = new Map<number, DotBucket>();
    for (const p of this.spk) {
      const pulse = tp[p.tier];
      const pr = this.projSpk(p.x, p.y, p.z + pulse * (16 - p.tier * 3), sx, sy, dir);
      // pr.z в масштабированном пространстве модели (включая масштаб окна u), поэтому константы
      // освещения тоже умножены на SPK_SCALE * u — свет от размера окна не зависит.
      const light = clamp((160 * SPK_SCALE * this.u - pr.z) / (230 * SPK_SCALE * this.u), 0.35, 1.2);
      const a = clamp(p.bright * light * (0.75 + pulse * 0.25) * vis, 0, 1);
      if (a <= 0.02) continue;
      const key = (p.tier << 4) | Math.min(15, (a * 16) | 0);
      let bk = buckets.get(key);
      if (!bk) { bk = { pts: [], style: `rgba(${TIER_COL[p.tier]},${a.toFixed(3)})` }; buckets.set(key, bk); }
      // Радиус точки масштабируется вместе с моделью (pr.s инвариантен к k в projSpk,
      // поэтому масштаб окна u умножается явно) — плотность матрицы сохраняется.
      bk.pts.push(pr.x, pr.y, Math.max(0.5, (p.dot + pulse * 0.7) * pr.s * SPK_SCALE * this.u));
    }
    flushBuckets(ctx, buckets.values());
  }

  /** Создаёт частицу; randomY — случайная высота (иначе возрождение на средней высоте). */
  private mkPart(W: number, H: number, randomY: boolean): Part {
    return {
      x: (Math.random() - 0.35) * Math.max(W, 1300) * 1.2,
      y: randomY ? (Math.random() - 0.5) * Math.max(H, 800) * 1.1 : H * 0.55,
      z: Math.random() * 650 - 50,
      size: Math.random() * 4.0 + 1.4,
      pink: Math.random() > 0.42,
      vx: (Math.random() - 0.3) * 0.3,
      vy: -(Math.random() * 0.35 + 0.12),
      sway: Math.random() * 0.5 + 0.2,
      phase: Math.random() * Math.PI * 2,
      flick: Math.random() * 1.8 + 0.8,
      sx: 0, sy: 0, ok: false, alpha: 0, radius: 0,
    };
  }

  /** Двигает/мерцает частицы и кэширует их экранные координаты для отрисовки. */
  private updateParts(W: number, H: number, dt: number, laneX: number, horizonY: number) {
    if (!this.parts.length)
      for (let i = 0; i < PART_N; i++) this.parts.push(this.mkPart(W, H, true));
    const step = dt * 60;
    for (const p of this.parts) {
      p.x += (p.vx + Math.sin(this.clock * 0.6 + p.phase) * p.sway) * step;
      p.y += p.vy * step;
      if (p.y < -H * 0.6 || p.x > W * 0.9) Object.assign(p, this.mkPart(W, H, false));
      const pr = this.projLane(p.x, p.y, p.z, laneX, horizonY);
      p.ok = pr.s > 0.1;
      p.sx = pr.x; p.sy = pr.y;
      const flick = 0.45 + 0.55 * Math.sin(this.clock * p.flick + p.phase);
      p.alpha = flick * clamp((550 - p.z) / 550, 0.15, 1) * 0.85;
      p.radius = p.size * this.u * pr.s * (0.85 + flick * 0.35);
    }
  }
}