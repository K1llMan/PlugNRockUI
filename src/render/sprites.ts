import type { EngineState } from '../core/state';
import type { Axes } from './camera';
import type { RNote } from '../types';
import type { Pt, Surface } from './surface';

export interface Sprite { c: HTMLCanvasElement; w: number; h: number; cx: number; cy: number; q: number; tw?: number }

/** Чистые утилиты цвета/геометрии, используемые при генерации спрайтов (инжектируются через конструктор). */
export interface SpriteUtils {
  clamp(v: number, a: number, b: number): number;
  rgba(hex: string, a: number): string;
  shade(hex: string, k: number): string;
  tint(hex: string, k: number): string;
}

/**
 * Структурный контекст для muteCross(): структурно подходят и основной растр
 * (Raster), и служебный offscreen 2D-контекст генерации спрайтов. Свойства
 * стилей типизированы как unknown, чтобы присаживались оба контекста.
 */
export interface CrossTarget {
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  closePath(): void;
  fill(): void;
  stroke(): void;
  fillStyle: unknown;
  strokeStyle: unknown;
  lineWidth: unknown;
  lineJoin: unknown;
  lineCap: unknown;
}

/**
 * Обрезка многоугольника выпуклой областью (Sutherland–Hodgman).
 * Область задаётся вершинами произвольного обхода: направление нормализуется
 * по часовой стрелке (экранные координаты, y вниз) по знаку площади, поэтому
 * обрезка устойчива к любой ориентации проекции — у наклонной планки обход
 * рамки получается обратным, и без нормализации крест вырезался бы полностью.
 * Внутри — левее каждой стороны. Пустой результат — [] (ничего не рисуем).
 * Число вершин области произвольное: четырёхугольная рамка аккорда/планки или
 * полигон-приближение скруглённого прямоугольника «головки» ноты.
 */
function clipPoly(poly: Pt[], rect: Pt[]): Pt[] {
  // Знак площади (формула шнуровки): < 0 — обход против часовой, разворачиваем
  // копию, чтобы нормали внутрь работали корректно. Исходный массив не меняем.
  let area = 0;
  for (let i = 0; i < rect.length; i++) {
    const p = rect[i], q = rect[(i + 1) % rect.length];
    area += p.x * q.y - q.x * p.y;
  }
  if (area < 0) rect = rect.slice().reverse();
  let out = poly;
  const n = rect.length;
  for (let e = 0; e < n; e++) {
    const A = rect[e], B = rect[(e + 1) % n];
    // Нормаль внутрь для рамки, заданной по часовой стрелке в экранных координатах (y вниз):
    // левый перп направления ребра (A→B).
    const nx = A.y - B.y, ny = B.x - A.x;
    const inside = (p: Pt) => nx * (p.x - A.x) + ny * (p.y - A.y) >= 0;
    const inter = (p: Pt, q: Pt): Pt => {
      const d1 = nx * (p.x - A.x) + ny * (p.y - A.y);
      const d2 = nx * (q.x - A.x) + ny * (q.y - A.y);
      const t = d1 / (d1 - d2);
      return { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t, s: p.s + (q.s - p.s) * t };
    };
    const res: Pt[] = [];
    for (let i = 0; i < out.length; i++) {
      const p = out[i], q = out[(i + 1) % out.length];
      const pi = inside(p), qi = inside(q);
      if (pi) res.push(p);
      if (pi !== qi) res.push(inter(p, q));
    }
    out = res;
    if (!out.length) return [];
  }
  return out;
}

/**
 * Контур креста-«X» как единый 12-вершинный полигон — объединение двух диагональных
 * полос (bl→tr и br→tl) перпендикулярной полушириной w. Вершины: 8 концов полос
 * (по 2 на угол рамки) + 4 точки пересечения их сторон (внутренние вырезы). Обход —
 * сортировкой по углу вокруг центра: X звездообразен относительно центра, поэтому
 * угловая сортировка даёт корректный простой контур. Заливка одним подпутём → без
 * наложения полупрозрачных штрихов → пересечение не темнеет (важно для WebGL).
 */
