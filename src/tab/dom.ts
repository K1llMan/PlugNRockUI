import { chartTime, type EngineState } from '../core/state';
import { lowerBound } from '../core/util';
import { tabBarAt, tabXAt, type TabLayout } from './model';

/**
 * Контроллер DOM табулатуры: привязывает отрисованные SVG-элементы к виду
 * и следует за воспроизведением — позиция курсора, подсветка звучащих нот,
 * автопрокрутка, активный слог лирики.
 * Создаётся после вставки HTML раскладки (useLayoutEffect в TabView).
 */
export class TabDomController {
  readonly layout: TabLayout;
  private readonly view: HTMLElement;
  private readonly cur: HTMLElement;
  /** Группы событий нот (g.te) по индексу события. */
  private readonly groups: (SVGGElement | undefined)[];
  /** Группы слогов с data-s по индексу слога. */
  private readonly sylEls: (SVGGElement | undefined)[];
  /** Индексы звучащих событий. */
  private lit = new Set<number>();
  /** Индекс активного слога (-1 — нет). */
  private sylOn = -1;
  /** Индекс строки, на которой находится курсор. */
  private curRow = -1;
  /** До какого момента (performance.now) приостановлена автопрокрутка. */
  private holdUntil = 0;
  /** Следующая прокрутка мгновенная (без анимации). */
  private snap = true;

  constructor(view: HTMLElement, cur: HTMLElement, host: HTMLElement, layout: TabLayout) {
    this.view = view; this.cur = cur; this.layout = layout;
    this.groups = [];
    host.querySelectorAll<SVGGElement>('g.te').forEach((g) => { this.groups[+g.dataset.e!] = g; });
    this.sylEls = [];
    host.querySelectorAll<SVGGElement>('g.tsy[data-s]').forEach((g) => { this.sylEls[+g.dataset.s!] = g; });
    const gs = [...host.querySelectorAll<SVGGElement>('g.tsy')];
    gs.forEach((g) => g.classList.add('on', 'measure'));
    const boxes = gs.map((g) => { try { return (g.querySelector('text') as SVGTextElement).getBBox(); } catch { return null; } });
    gs.forEach((g, k) => {
      g.classList.remove('on', 'measure');
      const bb = boxes[k], r = g.querySelector('rect');
      if (!bb || !bb.width || !r) return;
      r.setAttribute('x', (bb.x - 4).toFixed(1)); r.setAttribute('width', (bb.width + 8).toFixed(1));
      r.setAttribute('y', (bb.y - 2).toFixed(1)); r.setAttribute('height', (bb.height + 4).toFixed(1));
    });
  }

  /** Приостановить автопрокрутку (пользователь прокрутил вид вручную). */
  hold(ms = 5000) { this.holdUntil = performance.now() + ms; }

  /** Снять приостановку автопрокрутки (например, после перемотки кликом). */
  release() { this.holdUntil = 0; }

  /** Покадровое обновление: курсор, подсветка нот, прокрутка, слоги. */
  follow(state: EngineState) {
    const l = this.layout; if (!l.evs.length) return;
    const t = chartTime(state), b = tabBarAt(l, t);
    if (!b || t < l.bars[0].t0) this.cur.style.display = 'none';
    else {
      const row = l.rows[b.row], x = tabXAt(b, Math.min(t, b.t1));
      this.cur.style.display = 'block';
      this.cur.style.height = row.staffBot - row.staffTop + 20 + 'px';
      this.cur.style.transform = `translate(${x.toFixed(1)}px, ${Math.round(row.top + row.staffTop - 10)}px)`;
      if (b.row !== this.curRow) {
        this.curRow = b.row;
        if (performance.now() > this.holdUntil) {
          const want = row.top - this.view.clientHeight * 0.22;
          const snap = this.snap || Math.abs(this.view.scrollTop - want) > this.view.clientHeight * 2;
          this.view.scrollTo({ top: Math.max(0, want), behavior: snap ? 'auto' : 'smooth' });
          this.snap = false;
        }
      }
    }
    const now = new Set<number>();
    for (let k = lowerBound(l.evs, 't', t + 0.005) - 1; k >= 0 && l.evs[k].t > t - l.maxLen - 0.01; k--) if (l.evs[k].end > t) now.add(k);
    for (const k of this.lit) if (!now.has(k)) this.groups[k]?.classList.remove('on');
    for (const k of now) if (!this.lit.has(k)) this.groups[k]?.classList.add('on');
    this.lit = now;
    let sOn = -1;
    if (l.syls.length && state.showLyrics) {
      const k = lowerBound(l.syls, 't', t + 0.005) - 1;
      if (k >= 0 && t < l.syls[k].end) sOn = k;
    }
    if (sOn !== this.sylOn) {
      if (this.sylOn >= 0) this.sylEls[this.sylOn]?.classList.remove('on');
      if (sOn >= 0) this.sylEls[sOn]?.classList.add('on');
      this.sylOn = sOn;
    }
  }
}