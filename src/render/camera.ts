import { CAM_EASE, CAM_ELEV, CAM_YAW, FOV, FW, PITCH, YLO } from '../core/const';
import { STATE, type EngineState } from '../core/state';
import type { RAnchor } from '../types';
import type { Pt } from './surface';

export interface Cam { px: number; py: number; pz: number; fx: number; fy: number; fz: number; rx: number; ry: number; rz: number; ux: number; uy: number; uz: number; k: number; cx: number; cy: number; ppf: number }
export interface Axes { ex: [number, number]; ey: [number, number] }
export const fretX = (f: number) => f * FW;
export const fretMid = (f: number) => (f - 0.5) * FW;

/**
 * Управление камерой хайвэя: пружинное следование за окном грифа и построение проекции кадра.
 * Состояние (центр, охват, скорости) живёт внутри класса; внешние модули (audio/chart/session)
 * сбрасывают камеру через reset() и координируют сохранение через keepOnLoad/centerFret.
 */
export class CameraController {
  /** Сохранить камеру при следующей загрузке аранжировки (координация session ↔ chart). */
  keepOnLoad = false;

  private readonly state: EngineState;
  /** Текущий центр камеры (лад); null — нужно snapping на цель. */
  private center: number | null = null;
  /** Охват камеры (число ладов в кадре). */
  private span = 4;
  private cv = 0; private sv = 0;
  /** Проекция текущего кадра; появляется после build(). */
  private view!: Cam;

  constructor(state: EngineState) { this.state = state; }

  /** Камера имеет позицию (не сброшена). */
  get active(): boolean { return this.center !== null; }

  /** Текущий центр (лад) — для сохранения/восстановления вокруг seek. */
  get centerFret(): number | null { return this.center; }
  set centerFret(c: number | null) { this.center = c; }

  /** Мировая X-координата камеры; доступна после build(). */
  get camX(): number { return this.view.px; }

  /** Сброс: при следующем update камера встанет на цель без пружинения. */
  reset(): void { this.center = null; }

  /** Пружинное следящее камерой по окну [t - lookBack, t + lookAhead]; возвращает центр (лад). */
  update(dt: number, t: number, curA: RAnchor, lookBack: number, lookAhead: number): number {
    const st = this.state, A = st.anchors;
    let lo: number, hi: number;
    if (st.autoPan) {
      lo = curA.fret - 1; hi = curA.fret + curA.width - 1;
      for (let i = this.anchorAt(t - lookBack); i < A.length && A[i].t < t + lookAhead; i++) {
        lo = Math.min(lo, A[i].fret - 1); hi = Math.max(hi, A[i].fret + A[i].width - 1);
      }
    } else { lo = Math.max(0, st.fMin - 1); hi = Math.max(lo + 4, st.fMax); }
    const wantC = (lo + hi) / 2, wantS = Math.max(4, hi - lo);
    if (this.center === null) { this.center = wantC; this.span = wantS; this.cv = this.sv = 0; }
    else {
      const w = CAM_EASE * st.camRate;
      this.cv += ((wantC - this.center) * w * w - 2 * w * this.cv) * dt; this.center += this.cv * dt;
      this.sv += ((wantS - this.span) * w * w - 2 * w * this.sv) * dt; this.span = Math.max(4, this.span + this.sv * dt);
    }
    return this.center as number;
  }

  /** Строит проекцию текущего кадра (бывш. makeCam); вызывать после update(). */
  build(W: number, H: number, nStr: number, zoom: number): Cam {
    const cFret = this.center as number, span = this.span;
    const k = H / 2 / Math.tan(FOV / 2);
    let ppf = 0.164 * H * Math.pow(4 / span, 0.72);
    ppf = Math.min(ppf, 0.6 * W / span) * zoom;
    const d = k * FW / ppf, pitch = 10 * Math.PI / 180 * Math.pow(4 / span, 0.45);
    const sy = Math.sin(CAM_YAW), cy = Math.cos(CAM_YAW), sp = Math.sin(pitch), cp = Math.cos(pitch);
    const ce = Math.cos(CAM_ELEV), se = Math.sin(CAM_ELEV);
    const cam: Cam = {
      px: fretX(cFret) + d * ce * sy, py: YLO + (nStr - 1) * PITCH / 2 + d * se, pz: d * ce * cy,
      fx: -sy * cp, fy: -sp, fz: -cy * cp, rx: cy, ry: 0, rz: -sy, ux: -sy * sp, uy: cp, uz: -cy * sp,
      k, cx: W / 2, cy: H * 0.48, ppf,
    };
    this.view = cam;
    return cam;
  }

  /** Проекция точки мира в экран; null — если точка за камерой. Доступно после build(). */
  project(x: number, y: number, z: number): Pt | null {
    const cam = this.view;
    const dx = x - cam.px, dy = y - cam.py, dz = z - cam.pz;
    const zc = dx * cam.fx + dy * cam.fy + dz * cam.fz;
    if (zc < 0.03) return null;
    const s = cam.k / zc;
    return { x: cam.cx + (this.state.lefty ? -1 : 1) * (dx * cam.rx + dy * cam.ry + dz * cam.rz) * s, y: cam.cy - (dx * cam.ux + dy * cam.uy + dz * cam.uz) * s, s };
  }
  /** Экранные оси грифа в точке (вдоль лада и вдоль струн); null — если точка невидима. */
  neckAxes(x: number, y: number, z: number): Axes | null {
    const p = this.project(x, y, z), q = this.project(x + FW, y, z), u = this.project(x, y + PITCH, z);
    if (!p || !q || !u) return null;
    const lx = Math.hypot(q.x - p.x, q.y - p.y), ly = Math.hypot(p.x - u.x, p.y - u.y);
    if (lx < 0.5 || ly < 0.5) return null;
    const k = this.state.lefty ? -1 : 1;
    return { ex: [k * (q.x - p.x) / lx, k * (q.y - p.y) / lx], ey: [(p.x - u.x) / ly, (p.y - u.y) / ly] };
  }

  /** Индекс последнего анкера перед моментом t (копия chart.anchorIdx — без цикла render → core/chart). */
  private anchorAt(t: number): number {
    const A = this.state.anchors; let lo = 0, hi = A.length - 1, r = 0;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (A[m].t <= t) { r = m; lo = m + 1; } else hi = m - 1; }
    return r;
  }
}

/** Общий экземпляр камеры: Highway и core-модули (audio/chart/session) работают с одним и тем же. */
export const camera = new CameraController(STATE);