function crossPoly(bl: Pt, tr: Pt, br: Pt, tl: Pt, w: number): Pt[] {
  const P = (x: number, y: number): Pt => ({ x, y, s: 0 });
  // Единичное направление и нормаль каждой диагонали.
  const diag = (a: Pt, b: Pt) => {
    let dx = b.x - a.x, dy = b.y - a.y;
    const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
    return { dx, dy, nx: -dy, ny: dx };
  };
  const D1 = diag(bl, tr), D2 = diag(br, tl);
  // Центр = реальное пересечение диагоналей: оно лежит внутри обеих полос, поэтому X
  // звездообразен относительно него и угловой обход вершин корректен. Середина bl-tr
  // у трапеции с этим пересечением не совпадает.
  const den = D1.dx * D2.dy - D1.dy * D2.dx;
  let cx = (bl.x + tr.x) / 2, cy = (bl.y + tr.y) / 2;
  if (Math.abs(den) > 1e-9) {
    const t = ((br.x - bl.x) * D2.dy - (br.y - bl.y) * D2.dx) / den;
    cx = bl.x + t * D1.dx; cy = bl.y + t * D1.dy;
  }
  // Концы полос с запасом m вдоль диагонали, чтобы обрезка резала бока, а не торцы.
  const m = w * 3 + 20;
  const e = (p: Pt, d: { dx: number; dy: number }, sgn: number): Pt => P(p.x + sgn * m * d.dx, p.y + sgn * m * d.dy);
  const b1 = [e(bl, D1, -1), e(tr, D1, 1)], b2 = [e(br, D2, -1), e(tl, D2, 1)];
  const n = (p: Pt, d: { nx: number; ny: number }, sgn: number): Pt => P(p.x + sgn * w * d.nx, p.y + sgn * w * d.ny);
  // Стороны каждой полосы (по 2) и концы (±w вдоль нормали).
  const side = (ends: Pt[], d: { nx: number; ny: number }, sgn: number) => [n(ends[0], d, sgn), n(ends[1], d, sgn)];
  const sides1 = [side(b1, D1, 1), side(b1, D1, -1)];
  const sides2 = [side(b2, D2, 1), side(b2, D2, -1)];
  const pts: Pt[] = [];
  for (const s of sides1) pts.push(s[0], s[1]);
  for (const s of sides2) pts.push(s[0], s[1]);
  // Пересечения сторон разных полос — внутренние вырезы.
  const isect = (p0: Pt, p1: Pt, q0: Pt, q1: Pt): Pt | null => {
    const rx = p1.x - p0.x, ry = p1.y - p0.y, sx = q1.x - q0.x, sy = q1.y - q0.y;
    const den = rx * sy - ry * sx;
    if (Math.abs(den) < 1e-9) return null;
    const t = ((q0.x - p0.x) * sy - (q0.y - p0.y) * sx) / den;
    return P(p0.x + t * rx, p0.y + t * ry);
  };
  for (const [a0, a1] of sides1) for (const [c0, c1] of sides2) {
    const p = isect(a0, a1, c0, c1);
    if (p) pts.push(p);
  }
  pts.sort((p, q) => Math.atan2(p.y - cy, p.x - cx) - Math.atan2(q.y - cy, q.x - cx));
  return pts;
}

/**
 * Полигон скруглённого прямоугольника по часовой стрелке (экранные координаты, y вниз) —
 * область обрезки крестика на «головке» ноты. Углы приближаются по `seg` отрезков;
 * порядок вершин даёт внутрь направленные нормали для clipPoly().
 */
function roundedRectPoly(x: number, y: number, w: number, h: number, r: number, seg: number): Pt[] {
  r = Math.min(r, w / 2, h / 2);
  const pts: Pt[] = [];
  const arc = (cx: number, cy: number, a0: number, a1: number) => {
    for (let i = 0; i <= seg; i++) {
      const a = a0 + (a1 - a0) * (i / seg);
      pts.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a), s: 0 });
    }
  };
  arc(x + r, y + r, Math.PI, Math.PI * 1.5);         // левый верхний угол: левый край → верхний
  arc(x + w - r, y + r, Math.PI * 1.5, Math.PI * 2); // правый верхний: верхний → правый
  arc(x + w - r, y + h - r, 0, Math.PI * 0.5);       // правый нижний: правый → нижний
  arc(x + r, y + h - r, Math.PI * 0.5, Math.PI);     // левый нижний: нижний → левый
  return pts;
}

