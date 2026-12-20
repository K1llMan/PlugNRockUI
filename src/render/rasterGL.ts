/**
 * RasterGL — WebGL2-бэкенд растра.
 *
 * Реализует интерфейс Raster (подмножество Canvas2D) поверх WebGL2 в режиме
 * immediate-mode: каждый fill()/stroke()/drawImage() тесселятируется в
 * треугольники и рисуется немедленно, в строгом порядке вызовов (painter's
 * algorithm). Это гарантирует идентичный с 2D порядок наложения.
 *
 * Координаты: пользовательское пространство (CSS px) преобразуется текущей
 * матрицей в device px; вершинный шейдер переводит device px в NDC.
 * Цвета выдаются премультиплицированными: source-over → blend(ONE, ONE_MINUS_SRC_ALPHA),
 * lighter → blend(ONE, ONE), что совпадает с семантикой Canvas2D.
 */
import type { Raster, RasterGradient } from './raster';

// --- парсинг цветов ---------------------------------------------------------

/** Разбирает '#rgb'/'#rrggbb'/'rgb()'/'rgba()' в [r,g,b,a] (0..1). */
function parseColor(s: string): [number, number, number, number] {
  if (s.charCodeAt(0) === 35) { // '#'
    const h = s.slice(1);
    if (h.length === 3 || h.length === 4)
      return [parseInt(h[0] + h[0], 16) / 255, parseInt(h[1] + h[1], 16) / 255, parseInt(h[2] + h[2], 16) / 255, 1];
    if (h.length === 6 || h.length === 8) {
      const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
      return [parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255, a];
    }
    return [1, 1, 1, 1];
  }
  const m = s.match(/[\d.]+/g);
  if (m && m.length >= 3)
    return [+m[0] / 255, +m[1] / 255, +m[2] / 255, m.length >= 4 ? +m[3] : 1];
  return [1, 1, 1, 1];
}

// --- GLSL -------------------------------------------------------------------

const VERT = `#version 300 es
precision highp float;
layout(location=0) in vec2 a_dev;   // device px (y от верха)
layout(location=1) in vec4 a_color; // премультиплицированный RGBA
layout(location=2) in vec2 a_uv;
uniform vec2 u_pixel;               // размер буфера в device px
out vec4 v_color;
out vec2 v_uv;
out vec2 v_dev;
void main() {
  v_color = a_color;
  v_uv = a_uv;
  v_dev = a_dev;
  vec2 ndc = vec2(a_dev.x / u_pixel.x * 2.0 - 1.0, 1.0 - a_dev.y / u_pixel.y * 2.0);
  gl_Position = vec4(ndc, 0.0, 1.0);
}`;

const FRAG = `#version 300 es
precision highp float;
in vec4 v_color;
in vec2 v_uv;
in vec2 v_dev;
out vec4 outColor;
uniform sampler2D u_tex;
uniform float u_hasTex;
uniform float u_useGrad;
uniform vec2 u_gA;                  // конец градиента A (device px)
uniform vec2 u_gB;                  // конец градиента B (device px)
uniform int u_stopCount;
uniform float u_stopOffset[8];
uniform vec4 u_stopColor[8];

vec4 gradColor() {
  vec2 d = u_gB - u_gA;
  float len2 = dot(d, d);
  float t = len2 > 0.0 ? clamp(dot(v_dev - u_gA, d) / len2, 0.0, 1.0) : 0.0;
  vec4 c = u_stopColor[0];
  for (int i = 1; i < u_stopCount; i++) {
    float o0 = u_stopOffset[i - 1], o1 = u_stopOffset[i];
    if (t >= o0 && t <= o1) {
      float f = o1 > o0 ? (t - o0) / (o1 - o0) : 0.0;
      c = mix(u_stopColor[i - 1], u_stopColor[i], f);
      break;
    }
    if (t > o1) c = u_stopColor[i];
  }
  return c;
}

void main() {
  vec4 color;
  if (u_hasTex > 0.5) {
    vec4 tex = texture(u_tex, v_uv);
    float a = tex.a * v_color.a;
    color = vec4(tex.rgb * a, a);
  } else if (u_useGrad > 0.5) {
    vec4 g = gradColor();
    color = vec4(g.rgb * g.a, g.a);
  } else {
    color = v_color;
  }
  outColor = color;
}`;

const MAX_STOPS = 8;
const VERT_STRIDE = 8; // x, y, r, g, b, a, u, v

interface GLState {
  m: number[]; ga: number; gco: string; fill: string | RasterGradient; stroke: string | RasterGradient;
  lw: number; cap: string; join: string; font: string; align: string; base: string; filter: string;
}
interface SubPath { pts: number[]; closed: boolean }
interface GradStop { off: number; col: [number, number, number, number] }

