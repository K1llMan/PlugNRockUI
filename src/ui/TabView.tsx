import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useIntlayer } from 'react-intlayer';

import { useApp, useUi } from './AppContext';
import { buildTabLayout, tabTimeAt } from '../tab/model';
import { createTabDom, tabFollow, tabSvg, type TabDom } from '../tab/svg';

export default function TabView() {
  const app = useApp();
  const { tabOpen } = useIntlayer("tab");

  const sectionNames = useIntlayer('sections');

  const rev = useUi((s) => s.tabRev), on = useUi((s) => s.tabView);
  const view = useRef<HTMLDivElement>(null), host = useRef<HTMLDivElement>(null), cur = useRef<HTMLDivElement>(null);
  const dom = useRef<TabDom | null>(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const el = view.current!, measure = () => setWidth(Math.max(320, el.clientWidth));
    measure();
    const ro = new ResizeObserver(measure); ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const layout = useMemo(() => { void rev; return on && width >= 320 ? buildTabLayout(width, app.state) : null; }, [rev, on, width, app]);
  const html = useMemo(() => (layout ? tabSvg(layout, sectionNames, app.state) : ''), [layout, sectionNames, app]);

  useLayoutEffect(() => {
    if (!layout || !view.current || !cur.current || !host.current) { dom.current = null; return; }
    dom.current = createTabDom(view.current, cur.current, host.current, layout);
    tabFollow(dom.current, app.state);
  }, [layout, html, app]);

  useEffect(() => { if (!on) return; return app.ui.onFrame(() => { if (dom.current) tabFollow(dom.current, app.state); }); }, [on, app]);

  const hold = () => {
    if (dom.current)
      dom.current.holdUntil = performance.now() + 5000;
  };

  return <div id="tabview" ref={view} onWheel={hold} onTouchMove={hold}
    onKeyDown={(e) => { if (/Page|Arrow|Home|End/.test(e.key)) hold(); }}
    onClick={(e) => {
      if (app.ui.inputLocked() || !layout) 
        return;
      const svg = (e.target as Element).closest?.('svg.tabrow') as SVGElement | null;
      if (!svg) 
        return;
      const row = +(svg.dataset.row || 0), r = svg.getBoundingClientRect();
      const t = tabTimeAt(layout, row, e.clientX - r.left);
      if (dom.current) 
        dom.current.holdUntil = 0;
      app.engine.seek(Math.max(0, t - 0.05 + app.state.offMs / 1000));
    }}>
    <div id="tabpage" style={{ height: layout ? layout.height : undefined }}>
      {layout ? <div ref={host} dangerouslySetInnerHTML={{ __html: html }} /> : <div className="tabempty">{tabOpen}</div>}
      <div id="tabcur" ref={cur} />
    </div>
  </div>;
}