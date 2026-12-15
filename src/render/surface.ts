import type { EngineState } from '../core/state';
import { Raster2D, type Raster, type RasterMode, type RasterPath, type RasterGradient } from './raster';
import { RasterGL } from './rasterGL';

/** Создаёт растр для canvas по режиму; при недоступном WebGL2 — откат на 2D. */
function createRaster(el: HTMLCanvasElement, mode: RasterMode): Raster {
  if (mode === 'webgl') {
    const gl = RasterGL.create(el);
    if (gl) return gl;
  }
  return new Raster2D(el.getContext('2d', { alpha: false }) as CanvasRenderingContext2D);
}

export interface Pt { x: number; y: number; s: number }

/**
 * Поверхность рендера: canvas + растровый бэкенд (2D/WebGL2) + размеры и dpr.
 * Из state читает только поля отображения (rscale/autoScale/dynScale/fx) и не пишет в state.
 */
export class Surface {
  private readonly state: EngineState;
  private el: HTMLCanvasElement | null = null;
  private raster: Raster = null as unknown as Raster;
  private _w = 1; private _h = 1; private _dpr = 1;
  private readonly subs: (() => void)[] = [];
  private readonly glows = new Map<string, HTMLCanvasElement>();

  constructor(state: EngineState) { this.state = state; }

  get canvas(): HTMLCanvasElement | null { return this.el; }
  get ctx(): Raster { return this.raster; }
  get W(): number { return this._w; }
  get H(): number { return this._h; }
  get dpr(): number { return this._dpr; }

  /** Привязывает canvas и создаёт растр; смена режима — перемонтированием элемента. */
  attach(el: HTMLCanvasElement, mode: RasterMode = 'canvas2d') {
    this.el = el;
    this.raster = createRaster(el, mode);
    this.resize();
  }

  resize() {
    const canvas = this.el;
    if (!canvas)
      return;
    const state = this.state;
    const r = canvas.getBoundingClientRect();
    const nd = (window.devicePixelRatio || 1) * state.rscale * (state.autoScale ? state.dynScale : 1);
    this._w = Math.max(1, Math.round(r.width)); this._h = Math.max(1, Math.round(r.height));
    if (nd !== this._dpr) {
      this._dpr = nd;
      this.subs.forEach((f) => f());
    }
    const cw = Math.round(this._w * this._dpr), ch = Math.round(this._h * this._dpr);
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
    }
    this.raster.resize(cw, ch);
  }

  onDprChange(f: () => void) { this.subs.push(f); }

  private glowSprite(color: string) {
    let c = this.glows.get(color); if (c) return c;
    c = document.createElement('canvas'); c.width = c.height = 64;
    const g = c.getContext('2d')!, rg = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    rg.addColorStop(0, color); rg.addColorStop(0.35, color + '88'); rg.addColorStop(1, color + '00');
    g.fillStyle = rg; g.fillRect(0, 0, 64, 64); this.glows.set(color, c); return c;
  }

  glow(color: string, x: number, y: number, rw: number, rh: number, a: number, plain?: boolean) {
    if (!this.state.fx || a <= 0.004 || rw < 1 || rh < 1) return;
    const ctx = this.raster;
    ctx.globalCompositeOperation = plain ? 'source-over' : 'lighter';
    ctx.globalAlpha = Math.min(1, a);
    ctx.drawImage(this.glowSprite(color), 0, 0, 64, 64, x - rw, y - rh, rw * 2, rh * 2);
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  }

  quad(a: Pt | null, b: Pt | null, c: Pt | null, d: Pt | null, fill: string | RasterGradient) {
    if (!a || !b || !c || !d) return;
    const ctx = this.raster;
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.lineTo(c.x, c.y); ctx.lineTo(d.x, d.y);
    ctx.closePath(); ctx.fillStyle = fill; ctx.fill();
  }

  seg(a: Pt | null, b: Pt | null) {
    const ctx = this.raster;
    if (a && b) { ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); }
  }

  rr(x: number, y: number, w: number, h: number, r: number, c?: RasterPath) {
    const g: RasterPath = c || this.raster; r = Math.min(r, w / 2, h / 2);
    g.beginPath(); g.moveTo(x + r, y);
    g.lineTo(x + w - r, y); g.quadraticCurveTo(x + w, y, x + w, y + r);
    g.lineTo(x + w, y + h - r); g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    g.lineTo(x + r, y + h); g.quadraticCurveTo(x, y + h, x, y + h - r);
    g.lineTo(x, y + r); g.quadraticCurveTo(x, y, x + r, y); g.closePath();
  }
}

/* Экземпляр поверхности для основного канваса создаётся в композиционном корне
 * (core/app.ts); при нескольких канвасах создавать отдельные экземпляры Surface. */