/** Линейный градиент в пользовательских координатах. */
class GLGradient implements RasterGradient {
  stops: GradStop[] = [];
  x0: number; y0: number; x1: number; y1: number;
  constructor(x0: number, y0: number, x1: number, y1: number) {
    this.x0 = x0; this.y0 = y0; this.x1 = x1; this.y1 = y1;
  }
  addColorStop(offset: number, color: string): void {
    this.stops.push({ off: Math.max(0, Math.min(1, offset)), col: parseColor(color) });
    this.stops.sort((a, b) => a.off - b.off);
  }
}

/**
 * Триангуляция простого полигона методом ear clipping.
 * pts — плоский массив [x0,y0,x1,y1,…] (device px), n — число вершин.
 * Дописывает в tris индексы вершин треугольников. Возвращает false, если
 * полигон вырожденный или самопересекающийся (ухо не найдено) — вызывающий
 * код переходит на fan от центроида.
 */
export function earClipTriangles(pts: number[], n: number, tris: number[]): boolean {
  if (n < 3) return false;
  if (n === 3) { tris.push(0, 1, 2); return true; }
  // Знаковая площадь; при отрицательной меняем порядок вершин местами
  // (ухо = выпуклая вершина с положительным cross в нормированном обходе).
  let area = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    area += pts[2 * i] * pts[2 * j + 1] - pts[2 * j] * pts[2 * i + 1];
  }
  // Локальная копия с удалением подряд идущих совпадающих точек; orig[k] —
  // исходный индекс pts для k-й вершины копии (индексы в tris должны быть в pts!).
  const P: number[] = [];
  const orig: number[] = [];
  for (let i = 0; i < n; i++) {
    const s = area < 0 ? n - 1 - i : i;
    const x = pts[2 * s], y = pts[2 * s + 1];
    const m = P.length;
    if (m >= 2) {
      const dx = x - P[m - 2], dy = y - P[m - 1];
      if (dx * dx + dy * dy < 1e-4) continue;
    }
    P.push(x, y); orig.push(s);
  }
  if (P.length >= 4) {
    const dx = P[0] - P[P.length - 2], dy = P[1] - P[P.length - 1];
    if (dx * dx + dy * dy < 1e-4) { P.length -= 2; orig.length -= 1; }
  }
  const m = P.length >> 1;
  if (m < 3) return false;
  // Двусвязный список вершин (обход только вперёд, поэтому достаточно nxt).
  const nxt = new Int32Array(m);
  for (let i = 0; i < m; i++) nxt[i] = (i + 1) % m;
  const cross = (a: number, b: number, c: number) =>
    (P[2 * b] - P[2 * a]) * (P[2 * c + 1] - P[2 * a + 1]) -
    (P[2 * b + 1] - P[2 * a + 1]) * (P[2 * c] - P[2 * a]);
  let a = 0, b = 1, c = 2, alive = m, stall = 0;
  while (alive > 3) {
    if (stall >= m) return false; // за m шагов ни одного уха — полигон не простой
    let ear = false;
    if (cross(a, b, c) > 1e-9) {
      ear = true;
      const x0 = Math.min(P[2 * a], P[2 * b], P[2 * c]), x1 = Math.max(P[2 * a], P[2 * b], P[2 * c]);
      const y0 = Math.min(P[2 * a + 1], P[2 * b + 1], P[2 * c + 1]), y1 = Math.max(P[2 * a + 1], P[2 * b + 1], P[2 * c + 1]);
      for (let v = nxt[c]; v !== a; v = nxt[v]) {
        const vx = P[2 * v], vy = P[2 * v + 1];
        if (vx < x0 || vx > x1 || vy < y0 || vy > y1) continue; // bbox-префильтр
        if (cross(a, b, v) >= 0 && cross(b, c, v) >= 0 && cross(c, a, v) >= 0) { ear = false; break; }
      }
    }
    if (ear) {
      tris.push(orig[a], orig[b], orig[c]);
      nxt[a] = c;
      alive--; stall = 0;
      b = c; c = nxt[c];
    } else {
      a = b; b = c; c = nxt[c]; stall++;
    }
  }
  tris.push(orig[a], orig[b], orig[c]);
  return true;
}

export class RasterGL implements Raster {
  private gl: WebGL2RenderingContext;
  private pixelW = 1; private pixelH = 1;

  // матрица user→device: [a,b,c,d,e,f]; x' = a*x + c*y + e; y' = b*x + d*y + f
  private m: number[] = [1, 0, 0, 1, 0, 0];
  private mStack: number[][] = [];

