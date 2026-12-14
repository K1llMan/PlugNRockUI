import type { EngineState } from '../core/state';
import type { Axes } from './camera';
import type { RNote } from '../types';
import type { Surface } from './surface';

export interface Sprite { c: HTMLCanvasElement; w: number; h: number; cx: number; cy: number; q: number; tw?: number }

/** Чистые утилиты цвета/геометрии, используемые при генерации спрайтов (инжектируются через конструктор). */
export interface SpriteUtils {
  clamp(v: number, a: number, b: number): number;
  rgba(hex: string, a: number): string;
  shade(hex: string, k: number): string;
  tint(hex: string, k: number): string;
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
      g.fillStyle = isPM || fhm ? utils.shade(col, 0.22) : n.hp ? utils.shade(col, 0.95) : utils.shade(col, 0.8); g.fill();
      if (isPM) {
        g.save(); g.clip();
        g.strokeStyle = col; g.lineWidth = Math.max(1.4, hh * 0.55); g.lineCap = 'butt';
        g.beginPath(); g.moveTo(-hw, -hh); g.lineTo(hw, hh); g.moveTo(hw, -hh); g.lineTo(-hw, hh); g.stroke(); g.restore();
        this.surface.rr(-hw, -hh, hw * 2, hh * 2, hh * 0.32, g);
      }
      g.strokeStyle = n.ac ? utils.tint(col, 0.3 + 0.4 * gk) : utils.tint(col, 0.06 + 0.26 * gk); g.lineWidth = lw; g.stroke();
      if (!isPM && !fhm && !harm && !n.ho && !n.po && hw > 6) {
        this.surface.rr(-hw + lw * 1.25, -hh + lw * 1.15, hw * 2 - lw * 2.5, hh * 2 - lw * 2.3, hh * 0.15, g);
        g.strokeStyle = `rgba(255,255,255,${(0.1 + 0.32 * gk).toFixed(2)})`; g.lineWidth = Math.max(1, lw * 0.42); g.stroke();
      }
    }
    if (!marks) return;
    const u = hh * 0.72;
    if (fhm) {
      g.strokeStyle = '#fff'; g.lineWidth = Math.max(1.3, hh * 0.34); g.beginPath();
      g.moveTo(-u * 1.25, -u); g.lineTo(u * 1.25, u); g.moveTo(u * 1.25, -u); g.lineTo(-u * 1.25, u); g.stroke();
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