/** Кванты размера «головки» ноты (px); выбирается первый, покрывающий hw. */
const SIZES = [3, 4, 5.5, 7.5, 10, 13, 17, 22, 28, 36, 46, 60, 80, 110];

/**
 * Кэш и отрисовка спрайтов: текстовые подписи, «головки» нот, скос грифа.
 * Все зависимости (растровая поверхность, шрифт, утилиты цвета) передаются
 * через конструктор; кэши очищаются при смене dpr (подписка ставится в конструкторе).
 */
export class Sprites {
  private readonly surface: Surface;
  private readonly font: string;
  private readonly utils: SpriteUtils;
  private readonly text = new Map<string, Sprite>();
  private readonly head = new Map<string, Sprite>();
  /** Состояние «скоса» грифа: выставляется каждый кадр через setSkew(). */
  private readonly skew = { x: 0, y: 1, on: false };

  constructor(surface: Surface, font: string, utils: SpriteUtils) {
    this.surface = surface;
    this.font = font;
    this.utils = utils;
    surface.onDprChange(() => { this.text.clear(); this.head.clear(); });
  }

  private sprCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.ceil(w * this.surface.dpr)); c.height = Math.max(1, Math.ceil(h * this.surface.dpr));
    const g = c.getContext('2d')!; g.scale(this.surface.dpr, this.surface.dpr); return [c, g];
  }

  textSprite(state: EngineState, txt: string, size: number, color: string, glowCol?: string | null): Sprite {
    const q = size <= 14 ? Math.ceil(size) : size <= 30 ? Math.ceil(size / 2) * 2 : Math.ceil(size / 4) * 4;
    const gl = glowCol && state.fx ? glowCol : '';
    const key = `${txt}|${q}|${color}|${gl}|${this.surface.dpr}`;
    let sp = this.text.get(key); if (sp) return sp;
    if (this.text.size > 1200) this.text.clear();
    const font = '700 ' + q + 'px ' + this.font;
    this.surface.ctx.font = font;
    const tw = this.surface.ctx.measureText(txt).width, pad = q * (gl ? 0.75 : 0.25) + 3;
    const w = tw + pad * 2, h = q * 1.35 + pad * 2;
    const [c, g] = this.sprCanvas(w, h);
    g.font = font; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
    if (gl) { g.shadowColor = gl; g.shadowBlur = q * 0.45 * this.surface.dpr; }
    g.lineWidth = Math.max(2, q * 0.16); g.strokeStyle = 'rgba(0,0,0,0.78)'; g.strokeText(txt, w / 2, h / 2);
    g.shadowBlur = 0; g.fillStyle = color; g.fillText(txt, w / 2, h / 2);
    sp = { c, w, h, cx: w / 2, cy: h / 2, q, tw }; this.text.set(key, sp); return sp;
  }

  stamp(sp: Sprite, x: number, y: number, k: number, a: number, ax?: Axes | null, ox = 0, oy = 0) {
    const w = sp.w * k, h = sp.h * k;
    this.surface.ctx.globalAlpha = a;
    if (ax) {
      this.surface.ctx.setTransform(this.surface.dpr * ax.ex[0], this.surface.dpr * ax.ex[1], this.surface.dpr * ax.ey[0], this.surface.dpr * ax.ey[1], this.surface.dpr * x, this.surface.dpr * y);
      this.surface.ctx.drawImage(sp.c, ox - sp.cx * k, oy - sp.cy * k, w, h);
      this.surface.ctx.setTransform(this.surface.dpr, 0, 0, this.surface.dpr, 0, 0);
    } else this.surface.ctx.drawImage(sp.c, x + ox - sp.cx * k, y + oy - sp.cy * k, w, h);
    this.surface.ctx.globalAlpha = 1;
  }

  label(state: EngineState, txt: string, x: number, y: number, size: number, color: string, a: number, glowCol?: string | null, ax?: Axes | null) {
    if (a <= 0.004 || size < 1) return;
    const sp = this.textSprite(state, txt, size, color, glowCol);
    this.stamp(sp, x, y, size / sp.q, a, ax);
  }

  setSkew(pu: { x: number; y: number } | null, pd: { x: number; y: number } | null) {
    this.skew.on = false; if (!pu || !pd) return 0;
    const dx = pd.x - pu.x, dy = pd.y - pu.y, L = Math.hypot(dx, dy);
    if (L < 0.5) return 0;
    this.skew.x = dx / L; this.skew.y = dy / L; this.skew.on = true; return L;
  }

  headFrame(x: number, y: number, ang: number) {
    const c = Math.cos(ang), s = Math.sin(ang);
    if (this.skew.on) this.surface.ctx.transform(c, s, this.skew.x, this.skew.y, x, y); else this.surface.ctx.transform(c, s, -s, c, x, y);
  }

  /**
   * Крестик palm mute / mute на ноте: по центру начала координат контекста,
   * полуоси hw/hh. Штриховой вариант — для отметки, не ограниченной рамкой
   * (fret-hand mute на «головке»); обрезанный рамкой крест рисует muteCrossClipped().
   * Стиль: полупрозрачная тёмная середина + цветная обводка (цвет ноты или рамки) — читаемо на любом фоне.
   */
  muteCross(g: CrossTarget, hw: number, hh: number, col: string, lw: number) {
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(-hw, -hh); g.lineTo(hw, hh);
    g.moveTo(hw, -hh); g.lineTo(-hw, hh);
    g.strokeStyle = col; g.lineWidth = lw * 1.8 + 1.2; g.stroke();
    g.strokeStyle = 'rgba(0,0,0,0.5)'; g.lineWidth = lw; g.stroke();
  }

  /**
   * Единый обрезанный крестик глушения: X-полигон (crossPoly) обрезается рамкой
   * (clipPoly), заливается серой серединой и обводится полностью после обрезки —
   * обводка проводится по всему контуру обрезанного полигона, включая срезы у рамки.
   * Используется для рамки повторяющегося аккорда (parts.drawChordBox), планки
   * открытой струны (highway) и «головки» прижатой ноты (headShape).
   * corners — вершины рамки [bl, tr, br, tl] для диагоналей креста;
   * frame — выпуклый полигон рамки (произвольный обход, нормализуется в clipPoly);
   * dw — полуширина серой середины; bw — толщина цветной обводки;
   * col — цвет обводки; center — заливка серой середины.
   * Контур строится один раз и заливается/штрихуется тем же путём: без наложения
   * полупрозрачных штрихов (важно для WebGL-бэкенда).
   */
  muteCrossClipped(g: CrossTarget, corners: Pt[], frame: Pt[], dw: number, bw: number, col: string, center: string) {
    const w = dw + bw / 2; // полная полуширина креста: середина dw + половина обводки с каждой стороны
    const poly = clipPoly(crossPoly(corners[0], corners[1], corners[2], corners[3], w), frame);
    if (poly.length < 3) return;
    g.beginPath();
    g.moveTo(poly[0].x, poly[0].y);
    for (let i = 1; i < poly.length; i++) g.lineTo(poly[i].x, poly[i].y);
    g.closePath();
    g.fillStyle = center; g.fill(); // серая середина
    g.lineJoin = 'round';
    g.strokeStyle = col; g.lineWidth = bw; g.stroke(); // обводка по всему контуру (включая срезы у рамки)
  }

  /**
   * Palm-mute крестик «как у головки ноты»: X-полигон по диагоналям скруглённого
   * прямоугольника hw×hh, обрезается полигоном этого прямоугольника (геометрический
   * clipPoly — работает на любом растровом бэкенде, включая WebGL, где контекстный
   * clip() недоступен), заливается тёмной серединой и обводится по всему контуру
   * после обрезки. Рисуется в текущей системе координат (с центром в 0,0) — вызывающий
   * сам позиционирует и поворачивает её. Используется и для «головки» прижатой ноты
   * (headShape, с дополнительным контекстным g.clip()), и для планки открытой струны
   * (highway.drawNote), чтобы крестик был одинаков по виду и размеру.
   * col — цвет обводки; center — заливка середины.
   */
  palmMuteCross(g: CrossTarget, hw: number, hh: number, col: string, center: string) {
    const lwX = Math.max(1.4, hh * 0.55);
    this.muteCrossClipped(g,
      [{ x: -hw, y: hh, s: 0 }, { x: hw, y: -hh, s: 0 }, { x: hw, y: hh, s: 0 }, { x: -hw, y: -hh, s: 0 }],
      roundedRectPoly(-hw, -hh, hw * 2, hh * 2, hh * 0.32, 6),
      lwX / 2, lwX * 0.4 + 0.6, col, center);
  }

  drawHead(state: EngineState, x: number, y: number, ang: number, hw: number, hh: number, col: string, n: RNote, a: number, gk: number) {
    if (a <= 0.004) return;
    const c0 = Math.cos(ang), s0 = Math.sin(ang), ex = this.skew.on ? this.skew.x : -s0, ey = this.skew.on ? this.skew.y : c0;
    const tech = n.pm || n.mt || n.hm || n.hp || n.ho || n.po || n.tp || n.ac || n.bn > 0;
    if (hw < 2.4 && !tech) {
      this.surface.ctx.globalAlpha = a; this.surface.ctx.fillStyle = col;
      this.surface.ctx.setTransform(this.surface.dpr * c0, this.surface.dpr * s0, this.surface.dpr * ex, this.surface.dpr * ey, this.surface.dpr * x, this.surface.dpr * y);
      this.surface.ctx.fillRect(-hw, -Math.max(0.8, hh), hw * 2, Math.max(1.6, hh * 2));
      this.surface.ctx.setTransform(this.surface.dpr, 0, 0, this.surface.dpr, 0, 0); this.surface.ctx.globalAlpha = 1; return;
    }
    const marks = state.showLabels;
    let q = SIZES[SIZES.length - 1];
    for (const v of SIZES) if (v >= hw) { q = v; break; }
    const bend = n.bn > 0 ? (n.bn < 1.5 ? 1 : n.bn < 2.5 ? 2 : 3) : 0;
    const gl = Math.round(this.utils.clamp(gk, 0, 1) * 4);
    const key = [col, q, +n.tp, +n.ac, +n.pm, +n.mt, +n.hm, +n.hp, +n.ho, +n.po, bend, +marks, gl, this.surface.dpr].join('|');
    let sp = this.head.get(key);
    if (!sp) {
      if (this.head.size > 900) this.head.clear();
      const qh = q * hh / hw, mx = q * 0.55 + 3, top = qh * (1.6 + bend * 0.8) + 4, bot = qh * 0.9 + 4;
      const w = (q + mx) * 2, h = qh * 2 + top + bot;
      const [c, g] = this.sprCanvas(w, h);
      g.translate(q + mx, qh + top); this.headShape(g, q, qh, col, n, marks, gl / 4);
      sp = { c, w, h, cx: q + mx, cy: qh + top, q }; this.head.set(key, sp);
    }
    const k = hw / sp.q;
    this.surface.ctx.globalAlpha = a;
    this.surface.ctx.setTransform(this.surface.dpr * c0, this.surface.dpr * s0, this.surface.dpr * ex, this.surface.dpr * ey, this.surface.dpr * x, this.surface.dpr * y);
    this.surface.ctx.drawImage(sp.c, -sp.cx * k, -sp.cy * k, sp.w * k, sp.h * k);
    this.surface.ctx.setTransform(this.surface.dpr, 0, 0, this.surface.dpr, 0, 0); this.surface.ctx.globalAlpha = 1;
  }

  private headShape(g: CanvasRenderingContext2D, hw: number, hh: number, col: string, n: RNote, marks: boolean, gk: number) {
    const utils = this.utils;
    g.lineJoin = 'round'; g.lineCap = 'round';
    const lw = Math.max(1.2, hh * 0.3), fhm = n.mt, isPM = n.pm && !fhm, harm = n.hm || n.hp;
    if (n.tp) {
      const t = hh * 1.35;
      g.beginPath(); g.moveTo(-hw, -t); g.lineTo(-hw * 0.42, -t); g.lineTo(0, t * 0.05);
      g.lineTo(hw * 0.42, -t); g.lineTo(hw, -t); g.lineTo(0, t); g.closePath();
      g.fillStyle = utils.shade(col, 0.78); g.fill(); g.strokeStyle = utils.tint(col, 0.5); g.lineWidth = lw * 0.8; g.stroke();
    } else {
      if (n.ac) {
        this.surface.rr(-hw - lw * 1.5, -hh - lw * 1.5, hw * 2 + lw * 3, hh * 2 + lw * 3, hh * 0.6, g);
        g.strokeStyle = utils.rgba(col, 0.25 + 0.3 * gk); g.lineWidth = lw * 1.5; g.stroke();
      }
      this.surface.rr(-hw, -hh, hw * 2, hh * 2, hh * 0.32, g);
      g.fillStyle = fhm ? utils.shade(col, 0.22) : n.hp ? utils.shade(col, 0.95) : utils.shade(col, 0.8); g.fill();
      if (isPM) {
        // Единый крестик «как у головки» (sprites.palmMuteCross): обрезка по «головке»
        // (полигон скруглённого прямоугольника), обводка по всему контуру после обрезки.
        // g.clip() удерживает обводку в границах головки; restore() возвращает состояние
        // для штриха рамки ниже.
        g.save();
        this.surface.rr(-hw, -hh, hw * 2, hh * 2, hh * 0.32, g);
        g.clip();
        this.palmMuteCross(g, hw, hh, col, 'rgba(0,0,0,0.3)');
        g.restore();
        this.surface.rr(-hw, -hh, hw * 2, hh * 2, hh * 0.32, g); // восстановить путь головки для штриха рамки
      }
      g.strokeStyle = n.ac ? utils.tint(col, 0.3 + 0.4 * gk) : utils.tint(col, 0.06 + 0.26 * gk); g.lineWidth = lw; g.stroke();
      if (!fhm && !harm && !n.ho && !n.po && hw > 6) {
        this.surface.rr(-hw + lw * 1.25, -hh + lw * 1.15, hw * 2 - lw * 2.5, hh * 2 - lw * 2.3, hh * 0.15, g);
        g.strokeStyle = `rgba(255,255,255,${(0.1 + 0.32 * gk).toFixed(2)})`; g.lineWidth = Math.max(1, lw * 0.42); g.stroke();
      }
    }
    if (!marks) return;
    const u = hh * 0.72;
    if (fhm) {
      this.muteCross(g, u * 1.25, u, '#fff', Math.max(1.3, hh * 0.34));
    } else if (harm) {
      const c2 = n.hp ? 'rgba(40,22,0,0.85)' : '#fff';
      g.strokeStyle = c2; g.fillStyle = c2; g.lineWidth = Math.max(1.1, hh * 0.26);
      g.beginPath(); g.ellipse(0, 0, u * 1.15, u * 0.86, 0, 0, Math.PI * 2); g.stroke();
      g.beginPath(); g.arc(0, 0, Math.max(0.8, u * 0.3), 0, Math.PI * 2); g.fill();
    } else if ((n.ho || n.po) && !n.tp) {
      const dir = n.po ? -1 : 1;
      g.fillStyle = '#fff'; g.beginPath();
      g.moveTo(-u * 1.05, -u * 0.85 * dir); g.lineTo(u * 1.05, -u * 0.85 * dir); g.lineTo(0, u * 0.95 * dir); g.closePath(); g.fill();
    }
    if (n.bn > 0) {
      const cnt = n.bn < 1.5 ? 1 : n.bn < 2.5 ? 2 : 3;
      g.strokeStyle = utils.tint(col, 0.35); g.lineWidth = Math.max(1.2, hh * 0.3); g.beginPath();
      for (let i = 0; i < cnt; i++) {
        const yy = -hh - lw - hh * 0.55 - i * hh * 0.75;
        g.moveTo(-hw * 0.5, yy + hh * 0.45); g.lineTo(0, yy - hh * 0.15); g.lineTo(hw * 0.5, yy + hh * 0.45);
      }
      g.stroke();
    }
  }
}