  // состояние
  private _ga = 1; private _gco = 'source-over';
  private _fill: string | RasterGradient = '#000';
  private _stroke: string | RasterGradient = '#000';
  private _lw = 1; private _cap = 'butt'; private _join = 'miter';
  private _font = '10px sans-serif'; private _align = 'start'; private _base = 'alphabetic';
  private _filter = 'none';
  private stateStack: GLState[] = [];

  // путь (в device px)
  private subs: SubPath[] = [];
  private cur: SubPath | null = null;
  private ux = 0; private uy = 0; // текущая точка в user-координатах

  // GL-ресурсы
  private prog!: WebGLProgram;
  private vao!: WebGLVertexArrayObject;
  private vbo!: WebGLBuffer;
  private uPixel!: WebGLUniformLocation;
  private uHasTex!: WebGLUniformLocation;
  private uUseGrad!: WebGLUniformLocation;
  private uGA!: WebGLUniformLocation;
  private uGB!: WebGLUniformLocation;
  private uStopCount!: WebGLUniformLocation;
  private uStopOffset!: WebGLUniformLocation;
  private uStopColor!: WebGLUniformLocation;
  private uTex!: WebGLUniformLocation;

  private vdata = new Float32Array(1 << 16);
  private vcount = 0;

  // кэши текстур
  private texCache = new Map<CanvasImageSource, WebGLTexture>();
  private textCache = new Map<string, { tex: WebGLTexture; u0: number; v0: number; u1: number; v1: number; left: number; right: number; asc: number; desc: number }>();
  private hidden: HTMLCanvasElement;
  private hiddenCtx: CanvasRenderingContext2D;

  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', {
      antialias: true, alpha: false, depth: false, stencil: false,
      premultipliedAlpha: true, preserveDrawingBuffer: false,
    });
    if (!gl) throw new Error('WebGL2 unavailable');
    this.gl = gl;
    this.hidden = document.createElement('canvas');
    this.hiddenCtx = this.hidden.getContext('2d') as CanvasRenderingContext2D;
    this.initGL();
  }

  /** Пытается создать WebGL2-растр; null — если контекст недоступен (фолбэк на 2D). */
  static create(canvas: HTMLCanvasElement): RasterGL | null {
    try { return new RasterGL(canvas); } catch { return null; }
  }

  private initGL(): void {
    const gl = this.gl;
    this.prog = this.compile(VERT, FRAG);
    gl.useProgram(this.prog);

    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);
    this.vbo = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    const stride = VERT_STRIDE * 4;
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, stride, 2 * 4);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, stride, 6 * 4);

    this.uPixel = gl.getUniformLocation(this.prog, 'u_pixel')!;
    this.uHasTex = gl.getUniformLocation(this.prog, 'u_hasTex')!;
    this.uUseGrad = gl.getUniformLocation(this.prog, 'u_useGrad')!;
    this.uGA = gl.getUniformLocation(this.prog, 'u_gA')!;
    this.uGB = gl.getUniformLocation(this.prog, 'u_gB')!;
    this.uStopCount = gl.getUniformLocation(this.prog, 'u_stopCount')!;
    this.uStopOffset = gl.getUniformLocation(this.prog, 'u_stopOffset[0]')!;
    this.uStopColor = gl.getUniformLocation(this.prog, 'u_stopColor[0]')!;
    this.uTex = gl.getUniformLocation(this.prog, 'u_tex')!;
    gl.uniform1i(this.uTex, 0);

    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    this.setBlend('source-over');
    gl.clearColor(0, 0, 0, 1);
  }

  private compile(vsSrc: string, fsSrc: string): WebGLProgram {
    const gl = this.gl;
    const compile = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS))
        throw new Error('Shader compile error: ' + gl.getShaderInfoLog(s));
      return s;
    };
    const p = gl.createProgram()!;
    gl.attachShader(p, compile(gl.VERTEX_SHADER, vsSrc));
    gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fsSrc));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS))
      throw new Error('Program link error: ' + gl.getProgramInfoLog(p));
    return p;
  }

  private setBlend(gco: string): void {
    const gl = this.gl;
    if (gco === 'lighter') gl.blendFunc(gl.ONE, gl.ONE);
    else gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  // --- матрицы --------------------------------------------------------------

  private applyPoint(x: number, y: number): [number, number] {
    const m = this.m;
    return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  }

  /** Масштаб матрицы (для толщин штрихов): sqrt(|det|). */
  private matScale(): number {
    const m = this.m;
    return Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
  }

  save(): void {
    this.mStack.push(this.m.slice());
    this.stateStack.push({
      m: this.m.slice(), ga: this._ga, gco: this._gco, fill: this._fill, stroke: this._stroke,
      lw: this._lw, cap: this._cap, join: this._join, font: this._font, align: this._align,
      base: this._base, filter: this._filter,
    });
  }

  restore(): void {
    const m = this.mStack.pop();
    const s = this.stateStack.pop();
    if (m) this.m = m;
    if (!s) return;
    this._ga = s.ga; this._gco = s.gco; this._fill = s.fill; this._stroke = s.stroke;
    this._lw = s.lw; this._cap = s.cap; this._join = s.join; this._font = s.font;
    this._align = s.align; this._base = s.base; this._filter = s.filter;
    this.setBlend(this._gco);
  }

  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void {
    this.m = [a, b, c, d, e, f];
  }

  transform(a: number, b: number, c: number, d: number, e: number, f: number): void {
    const m = this.m;
    this.m = [
      m[0] * a + m[2] * b, m[1] * a + m[3] * b,
      m[0] * c + m[2] * d, m[1] * c + m[3] * d,
      m[0] * e + m[2] * f + m[4], m[1] * e + m[3] * f + m[5],
    ];
  }

  translate(x: number, y: number): void { this.transform(1, 0, 0, 1, x, y); }
  rotate(angle: number): void { const c = Math.cos(angle), s = Math.sin(angle); this.transform(c, s, -s, c, 0, 0); }
  scale(x: number, y: number): void { this.transform(x, 0, 0, y, 0, 0); }

  // --- состояние (свойства) -------------------------------------------------

  get globalAlpha(): number { return this._ga; }
  set globalAlpha(v: number) { this._ga = v; }
  get globalCompositeOperation(): string { return this._gco; }
  set globalCompositeOperation(v: string) { this._gco = v; this.setBlend(v); }
  get fillStyle(): string | RasterGradient { return this._fill; }
  set fillStyle(v: string | RasterGradient) { this._fill = v; }
  get strokeStyle(): string | RasterGradient { return this._stroke; }
  set strokeStyle(v: string | RasterGradient) { this._stroke = v; }
  get lineWidth(): number { return this._lw; }
  set lineWidth(v: number) { this._lw = v; }
  get lineCap(): string { return this._cap; }
  set lineCap(v: string) { this._cap = v; }
  get lineJoin(): string { return this._join; }
  set lineJoin(v: string) { this._join = v; }
  get font(): string { return this._font; }
  set font(v: string) { this._font = v; }
  get textAlign(): string { return this._align; }
  set textAlign(v: string) { this._align = v; }
  get textBaseline(): string { return this._base; }
  set textBaseline(v: string) { this._base = v; }
  get filter(): string { return this._filter; }
  set filter(v: string) { this._filter = v; }

  measureText(text: string): { width: number } {
    this.hiddenCtx.font = this._font;
    return this.hiddenCtx.measureText(text);
  }

  createLinearGradient(x0: number, y0: number, x1: number, y1: number): RasterGradient {
    return new GLGradient(x0, y0, x1, y1);
  }

  resize(pixelW: number, pixelH: number): void {
    this.pixelW = Math.max(1, pixelW); this.pixelH = Math.max(1, pixelH);
    this.gl.viewport(0, 0, this.pixelW, this.pixelH);
  }

  // --- путь -----------------------------------------------------------------

  private pushPt(x: number, y: number): void {
    if (!this.cur) return;
    const p = this.applyPoint(x, y);
    this.cur.pts.push(p[0], p[1]);
    this.ux = x; this.uy = y;
  }

  beginPath(): void { this.subs = []; this.cur = null; }

  moveTo(x: number, y: number): void {
    this.cur = { pts: [], closed: false };
    this.subs.push(this.cur);
    this.pushPt(x, y);
  }

  lineTo(x: number, y: number): void { this.pushPt(x, y); }

  closePath(): void { if (this.cur) this.cur.closed = true; }

  quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void {
    const x0 = this.ux, y0 = this.uy;
    // Адаптивная тесселяция: число сегментов — из отклонения кривой от хорды
    // (device px); ошибка хорды ≈ dev/N², т.е. < ~0.2 px при выбранных N.
    const p0 = this.applyPoint(x0, y0), pc = this.applyPoint(cpx, cpy), p1 = this.applyPoint(x, y);
    const mx = (p0[0] + p1[0]) / 2, my = (p0[1] + p1[1]) / 2;
    const dx = pc[0] - mx, dy = pc[1] - my;
    const dev = 0.5 * Math.sqrt(dx * dx + dy * dy);
    const N = Math.max(3, Math.min(96, Math.ceil(Math.sqrt(dev / 0.2)) + 2));
    for (let i = 1; i <= N; i++) {
      const t = i / N, mt = 1 - t;
      this.pushPt(mt * mt * x0 + 2 * mt * t * cpx + t * t * x, mt * mt * y0 + 2 * mt * t * cpy + t * t * y);
    }
  }

  arc(cx: number, cy: number, radius: number, start: number, end: number, counterclockwise?: boolean): void {
    this.ellipse(cx, cy, radius, radius, 0, start, end, counterclockwise);
  }

  ellipse(cx: number, cy: number, rx: number, ry: number, rot: number, start: number, end: number, counterclockwise?: boolean): void {
    if (!this.cur) { this.cur = { pts: [], closed: false }; this.subs.push(this.cur); }
    const TAU = Math.PI * 2;
    let sweep = end - start;
    if (Math.abs(sweep) >= TAU - 1e-6) {
      // Полный круг: помечаем замкнутым, чтобы stroke не добавлял «бугорки» колпачков.
      sweep = counterclockwise ? -TAU : TAU;
      this.cur.closed = true;
    } else {
      sweep %= TAU;
      if (counterclockwise) { if (sweep > 0) sweep -= TAU; }
      else if (sweep < 0) sweep += TAU;
    }
    // Адаптивная сегментация по радиусу (device px): ошибка хорды < ~0.3 px.
    // Маленькие круги (точки, ядра частиц) получают 8–16 сегментов вместо 64 —
    // тесселяция и ear clipping дешевеют на порядок; большие эллипсы сохраняют
    // прежнюю плотность.
    const R = Math.max(rx, ry) * this.matScale();
    const nFull = Math.max(8, Math.min(64, Math.round(4 * Math.sqrt(Math.max(R, 0.25)) + 4)));
    const N = Math.max(6, Math.round(nFull * Math.abs(sweep) / (Math.PI * 2)));
    const cr = Math.cos(rot), sr = Math.sin(rot);
    for (let i = 0; i <= N; i++) {
      const a = start + sweep * (i / N);
      const ex = rx * Math.cos(a), ey = ry * Math.sin(a);
      this.pushPt(cx + ex * cr - ey * sr, cy + ex * sr + ey * cr);
    }
  }

  // --- вершинный буфер ------------------------------------------------------

  private ensureVerts(nFloats: number): void {
    if (this.vcount + nFloats <= this.vdata.length) return;
    let cap = this.vdata.length;
    while (cap < this.vcount + nFloats) cap *= 2;
    const nd = new Float32Array(cap);
    nd.set(this.vdata.subarray(0, this.vcount));
    this.vdata = nd;
  }

  /** Пишет вершину (device px + премультиплицированный цвет + uv). */
  private emitVert(x: number, y: number, r: number, g: number, b: number, a: number, u: number, v: number): void {
    this.ensureVerts(VERT_STRIDE);
    const o = this.vcount, d = this.vdata;
    d[o] = x; d[o + 1] = y;
    d[o + 2] = r; d[o + 3] = g; d[o + 4] = b; d[o + 5] = a;
    d[o + 6] = u; d[o + 7] = v;
    this.vcount += VERT_STRIDE;
  }

  private flush(): void {
    if (this.vcount === 0) return;
    const gl = this.gl;
    gl.uniform2f(this.uPixel, this.pixelW, this.pixelH);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, this.vdata.subarray(0, this.vcount), gl.DYNAMIC_DRAW);
    gl.drawArrays(gl.TRIANGLES, 0, this.vcount / VERT_STRIDE);
    this.vcount = 0;
  }

  // --- краска (solid / gradient) --------------------------------------------

  private pcR = 1; private pcG = 1; private pcB = 1; private pcA = 1;

  /** Готовит uniform'ы для solid-цвета или градиента; для solid пишет премультиплицированный цвет в pc*. */
  private setPaint(style: string | RasterGradient): void {
    const gl = this.gl;
    if (typeof style !== 'string') {
      const grad = style as GLGradient;
      const stops = grad.stops;
      if (stops.length === 0) { gl.uniform1f(this.uUseGrad, 0); gl.uniform1f(this.uHasTex, 0); this.pcA = 0; this.pcR = this.pcG = this.pcB = 0; return; }
      gl.uniform1f(this.uUseGrad, 1);
      gl.uniform1f(this.uHasTex, 0);
      const a = this.applyPoint(grad.x0, grad.y0);
      const b = this.applyPoint(grad.x1, grad.y1);
      gl.uniform2f(this.uGA, a[0], a[1]);
      gl.uniform2f(this.uGB, b[0], b[1]);
      const n = Math.min(stops.length, MAX_STOPS);
      const offs = new Float32Array(MAX_STOPS);
      const cols = new Float32Array(MAX_STOPS * 4);
      for (let i = 0; i < n; i++) {
        offs[i] = stops[i].off;
        const c = stops[i].col;
        cols[i * 4] = c[0]; cols[i * 4 + 1] = c[1]; cols[i * 4 + 2] = c[2]; cols[i * 4 + 3] = c[3] * this._ga;
      }
      gl.uniform1fv(this.uStopOffset, offs);
      gl.uniform4fv(this.uStopColor, cols);
      gl.uniform1i(this.uStopCount, n);
    } else {
      gl.uniform1f(this.uUseGrad, 0);
      gl.uniform1f(this.uHasTex, 0);
      const c = parseColor(style);
      const a = c[3] * this._ga;
      this.pcR = c[0] * a; this.pcG = c[1] * a; this.pcB = c[2] * a; this.pcA = a;
    }
  }

  /** Цвет вершин: для градиента shader игнорирует v_color, отдаём белый с альфой. */
  private paintVert(style: string | RasterGradient): [number, number, number, number] {
    if (typeof style !== 'string') return [1, 1, 1, this._ga];
    return [this.pcR, this.pcG, this.pcB, this.pcA];
  }

  // --- закраска -------------------------------------------------------------

  /** Заливка пути: триангуляция каждой подобласти ear clipping'ом (fan — фолбэк для вырожденных). */
  fill(): void {
    this.setPaint(this._fill);
    const col = this.paintVert(this._fill);
    for (const sub of this.subs) {
      const pts = sub.pts, n = pts.length / 2;
      if (n < 3) continue;
      const tris: number[] = [];
      let cx = 0, cy = 0;
      if (!earClipTriangles(pts, n, tris)) {
        // Фолбэк: fan от центроида (вырожденные/самопересекающиеся полигоны).
        for (let i = 0; i < n; i++) { cx += pts[i * 2]; cy += pts[i * 2 + 1]; }
        cx /= n; cy /= n;
        for (let i = 0; i < n; i++) tris.push(-1, i, (i + 1) % n);
      }
      for (let t = 0; t < tris.length; t += 3)
        for (let k = t; k < t + 3; k++) {
          const i = tris[k];
          if (i < 0) this.emitVert(cx, cy, col[0], col[1], col[2], col[3], 0, 0);
          else this.emitVert(pts[i * 2], pts[i * 2 + 1], col[0], col[1], col[2], col[3], 0, 0);
        }
    }
    this.flush();
  }

  /** Векторный сектор (для round-соединений и колпачков). */
  private emitSector(cx: number, cy: number, r: number, a0: number, a1: number, col: [number, number, number, number]): void {
    const segs = Math.max(4, Math.min(16, Math.round(Math.abs(a1 - a0) / (Math.PI / 8))));
    for (let i = 0; i < segs; i++) {
      const t0 = a0 + (a1 - a0) * (i / segs), t1 = a0 + (a1 - a0) * ((i + 1) / segs);
      this.emitVert(cx, cy, col[0], col[1], col[2], col[3], 0, 0);
      this.emitVert(cx + r * Math.cos(t0), cy + r * Math.sin(t0), col[0], col[1], col[2], col[3], 0, 0);
      this.emitVert(cx + r * Math.cos(t1), cy + r * Math.sin(t1), col[0], col[1], col[2], col[3], 0, 0);
    }
  }

  /** Штрих пути: квады вдоль сегментов + round-соединения/колпачки. */
  stroke(): void {
    this.setPaint(this._stroke);
    const col: [number, number, number, number] = typeof this._stroke !== 'string' ? [1, 1, 1, this._ga] : [this.pcR, this.pcG, this.pcB, this.pcA];
    const half = Math.max(0.0001, this._lw * this.matScale()) / 2;
    const roundJoin = this._join === 'round';
    const roundCap = this._cap === 'round';

    for (const sub of this.subs) {
      const pts = sub.pts, n = pts.length / 2;
      if (n < 2) continue;
      const closed = sub.closed;
      const segCount = closed ? n : n - 1;
      // квады вдоль каждого сегмента
      for (let i = 0; i < segCount; i++) {
        const j = (i + 1) % n;
        const x0 = pts[i * 2], y0 = pts[i * 2 + 1], x1 = pts[j * 2], y1 = pts[j * 2 + 1];
        let dx = x1 - x0, dy = y1 - y0;
        const len = Math.hypot(dx, dy);
        if (len < 1e-6) continue;
        dx /= len; dy /= len;
        const nx = -dy * half, ny = dx * half;
        this.emitVert(x0 + nx, y0 + ny, col[0], col[1], col[2], col[3], 0, 0);
        this.emitVert(x1 + nx, y1 + ny, col[0], col[1], col[2], col[3], 0, 0);
        this.emitVert(x1 - nx, y1 - ny, col[0], col[1], col[2], col[3], 0, 0);
        this.emitVert(x0 + nx, y0 + ny, col[0], col[1], col[2], col[3], 0, 0);
        this.emitVert(x1 - nx, y1 - ny, col[0], col[1], col[2], col[3], 0, 0);
        this.emitVert(x0 - nx, y0 - ny, col[0], col[1], col[2], col[3], 0, 0);
      }
      // round-соединения во внутренних вершинах
      if (roundJoin) {
        const from = closed ? 0 : 1;
        const to = closed ? n : n - 1;
        for (let i = from; i < to; i++) {
          const p = (i - 1 + n) % n, q = (i + 1) % n;
          const vx = pts[i * 2], vy = pts[i * 2 + 1];
          let d1x = vx - pts[p * 2], d1y = vy - pts[p * 2 + 1];
          let d2x = pts[q * 2] - vx, d2y = pts[q * 2 + 1] - vy;
          const l1 = Math.hypot(d1x, d1y), l2 = Math.hypot(d2x, d2y);
          if (l1 < 1e-6 || l2 < 1e-6) continue;
          d1x /= l1; d1y /= l1; d2x /= l2; d2y /= l2;
          const a1 = Math.atan2(-d1x, d1y); // outward-perp к входящему сегменту
          const turn = Math.atan2(d1x * d2y - d1y * d2x, d1x * d2x + d1y * d2y);
          this.emitSector(vx, vy, half, a1, a1 + turn, col);
        }
      }
      // round-колпачки на открытых концах
      if (!closed && roundCap && n >= 2) {
        const sx = Math.atan2(pts[3] - pts[1], pts[2] - pts[0]);
        this.emitSector(pts[0], pts[1], half, sx + Math.PI / 2, sx + Math.PI * 1.5, col);
        const ex = Math.atan2(pts[(n - 1) * 2 + 1] - pts[(n - 2) * 2 + 1], pts[(n - 1) * 2] - pts[(n - 2) * 2]);
        this.emitSector(pts[(n - 1) * 2], pts[(n - 1) * 2 + 1], half, ex - Math.PI / 2, ex + Math.PI / 2, col);
      }
    }
    this.flush();
  }

  fillRect(x: number, y: number, w: number, h: number): void {
    this.setPaint(this._fill);
    const col = this.paintVert(this._fill);
    const p = [this.applyPoint(x, y), this.applyPoint(x + w, y), this.applyPoint(x + w, y + h), this.applyPoint(x, y + h)];
    const tri = (a: number[], b: number[], c: number[]) => {
      this.emitVert(a[0], a[1], col[0], col[1], col[2], col[3], 0, 0);
      this.emitVert(b[0], b[1], col[0], col[1], col[2], col[3], 0, 0);
      this.emitVert(c[0], c[1], col[0], col[1], col[2], col[3], 0, 0);
    };
    tri(p[0], p[1], p[2]); tri(p[0], p[2], p[3]);
    this.flush();
  }

  strokeRect(x: number, y: number, w: number, h: number): void {
    this.beginPath();
    this.moveTo(x, y); this.lineTo(x + w, y); this.lineTo(x + w, y + h); this.lineTo(x, y + h);
    this.closePath();
    this.stroke();
  }

  // --- текстуры и изображения ----------------------------------------------

  private getTexture(img: CanvasImageSource): WebGLTexture | null {
    const cached = this.texCache.get(img);
    if (cached) return cached;
    const gl = this.gl;
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    try {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img as TexImageSource);
    } catch { gl.deleteTexture(tex); return null; }
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.texCache.set(img, tex);
    return tex;
  }

  private imgSize(img: CanvasImageSource): [number, number] {
    const anyImg = img as { width?: number; height?: number; videoWidth?: number; videoHeight?: number };
    return [anyImg.width || anyImg.videoWidth || 0, anyImg.height || anyImg.videoHeight || 0];
  }

  drawImage(image: CanvasImageSource, dx: number, dy: number, dw: number, dh: number): void;
  drawImage(image: CanvasImageSource, sx: number, sy: number, sw: number, sh: number, dx: number, dy: number, dw: number, dh: number): void;
  drawImage(image: CanvasImageSource, ...rest: number[]): void {
    let sx = 0, sy = 0, sw = 0, sh = 0, dx: number, dy: number, dw: number, dh: number;
    const [iw, ih] = this.imgSize(image);
    if (!iw || !ih) return;
    if (rest.length === 4) { [dx, dy, dw, dh] = rest; sw = iw; sh = ih; }
    else { [sx, sy, sw, sh, dx, dy, dw, dh] = rest; }
    const tex = this.getTexture(image);
    if (!tex) return;
    const gl = this.gl;
    gl.uniform1f(this.uHasTex, 1);
    gl.uniform1f(this.uUseGrad, 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    const u0 = sx / iw, v0 = sy / ih, u1 = (sx + sw) / iw, v1 = (sy + sh) / ih;
    const a = this._ga;
    const c = [this.applyPoint(dx, dy), this.applyPoint(dx + dw, dy), this.applyPoint(dx + dw, dy + dh), this.applyPoint(dx, dy + dh)];
    const uv = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
    const tri = (i: number, j: number, k: number) => {
      this.emitVert(c[i][0], c[i][1], 1, 1, 1, a, uv[i][0], uv[i][1]);
      this.emitVert(c[j][0], c[j][1], 1, 1, 1, a, uv[j][0], uv[j][1]);
      this.emitVert(c[k][0], c[k][1], 1, 1, 1, a, uv[k][0], uv[k][1]);
    };
    tri(0, 1, 2); tri(0, 2, 3);
    this.flush();
  }

  // --- текст ----------------------------------------------------------------

  private textCanvas: HTMLCanvasElement | null = null;
  private textCtx: CanvasRenderingContext2D | null = null;

  /**
   * fillText через кэш спрайтов: текст растеризуется на служебный offscreen
   * 2D-canvas (те же глины, что и в 2D-рендере), загружается в текстуру и
   * штампруется аффинным квадом. Кэш ключуется содержимым (текст|шрифт|цвет|
   * выравнивание|базовая линия|масштаб), поэтому переиспользование безопасное.
   */
  fillText(text: string, x: number, y: number): void {
    if (!text) return;
    const hctx = this.hiddenCtx;
    hctx.font = this._font;
    hctx.textAlign = this._align as CanvasTextAlign;
    hctx.textBaseline = this._base as CanvasTextBaseline;
    const m = hctx.measureText(text);
    const left = m.actualBoundingBoxLeft || 0;
    const right = m.actualBoundingBoxRight || m.width || 0;
    const asc = m.actualBoundingBoxAscent || 0;
    const desc = m.actualBoundingBoxDescent || 0;
    const bw = left + right, bh = asc + desc;
    if (bw <= 0 || bh <= 0) return;
    let color = '#ffffff';
    if (typeof this._fill === 'string') color = this._fill;
    const scale = this.matScale();
    const key = `${text}|${this._font}|${color}|${this._align}|${this._base}|${scale.toFixed(3)}`;
    let sp = this.textCache.get(key);
    if (!sp) {
      const PAD = 2;
      if (!this.textCanvas) { this.textCanvas = document.createElement('canvas'); this.textCtx = this.textCanvas.getContext('2d'); }
      const tc = this.textCanvas!, tx = this.textCtx!;
      const cw = Math.max(1, Math.ceil(bw * scale)) + PAD * 2;
      const ch = Math.max(1, Math.ceil(bh * scale)) + PAD * 2;
      if (tc.width !== cw) tc.width = cw;
      if (tc.height !== ch) tc.height = ch;
      tx.clearRect(0, 0, cw, ch);
      tx.save();
      tx.scale(scale, scale);
      tx.font = this._font;
      tx.textAlign = this._align as CanvasTextAlign;
      tx.textBaseline = this._base as CanvasTextBaseline;
      tx.fillStyle = color;
      tx.fillText(text, PAD / scale + left, PAD / scale + asc);
      tx.restore();
      const gl = this.gl;
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, tc);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      sp = {
        tex,
        u0: PAD / cw, v0: PAD / ch, u1: (PAD + bw * scale) / cw, v1: (PAD + bh * scale) / ch,
        left, right, asc, desc,
      };
      if (this.textCache.size > 600) this.textCache.clear();
      this.textCache.set(key, sp);
    }
    const gl = this.gl;
    gl.uniform1f(this.uHasTex, 1);
    gl.uniform1f(this.uUseGrad, 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, sp.tex);
    const a = this._ga;
    const c = [
      this.applyPoint(x - sp.left, y - sp.asc), this.applyPoint(x + sp.right, y - sp.asc),
      this.applyPoint(x + sp.right, y + sp.desc), this.applyPoint(x - sp.left, y + sp.desc),
    ];
    const uv = [[sp.u0, sp.v0], [sp.u1, sp.v0], [sp.u1, sp.v1], [sp.u0, sp.v1]];
    const tri = (i: number, j: number, k: number) => {
      this.emitVert(c[i][0], c[i][1], 1, 1, 1, a, uv[i][0], uv[i][1]);
      this.emitVert(c[j][0], c[j][1], 1, 1, 1, a, uv[j][0], uv[j][1]);
      this.emitVert(c[k][0], c[k][1], 1, 1, 1, a, uv[k][0], uv[k][1]);
    };
    tri(0, 1, 2); tri(0, 2, 3);
    this.flush();
  }
}