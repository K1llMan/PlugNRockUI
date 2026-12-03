import React, { useState } from "react";

import { useIntlayer } from "react-intlayer";

import { FlyoutContainer } from "../components/FlyoutContainer";
import { Tuning } from "../components/Tuning";
import { Tabs, type TabItem } from "../components/Tabs";
import { Select } from "../components/Select";
import { InstrumentSwitcher } from "../components/InstrumentSwitcher";
import { Checkbox } from "../components/Checkbox";
import { Slider } from "../components/Slider";
import { ToneEditor } from "../components/ToneEditor";

import { useShortcuts } from "../components/ShortcutsContext";
import { ui, useUi } from "../core/store";
import { combineClassNames } from "../core/util";
import { LANE, type InstrumentType } from "../core/const";
import { GUITAR_HOST } from "../core/session";
import { setPref, type PrefKey } from "../core/prefs";
import { TuningUtils } from "../core/tuningUtils";
import { modifyPitch } from "../core/chart";
import type { NamConfig, NamModel } from "../core/websocket/transport";
import { GuitarTuner } from "../components/GuitarTuner";

function Toggle({ label, k, onChange }: { label: string; k: PrefKey, onChange?: (value: boolean) => void }) {
  const v = useUi((s) => (s as unknown as Record<string, boolean>)[k]);
  return <Checkbox label={label} checked={!!v} onChange={(e) => {
    const value = e.target.checked;
    setPref(k, value);
    onChange?.(value);
  }} />;
}

function RenderDriverSelect({ selected }: { selected: string }) {
  const { driverTitle } = useIntlayer("options");

  let opt = GUITAR_HOST.drivers.map((d: string) => ({ value: d, name: d }));

  return <div className="row">
    <label>{driverTitle}</label>
    <Select
      options={opt}
      selectedOption={selected}
      onChange={(value) => {
        setPref('driver', value);
        GUITAR_HOST.stop();
        GUITAR_HOST.init(value);
        GUITAR_HOST.start();
      }}
    />
  </div>;
}

function RenderTuningSelect({ type, selected }: { type: InstrumentType, selected: number }) {
  const { tuningTitle } = useIntlayer("options");

  const opt = TuningUtils.tunings(type)
    .map((t, i) => ({ value: i, name: t.name }))

  return <div className="row">
    <label>{tuningTitle}</label>
    <Select
      options={opt}
      selectedOption={selected}
      onChange={(value) => {
        ui.set({ guitarTuning: value });
        modifyPitch();
      }}
    />
  </div>;
}

function MainGuitarControls() {
  const {
    autoPitchTitle, guitarVolumeTitle, guitarVolumeBalanceTitle
  } = useIntlayer("options");

  const s = useUi((s) => s);
  const roundValue = (v: number) => Number(v.toFixed(2));
  const guitarVolume = roundValue(s.guitarVolume * 100);
  const guitarVolumeBalance = roundValue(s.guitarVolumeBalance * 100);

  return <div className='mainGuitarControls'>
    <div className='col'>
      <RenderDriverSelect selected={s.driver} />
      <InstrumentSwitcher value={s.guitarType} onChange={(value) => {
        ui.set({ guitarType: value, guitarTuning: 0 });
        modifyPitch();
      }} />
      <RenderTuningSelect type={s.guitarType} selected={s.guitarTuning} />
      <Toggle label={autoPitchTitle} k="autoPitch" onChange={(_) => modifyPitch()} />
      <div className="row">
        <label>Pitch<span className="rv">{GUITAR_HOST.pitch}</span></label>
        <Slider disabled={s.autoPitch} min={-12} max={12} value={s.pitch} changeValue={(v) => {
          ui.set({ pitch: v });
          GUITAR_HOST.setPitch(v);
        }} />
      </div>
      <div className="row">
        <label>{guitarVolumeTitle}<span className="rv">{guitarVolume}%</span></label>
        <Slider min={0} max={100} value={guitarVolume} changeValue={(v) => setPref('guitarVolume', roundValue(v / 100))} />
      </div>
      <div className="row">
        <label>{guitarVolumeBalanceTitle}<span className="rv">{guitarVolumeBalance}%</span></label>
        <Slider min={-100} max={100} value={guitarVolumeBalance} changeValue={(v) => setPref('guitarVolumeBalance', roundValue(v / 100))} />
      </div>
    </div>
    <div className='col'>
      <GuitarTuner
        defaultEnabled={s.enableTuner}
        tuning={TuningUtils.tuning(s.guitarType, s.guitarTuning)}
        currentNote={s.tuner}
        colors={LANE}
        onToggle={(enable) => {
          ui.set({ enableTuner: enable });
          GUITAR_HOST.enableTuner(enable);
        }}
      />
    </div>
  </div>;
}

function TonesContent() {
  const [tones, setTones] = React.useState<NamConfig>({});

  return <div className="toneEditorContainer">
    <ToneEditor
      value={tones}
      onChange={(c) => setTones(c)}
      onApplyConfig={(c) => GUITAR_HOST.initNAM(c)}
      onPreview={(name: string, model: NamModel) => {
        GUITAR_HOST.initNAM({ [name]: model });
        GUITAR_HOST.setNAMEffect(name);
      }}
      onPreviewStop={() => {
        GUITAR_HOST.initNAM(tones);
        GUITAR_HOST.setNAMEffect(Object.keys(tones)?.[0] || '');
      }}
    />
  </div>;
}

function GuitarControlsFlyout() {
  const { guitarMainHeader, tonesHeader } = useIntlayer("options");
  const connected = ui.get().guitarHostConnected;

  const tabsData: TabItem[] = [
    {
      id: 'main',
      label: guitarMainHeader,
      content: <MainGuitarControls />,
      //disabledContent: !connected
    },
    {
      id: 'tones',
      label: tonesHeader,
      content: <TonesContent />,
      //disabledContent: !connected
    },
  ];

  return <div className='flyoutContainer' style={{ width: '800px', display: 'flex' }}>
    <Tabs items={tabsData} />
  </div>
}

function GuitarControlsComponent() {
  const { hostConnected, hostDisconnected } = useIntlayer("menu");
  const shortcuts = useShortcuts();

  const s = useUi((x) => x);
  const tuning = TuningUtils.tuning(s.guitarType, s.guitarTuning);

  return <div className='guitarControls stack' title={shortcuts.tooltip('guitarOptions')}>
    <div className='tuning'>
      <div
        className={combineClassNames(['status', 'hostStatus', s.guitarHostConnected ? 'connected' : 'disconnected'])}
        title={s.guitarHostConnected ? hostConnected : hostDisconnected}>
      </div>
      <Tuning tuning={tuning} colors={LANE} />
    </div>
    <div className='pitchTone'>
      Pitch: {GUITAR_HOST.pitch}
    </div>
  </div>;
}

export default function GuitarOptions() {
  const open = useUi((s) => s.guitarCfgOpen);

  return <FlyoutContainer
    show={open}
    component={<GuitarControlsComponent />}
    flyout={<GuitarControlsFlyout />}
    onShowChange={(show) => ui.set({ guitarCfgOpen: show })}
  />
}