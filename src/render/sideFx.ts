import { clamp, tint } from '../core/util';
import type { Raster } from './raster';
import type { Surface } from './surface';

/**
 * Элемент боковой сцены — заменяемое фоновое оформление (колонки, видео, картинка, своё).
 * Рисуется в экранном пространстве позади грифа. Кастомизация = замена самого элемента:
 * реализуйте этот интерфейс и передайте экземпляр через HighwayConfig.sideFx.
 */
export interface SideFx {
  /** Отрисовка элемента. t — время чарта (сек), vis — видимость сцены 0..1. */
  draw(W: number, H: number, t: number, vis: number): void;
  /** Опционально: освободить ресурсы (видео, слушатели и т.п.) при уничтожении хайвэя. */
  dispose?(): void;
}

/**
 * Внутренняя настройка дефолтной «колонки». Это не публичный API кастомизации —
 * внешний вид меняется заменой элемента (SideFx), а не параметрами.
 */
const SPEAKER = {
  /** Цвета точек, от центра к краям (только #rrggbb). */
  colors: ['#0a2547', '#123f70', '#1a5c96', '#2a86bd', '#43b3d9'],
  /** Число точечных колец на колонку. */
  rings: 5,
  /** Число точек в самом дальнем кольце (ближние масштабируются пропорционально). */
  dotsOuter: 30,
  /** Внешний радиус колонки как доля от min(W, H). */
  radius: 0.3,
  /** Вертикальный центр как доля от H. */
  centerY: 0.5,
  /** Отступ центра первой колонки от края экрана как доля от W. */
  edgeX: 0.055,
  /** Число колонок на каждой стороне. */
  count: 2,
  /** Расстояние между центрами колонок как доля радиуса. */
  spacing: 1.15,
  /** Суммарная непрозрачность точек 0..1. */
  alpha: 0.6,
  /** Радиус точки как доля шага между кольцами. */
  dotScale: 0.2,
  /** Амплитуда пульсации яркости 0..1 (0 — статично). */
  pulse: 0.5,
  /** Частота пульсации, Гц. */
  pulseHz: 0.22,
  /** Интенсивность гало за колонкой 0..1 (уважает state.fx). */
  glow: 0.3,
};

/** Детерминированная «искра» точки: стабильна для (колонка, кольцо, точка), 0..1. */
const sparkle = (a: number, b: number, c: number) => {
  const h = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453;
  return h - Math.floor(h);
};

/**
 * Дефолтный боковой элемент: точечные (dot-matrix) «колонки» по краям сцены.
 * Рисуется позади грифа; пульсация привязана к времени чарта и видимости сцены (vis).
 * Точки батчатся в путь (moveTo+arc → один fill на кольцо), что работает и на 2D-, и на WebGL-растре.
 */
export class SpeakerSideFx implements SideFx {
  private readonly surface: Surface;

  constructor(surface: Surface) { this.surface = surface; }

  draw(W: number, H: number, t: number, vis: number) {
    if (vis <= 0.01 || W < 2 || H < 2) return;
    const R = SPEAKER.radius * Math.min(W, H);
    if (R < 4 || SPEAKER.count < 1) return;
    const ctx = this.surface.ctx;
    const cy = SPEAKER.centerY * H;
    const step = R / Math.max(1, SPEAKER.rings);
    for (const side of [-1, 1]) {
      for (let i = 0; i < SPEAKER.count; i++) {
        const cx = (side < 0 ? SPEAKER.edgeX * W : W - SPEAKER.edgeX * W) + side * i * SPEAKER.spacing * R;
        if (cx + R < 0 || cx - R > W) continue;
        const k = 0.5 + 0.5 * Math.sin(t * Math.PI * 2 * SPEAKER.pulseHz + i * 2.4 + (side < 0 ? 0 : 1.3));
        this.speaker(ctx, cx, cy, R, step, i + (side < 0 ? 0 : 7), k, vis);
      }
    }
  }

  /** Одна колонка: гало, точечные кольца с «искрами», центральная крышка. */
  private speaker(ctx: Raster, cx: number, cy: number, R: number, step: number, seed: number, k: number, vis: number) {
    const bright = SPEAKER.colors[SPEAKER.colors.length - 1];
    if (SPEAKER.glow > 0.01)
      this.surface.glow(bright, cx, cy, R * 1.15, R * 1.15, SPEAKER.glow * (0.55 + 0.45 * k) * vis * 0.5);
    const lift = 1 + SPEAKER.pulse * (k - 0.5) * 0.7;
    const last = Math.max(1, SPEAKER.rings - 1);
    for (let ring = 0; ring < SPEAKER.rings; ring++) {
      const rr = step * (ring + 0.72);
      const n = Math.max(6, Math.round(SPEAKER.dotsOuter * rr / R));
      const dr = Math.max(0.6, step * SPEAKER.dotScale * (1 - 0.3 * ring / last));
      const col = SPEAKER.colors[ring % SPEAKER.colors.length];
      const a = clamp(SPEAKER.alpha * vis * lift * (1 - 0.4 * ring / last), 0, 1);
      if (a <= 0.01) continue;
      const rot = seed * 0.7 + ring * 0.35;
      // Базовые точки кольца.
      ctx.globalAlpha = a; ctx.fillStyle = col;
      ctx.beginPath();
      for (let d = 0; d < n; d++) {
        const ang = rot + d * Math.PI * 2 / n;
        const x = cx + Math.cos(ang) * rr, y = cy + Math.sin(ang) * rr;
        ctx.moveTo(x + dr, y); ctx.arc(x, y, dr, 0, Math.PI * 2);
      }
      ctx.fill();
      // Более яркие «искры» (детерминированный отбор, чтобы мерцание не «кипело»).
      ctx.globalAlpha = clamp(a * 1.6, 0, 1); ctx.fillStyle = tint(col, 0.55);
      ctx.beginPath();
      for (let d = 0; d < n; d++) {
        if (sparkle(seed, ring, d) >= 0.16) continue;
        const ang = rot + d * Math.PI * 2 / n;
        const x = cx + Math.cos(ang) * rr, y = cy + Math.sin(ang) * rr;
        ctx.moveTo(x + dr * 1.25, y); ctx.arc(x, y, dr * 1.25, 0, Math.PI * 2);
      }
      ctx.fill();
    }
    // Центральная крышка (пылезащитный колпачок).
    ctx.globalAlpha = clamp(SPEAKER.alpha * vis * 0.9, 0, 1);
    ctx.fillStyle = bright;
    ctx.beginPath();
    const cr = step * 0.5;
    ctx.moveTo(cx + cr, cy); ctx.arc(cx, cy, cr, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }
}