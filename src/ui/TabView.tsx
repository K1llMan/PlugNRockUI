import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useIntlayer } from 'react-intlayer';

import { useApp, useUi } from './AppContext';
import { TabDomController, TabLayoutModel, TabSvgRenderer, tabTimeAt } from '../tab';

export default function TabView() {
  const app = useApp();
  const { tabOpen } = useIntlayer("tab");

  const sectionNames = useIntlayer('sections');

  const rev = useUi((s) => s.tabRev), on = useUi((s) => s.tabView);
  const view = useRef<HTMLDivElement>(null), host = useRef<HTMLDivElement>(null), cur = useRef<HTMLDivElement>(null);
  const dom = useRef<TabDomController | null>(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const el = view.current!, measure = () => setWidth(Math.max(320, el.clientWidth));
    measure();
    const ro = new ResizeObserver(measure); ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const model = useMemo(() => new TabLayoutModel(app.state), [app.state]);
  const renderer = useMemo(() => new TabSvgRenderer(app.state), [app.state]);
  const layout = useMemo(() => { void rev; return on && width >= 320 ? model.build(width) : null; }, [rev, on, width, model]);
  const html = useMemo(() => (layout ? renderer.render(layout, sectionNames) : ''), [layout, sectionNames, renderer]);

  useLayoutEffect(() => {
    if (!layout || !view.current || !cur.current || !host.current) { dom.current = null; return; }
    dom.current = new TabDomController(view.current, cur.current, host.current, layout);
    dom.current.follow(app.state);
  }, [layout, html, app]);

  useEffect(() => { if (!on) return; return app.ui.onFrame(() => { if (dom.current) dom.current.follow(app.state); }); }, [on, app]);

  const hold = () => { dom.current?.hold(); };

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
      dom.current?.release();
      app.engine.seek(Math.max(0, t - 0.05 + app.state.offMs / 1000));
    }}>
    <div id="tabpage" style={{ height: layout ? layout.height : undefined }}>
      {layout ? <div ref={host} dangerouslySetInnerHTML={{ __html: html }} /> : <div className="tabempty">{tabOpen}</div>}
      <div id="tabcur" ref={cur} />
    </div>
  </div>;
}