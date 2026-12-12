/**
 * Raster — минимальное подмножество CanvasRenderingContext2D, которым пользуются
 * проходы рендера хайвэя (highway.ts / parts.ts / sprites.ts).
 *
 * Идея: логика рисования пишется один раз против этого интерфейса и работает с
 * двумя бэкендами:
 *  - Raster2D — passthrough поверх настоящего 2D-контекста (классический рендер);
 *  - RasterGL — WebGL2-бэкенд (тесселяция путей в треугольники, батчи).
 *
 * Всё, что используется только при генерации спрайтов (clip, shadowBlur,
 * strokeText, createRadialGradient), остаётся на служебном offscreen 2D-canvas
 * и в Raster не входит.
 */

/** Градиент, создаваемый растром (аналог CanvasGradient). */
export interface RasterGradient {
  addColorStop(offset: number, color: string): void;
}

/** Режим растра: классический 2D или WebGL2. */
export type RasterMode = 'canvas2d' | 'webgl';

/**
 * Минимальный «построитель пути»: его структурно удовлетворяют и Raster, и
 * настоящий CanvasRenderingContext2D (offscreen-контекст генерации спрайтов).
 * Нужен для helper'ов вроде rr(), которые работают и с основным растром, и со
 * служебным 2D-контекстом.
 */
export interface RasterPath {
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void;
  closePath(): void;
}

export interface Raster {
  // --- состояние ---
  globalAlpha: number;
  globalCompositeOperation: string;
  fillStyle: string | RasterGradient;
  strokeStyle: string | RasterGradient;
  lineWidth: number;
  lineCap: string;
  lineJoin: string;
  font: string;
  textAlign: string;
  textBaseline: string;
  /** CSS-фильтр (используется только для инлеев в активной зоне). */
  filter: string;

  // --- трансформации ---
  save(): void;
  restore(): void;
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void;
  transform(a: number, b: number, c: number, d: number, e: number, f: number): void;
  translate(x: number, y: number): void;
  rotate(angle: number): void;
  scale(x: number, y: number): void;

  // --- путь ---
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  closePath(): void;
  quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void;
  arc(x: number, y: number, radius: number, start: number, end: number, counterclockwise?: boolean): void;
  ellipse(x: number, y: number, rx: number, ry: number, rotation: number, start: number, end: number, counterclockwise?: boolean): void;

  // --- закраска ---
  fill(): void;
  stroke(): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  strokeRect(x: number, y: number, w: number, h: number): void;
  fillText(text: string, x: number, y: number): void;
  measureText(text: string): { width: number };

  // --- градиенты ---
  createLinearGradient(x0: number, y0: number, x1: number, y1: number): RasterGradient;

  // --- изображения ---
  drawImage(image: CanvasImageSource, dx: number, dy: number, dw: number, dh: number): void;
  drawImage(image: CanvasImageSource, sx: number, sy: number, sw: number, sh: number, dx: number, dy: number, dw: number, dh: number): void;

  /** Синхронизация размера буфера/viewport (device pixels). Для 2D — no-op. */
  resize(pixelW: number, pixelH: number): void;
}

/**
 * Тонкая обёртка над CanvasRenderingContext2D. Все вызовы делегируются 1:1,
 * поэтому классический рендер остаётся идентичным прежнему.
 */
export class Raster2D implements Raster {
  private readonly c: CanvasRenderingContext2D;

  constructor(c: CanvasRenderingContext2D) { this.c = c; }

  get globalAlpha(): number { return this.c.globalAlpha; }
  set globalAlpha(v: number) { this.c.globalAlpha = v; }

  get globalCompositeOperation(): string { return this.c.globalCompositeOperation; }
  set globalCompositeOperation(v: string) { this.c.globalCompositeOperation = v as GlobalCompositeOperation; }

  get fillStyle(): string | RasterGradient { return this.c.fillStyle as string | RasterGradient; }
  set fillStyle(v: string | RasterGradient) { this.c.fillStyle = v as string | CanvasGradient; }

  get strokeStyle(): string | RasterGradient { return this.c.strokeStyle as string | RasterGradient; }
  set strokeStyle(v: string | RasterGradient) { this.c.strokeStyle = v as string | CanvasGradient; }

  get lineWidth(): number { return this.c.lineWidth; }
  set lineWidth(v: number) { this.c.lineWidth = v; }

  get lineCap(): string { return this.c.lineCap; }
  set lineCap(v: string) { this.c.lineCap = v as CanvasLineCap; }

  get lineJoin(): string { return this.c.lineJoin; }
  set lineJoin(v: string) { this.c.lineJoin = v as CanvasLineJoin; }

  get font(): string { return this.c.font; }
  set font(v: string) { this.c.font = v; }

  get textAlign(): string { return this.c.textAlign; }
  set textAlign(v: string) { this.c.textAlign = v as CanvasTextAlign; }

  get textBaseline(): string { return this.c.textBaseline; }
  set textBaseline(v: string) { this.c.textBaseline = v as CanvasTextBaseline; }

  get filter(): string { return this.c.filter; }
  set filter(v: string) { this.c.filter = v; }

  save(): void { this.c.save(); }
  restore(): void { this.c.restore(); }
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void { this.c.setTransform(a, b, c, d, e, f); }
  transform(a: number, b: number, c: number, d: number, e: number, f: number): void { this.c.transform(a, b, c, d, e, f); }
  translate(x: number, y: number): void { this.c.translate(x, y); }
  rotate(angle: number): void { this.c.rotate(angle); }
  scale(x: number, y: number): void { this.c.scale(x, y); }

  beginPath(): void { this.c.beginPath(); }
  moveTo(x: number, y: number): void { this.c.moveTo(x, y); }
  lineTo(x: number, y: number): void { this.c.lineTo(x, y); }
  closePath(): void { this.c.closePath(); }
  quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void { this.c.quadraticCurveTo(cpx, cpy, x, y); }
  arc(x: number, y: number, radius: number, start: number, end: number, counterclockwise?: boolean): void { this.c.arc(x, y, radius, start, end, counterclockwise); }
  ellipse(x: number, y: number, rx: number, ry: number, rotation: number, start: number, end: number, counterclockwise?: boolean): void { this.c.ellipse(x, y, rx, ry, rotation, start, end, counterclockwise); }

  fill(): void { this.c.fill(); }
  stroke(): void { this.c.stroke(); }
  fillRect(x: number, y: number, w: number, h: number): void { this.c.fillRect(x, y, w, h); }
  strokeRect(x: number, y: number, w: number, h: number): void { this.c.strokeRect(x, y, w, h); }
  fillText(text: string, x: number, y: number): void { this.c.fillText(text, x, y); }
  measureText(text: string): { width: number } { return this.c.measureText(text); }

  createLinearGradient(x0: number, y0: number, x1: number, y1: number): RasterGradient { return this.c.createLinearGradient(x0, y0, x1, y1); }

  drawImage(image: CanvasImageSource, dx: number, dy: number, dw: number, dh: number): void;
  drawImage(image: CanvasImageSource, sx: number, sy: number, sw: number, sh: number, dx: number, dy: number, dw: number, dh: number): void;
  drawImage(image: CanvasImageSource, ...rest: number[]): void {
    (this.c.drawImage as (img: CanvasImageSource, ...a: number[]) => void).call(this.c, image, ...rest);
  }

  resize(): void { /* 2D-контекст сам следит за размером canvas */ }
}