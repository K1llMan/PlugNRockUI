import { useIntlayer } from 'react-intlayer';

import { Checkbox } from '../components/Checkbox';
import { Slider } from '../components/Slider';
import { Select } from '../components/Select';
import { Tabs, type TabItem } from '../components/Tabs';
import { KeybindingsView } from '../components/KeybindingsView';
import { FlyoutContainer } from '../components/FlyoutContainer';
import { IconButton } from '../components/IconButton';
import { IconGear } from './Icons';

import { ui, useUi } from '../core/store';
import { STATE } from '../core/state';
import { setPref, type PrefKey } from '../core/prefs';
import { LANE } from '../core/const';
import { applyOffset } from '../core/chart';
import { clamp } from '../core/util';
import { resetAutoResolution } from '../core/frame';
import { resize } from '../render/surface';
import { useShortcuts } from '../components/ShortcutsContext';


function Toggle({ label, k }: { label: string; k: PrefKey }) {
  const v = useUi((s) => (s as unknown as Record<string, boolean>)[k]);
  return <Checkbox label={label} checked={!!v} onChange={(e) => setPref(STATE, k, e.target.checked)} />;
}

function RenderScaleSelect({ selected }: { selected: number }) {
  const { sharpestOption, fastestOption } = useIntlayer("options");

  let opt = [
    { value: 1, name: `100% (${sharpestOption})` },
    { value: 0.75, name: `75%` },
    { value: 0.5, name: `50%` },
    { value: 0.35, name: `35% (${fastestOption})` },
  ];

  return <Select
    options={opt}
    selectedOption={selected}
    onChange={(value) => { setPref(STATE, 'rscale', +value) }}
  />;
}

function RendererSelect({ selected }: { selected: string }) {
  const { rendererCanvas2dOption, rendererWebglOption } = useIntlayer("options");

  let opt = [
    { value: 'canvas2d', name: rendererCanvas2dOption },
    { value: 'webgl', name: rendererWebglOption },
  ];

  return <Select
    options={opt}
    selectedOption={selected}
    onChange={(value) => { setPref(STATE, 'hwRenderer', String(value)) }}
  />;
}

function LaneColorsEditor() {
  const { laneColorsTitle, resetColorsTitle } = useIntlayer("options");
  const colors = useUi((s) => s.laneColors);

  const setColor = (i: number, hex: string) =>
    setPref(STATE, 'laneColors', colors.map((c, j) => (j === i ? hex : c)));

  return <div className="row">
    <label>{laneColorsTitle}</label>
    <div className="colorwrap">
      {colors.map((c, i) =>
        <input key={i} type="color" value={c} onChange={(e) => setColor(i, e.target.value)} />
      )}
      <button className="nudge" onClick={() => setPref(STATE, 'laneColors', [...LANE])}>{resetColorsTitle}</button>
    </div>
  </div>;
}

function HighwayContent() {
  const {
    noteSpeedTitle, cameraSpeedTitle, beatLinesTitle, fretNumbersTitle, techniqueMarksTitle, lyricsTitle,
    dynamicCameraTitle, invertStringsTitle, leftHandTitle, fingerPositionTitle, chordNamesTitle, chordDiagramTitle, noteHitLightTitle
  } = useIntlayer("options");

  const speed = useUi((s) => s.noteSpeed), cam = useUi((s) => s.camRate);

  return <div className='col'>
    <div className="row">
      <label htmlFor="fSpeed">{noteSpeedTitle}<span className="rv" id="rvSpeed">{speed}%</span></label>
      <Slider id="fSpeed" min={60} max={200} value={speed} changeValue={(v) => setPref(STATE, 'speed', v / 100)} />
    </div>
    <div className="row">
      <label htmlFor="fCam">{cameraSpeedTitle}<span className="rv" id="rvCam">{cam}%</span></label>
      <Slider id="fCam" min={30} max={250} value={cam} changeValue={(v) => setPref(STATE, 'camRate', v / 100)} />
    </div>
    <LaneColorsEditor />
    <Toggle label={beatLinesTitle} k="showCells" />
    <Toggle label={fretNumbersTitle} k="showNums" />
    <Toggle label={techniqueMarksTitle} k="showLabels" />
    <Toggle label={lyricsTitle} k="showLyrics" />
    <Toggle label={dynamicCameraTitle} k="autoPan" />
    <Toggle label={invertStringsTitle} k="invert" />
    <Toggle label={leftHandTitle} k="lefty" />
    <Toggle label={fingerPositionTitle} k="showFingers" />
    <Toggle label={chordNamesTitle} k="showChord" />
    <Toggle label={chordDiagramTitle} k="showDiagram" />
    <Toggle label={noteHitLightTitle} k="showHit" />
  </div>
}

function PerformanceContent() {
  const { renderScaleTitle, rendererTitle, visualEffectsTitle, autoResolutionTitle } = useIntlayer("options");

  const rscale = useUi((s) => s.rscale), auto = useUi((s) => s.autoScale), dyn = useUi((s) => s.dynScale);
  const renderer = useUi((s) => s.hwRenderer);
  const scales = [1, 0.75, 0.5, 0.35];
  const near = scales.reduce((b, v) => (Math.abs(v - rscale) < Math.abs(b - rscale) ? v : b), scales[0]);

  return <div className='col'>
    <div className="row">
      <label>{renderScaleTitle}</label>
      <RenderScaleSelect selected={near} />
    </div>
    <div className="row">
      <label>{rendererTitle}</label>
      <RendererSelect selected={renderer} />
    </div>
    <Toggle label={visualEffectsTitle} k="fx" />
    <Checkbox
      label={`${autoResolutionTitle} ${auto && dyn < 0.999 ? Math.round(dyn * 100) + '%' : ''}`}
      checked={auto}
      onChange={(e) => { resetAutoResolution(STATE); setPref(STATE, 'autoScale', e.target.checked); resize(STATE); }}
    />
  </div>
}

function SyncContent() {
  const { noteOffsetTitle } = useIntlayer("options");

  const off = useUi((s) => s.offMs);
  const msg = useUi((s) => s.offMsg);
  const nudge = (d: number) => applyOffset(clamp(STATE.offMs + d, -60000, 60000));

  return <div className='col'>
    <div className="row"><label htmlFor="fOffset">{noteOffsetTitle}</label>
      <div className="offwrap">
        <button className="nudge" onClick={() => nudge(-10)}>−10</button>
        <button className="nudge" onClick={() => nudge(-1)}>−1</button>
        <input id="fOffset" type="text" inputMode="decimal" value={off} min={-60000} max={60000} onChange={(e) => applyOffset(clamp(Math.round(+e.target.value || 0), -60000, 60000))} />
        <button className="nudge" onClick={() => nudge(1)}>+1</button>
        <button className="nudge" onClick={() => nudge(10)}>+10</button>
      </div>
    </div>
    <div className="hint" id="offMsg">{msg}</div>
  </div>
}

function ControlsContent() {
  return <KeybindingsView />;
}

function OptionsControls() {
  const shortcuts = useShortcuts();
  const s = useUi((x) => x);

  return <IconButton
    on={s.cfgOpen}
    title={shortcuts.tooltip('options')}
    onClick={() => ui.set({ cfgOpen: !s.cfgOpen })}
  >
    <IconGear />
  </IconButton>;
}

function OptionsFlyout() {
  const {
    highwayHeader, performanceHeader, syncHeader, controlsHeader
  } = useIntlayer("options");

  const tabsData: TabItem[] = [
    {
      id: 'visual',
      label: highwayHeader,
      content: <HighwayContent />,
    },
    {
      id: 'performance',
      label: performanceHeader,
      content: <PerformanceContent />,
    },
    {
      id: 'sync',
      label: syncHeader,
      content: <SyncContent />,
    },
    {
      id: 'controls',
      label: controlsHeader,
      content: <ControlsContent />,
    }
  ];

  return <div className='flyoutContainer' style={{ width: '600px', display: 'flex' }}>
    <Tabs
      items={tabsData}
    />
  </div>
}

export default function Options() {
  const open = useUi((s) => s.cfgOpen);

  return <FlyoutContainer
    show={open}
    component={<OptionsControls />}
    flyout={<OptionsFlyout />}
    onShowChange={(show) => ui.set({ cfgOpen: show })}
  />
}