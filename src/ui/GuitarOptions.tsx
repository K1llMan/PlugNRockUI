import { useEffect, useRef, useState } from "react";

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
import { useApp, useUi } from "./AppContext";
import { combineClassNames } from "../core/util";
import { type InstrumentType } from "../core/const";
import { setPref, type PrefKey } from "../core/prefs";
import { TuningUtils } from "../core/tuningUtils";
import type { ToneSwitcherConfig, Tone } from "../core/websocket/transport";
import { GuitarTuner } from "../components/GuitarTuner";
import type { GuitarHostWsClient } from "../core/websocket/guitarHostWsClient";

function Toggle({ label, k, onChange }: { label: string; k: PrefKey, onChange?: (value: boolean) => void }) {
  const app = useApp();
  const v = useUi((s) => (s as unknown as Record<string, boolean>)[k]);
  return <Checkbox label={label} checked={!!v} onChange={(e) => {
    const value = e.target.checked;
    setPref(app.state, k, value, app);
    onChange?.(value);
  }} />;
}

function RenderDriverSelect({ host, selected }: { host: GuitarHostWsClient, selected: string }) {
  const app = useApp();
  const { driverTitle } = useIntlayer("options");

  let opt = host.drivers.map((d: string) => ({ value: d, name: d }));

  return <div className="row">
    <label>{driverTitle}</label>
    <Select
      options={opt}
      selectedOption={selected}
      onChange={(value) => {
        app.tauri.setDriver(value);
      }}
    />
  </div>;
}

function RenderTuningSelect({ type, selected }: { type: InstrumentType, selected: number }) {
  const app = useApp();
  const { tuningTitle } = useIntlayer("options");

  const opt = TuningUtils.tunings(type)
    .map((t, i) => ({ value: i, name: t.name }))

  return <div className="row">
    <label>{tuningTitle}</label>
    <Select
      options={opt}
      selectedOption={selected}
      onChange={(value) => {
        app.ui.set({ guitarTuning: value });
        app.chart.modifyPitch();
        app.chart.applyTuningShift();
      }}
    />
  </div>;
}

function MainGuitarControls({ host }: { host: GuitarHostWsClient }) {
  const app = useApp();
  const {
    autoPitchTitle, tuningShiftTitle, guitarVolumeTitle, guitarVolumeBalanceTitle
  } = useIntlayer("options");

  const s = useUi((s) => s);
  const roundValue = (v: number) => Number(v.toFixed(2));
  // Драйвер хранится в UI-сторе: setDriver() публикует изменения, и селект
  // перерисовывается с новым выбранным значением
  const driver = s.driver;
  const guitarVolume = roundValue(s.guitarVolume * 100);
  const guitarVolumeBalance = roundValue(s.guitarVolumeBalance * 100);

  return <div className='mainGuitarControls'>
    <div className='col'>
      <RenderDriverSelect host={host} selected={driver} />
      <InstrumentSwitcher value={s.guitarType} onChange={(value) => {
        app.ui.set({ guitarType: value, guitarTuning: 0 });
        app.chart.modifyPitch();
        app.chart.applyTuningShift();
      }} />
      <RenderTuningSelect type={s.guitarType} selected={s.guitarTuning} />
      <Toggle label={autoPitchTitle} k="autoPitch" onChange={(_) => app.chart.modifyPitch()} />
      <Toggle label={tuningShiftTitle} k="tuningShift" onChange={(_) => app.chart.applyTuningShift()} />
      <div className="row">
        <label>Pitch<span className="rv">{host.pitch}</span></label>
        <Slider disabled={s.autoPitch} min={-12} max={12} value={s.pitch} changeValue={(v) => {
          app.ui.set({ pitch: v });
          host.setPitch(v);
        }} />
      </div>
      <div className="row">
        <label>{guitarVolumeTitle}<span className="rv">{guitarVolume}%</span></label>
        <Slider min={0} max={100} value={guitarVolume} changeValue={(v) => setPref(app.state, 'guitarVolume', roundValue(v / 100), app)} />
      </div>
      <div className="row">
        <label>{guitarVolumeBalanceTitle}<span className="rv">{guitarVolumeBalance}%</span></label>
        <Slider min={-100} max={100} value={guitarVolumeBalance} changeValue={(v) => setPref(app.state, 'guitarVolumeBalance', roundValue(v / 100), app)} />
      </div>
    </div>
    <div className='col'>
      <GuitarTuner
        defaultEnabled={s.enableTuner}
        tuning={TuningUtils.tuning(s.guitarType, s.guitarTuning)}
        currentNote={s.tuner}
        colors={s.laneColors}
        onToggle={(enable) => {
          app.ui.set({ enableTuner: enable });
          host.enableTuner(enable);
        }}
      />
    </div>
  </div>;
}

/** Результат сравнения старой и новой конфигурации тонов. */
type ToneConfigChange =
  | { kind: 'change'; name: string; tone: Tone }
  | { kind: 'rename'; oldName: string; newName: string }
  | { kind: 'delete'; name: string };

/**
 * Сравнивает старый и новый ToneSwitcherConfig:
 * - ключ пропал и появился новый ключ с идентичным дескриптором → переименование;
 * - у существующего ключа изменился дескриптор → изменение тона;
 * - появился новый ключ (добавление тона) → изменение тона;
 * - ключ пропал и не был переименован → удаление.
 */
function diffToneConfigs(prev: ToneSwitcherConfig, next: ToneSwitcherConfig): ToneConfigChange[] {
  const changes: ToneConfigChange[] = [];
  const renamedFrom = new Set<string>();
  const renamedTo = new Set<string>();

  // Переименования: удалённый ключ и новый ключ с идентичным дескриптором
  for (const [oldName, oldTone] of Object.entries(prev)) {
    if (oldName in next) continue;
    const match = Object.entries(next).find(
      ([newName, newTone]) =>
        !(newName in prev) && JSON.stringify(newTone) === JSON.stringify(oldTone),
    );
    if (match) {
      changes.push({ kind: 'rename', oldName, newName: match[0] });
      renamedFrom.add(oldName);
      renamedTo.add(match[0]);
    }
  }

  // Изменения дескрипторов существующих тонов и добавление новых
  for (const [name, tone] of Object.entries(next)) {
    if (renamedTo.has(name)) continue;
    const oldTone = prev[name];
    if (!oldTone || JSON.stringify(oldTone) !== JSON.stringify(tone))
      changes.push({ kind: 'change', name, tone });
  }

  // Удаления (ключи, не учтённые как переименования)
  for (const oldName of Object.keys(prev)) {
    if (!(oldName in next) && !renamedFrom.has(oldName))
      changes.push({ kind: 'delete', name: oldName });
  }

  return changes;
}

function TonesContent({ host }: { host: GuitarHostWsClient }) {
  const app = useApp();
  const [tones, setTones] = useState<ToneSwitcherConfig>(app.tauri.ToneSwitcherConfig);
  const [models, setModels] = useState<string[]>(app.tauri.Models);
  const [vstPlugins, setVstPlugins] = useState<string[]>(host.vstPlugins);
  // Пока переключатель тонов инициализируется на хосте, редактор заблокирован.
  // Флаг не реактивный — подписываемся на оповещения клиента об изменениях
  const [tonesInit, setTonesInit] = useState(host.isTonesInitialization);

  useEffect(() => host.onTonesInitChanged(setTonesInit), [host]);

  // Пока изменение тона применяется (сохраняется и синхронизируется с хостом),
  // строки таблицы заблокированы. Счётчик — применения могут перекрываться
  // (например, при протяжке слайдера громкости)
  const applyingCount = useRef(0);
  const [applying, setApplying] = useState(false);

  // Список VST-плагинов приходит от хоста асинхронно — подписываемся на событие
  useEffect(() => {
    setVstPlugins(host.vstPlugins);
  }, [host.vstPlugins]);

  // Состояние VST-плагина приходит от хоста при изменениях в его редакторе —
  // обновляем поле State дескриптора VST3-тона с идентификатором из сообщения
  useEffect(() => {
    let active = true;
    const pump = (): void => {
      host.nextVstState().then(({ name, state }) => {
        if (!active) return;

        setTones((prev) => {
          const tone = prev[name];
          if (!tone || tone.Type !== 'VST3' || tone.State === state) 
            return prev;

          const next = { ...prev, [name]: { ...tone, State: state } };
          app.tauri.saveTonesConfig(next);

          return next;
        });

        pump();
      });
    };
    pump();
    return () => { active = false; };
  }, [host]);

  return <div className="toneEditorContainer">
    <ToneEditor
      value={tones}
      models={models}
      vstPlugins={vstPlugins}
      context={app.tauri}
      disabled={tonesInit}
      rowsDisabled={applying}
      onModelsUpdated={(list) => setModels(list)}
      onChange={(c) => {
        // Строки блокируются на время применения изменения (сохранение + синхронизация с хостом)
        applyingCount.current += 1;
        setApplying(true);
        app.tauri.saveTonesConfig(c)
          .then(async () => {
            setTones(c);

            // Сравниваем старую и новую конфигурацию и передаём
            // хосту соответствующие изменения тонов
            const calls: Promise<void>[] = [];
            for (const change of diffToneConfigs(tones, c)) {
              switch (change.kind) {
                case 'change':
                  calls.push(host.changeTone(change.name, change.tone));
                  break;
                case 'rename':
                  calls.push(host.renameTone(change.oldName, change.newName));
                  break;
                case 'delete':
                  calls.push(host.deleteTone(change.name));
                  break;
              }
            }
            await Promise.all(calls);
          })
          .catch((err) => console.error('Failed to apply tone change:', err))
          .finally(() => {
            applyingCount.current -= 1;
            if (applyingCount.current <= 0) {
              applyingCount.current = 0;
              setApplying(false);
            }
          });
      }}
      onPreview={(name: string, tone: Tone) => {
        host.setToneSwitcherEffect(name);
      }}
      onPreviewStop={() => {
        host.setToneSwitcherEffect('Default');
      }}
      onOpenVstEditor={(name: string, tone: Tone) => {
        // Хост открывает редактор для активного эффекта — убеждаемся, что тон загружен в переключатель
        if (host.toneSwitcherEffects.includes(name)) {
          host.setToneSwitcherEffect(name);
        } else {
          host.initToneSwitcher({ [name]: tone });
          host.setToneSwitcherEffect(name);
        }
        host.openVSTEditor(name, app.tauri.WindowHandle!);
      }}
    />
  </div>;
}

function GuitarControlsFlyout({ host }: { host: GuitarHostWsClient }) {
  const { guitarMainHeader, tonesHeader } = useIntlayer("options");
  const connected = useUi((x) => x.guitarHostConnected);

  const tabsData: TabItem[] = [
    {
      id: 'main',
      label: guitarMainHeader,
      content: <MainGuitarControls host={host} />,
      //disabledContent: !connected
    },
    {
      id: 'tones',
      label: tonesHeader,
      content: <TonesContent host={host} />,
      disabledContent: !connected
    },
  ];

  return <div className='flyoutContainer' style={{ width: '800px', display: 'flex' }}>
    <Tabs items={tabsData} />
  </div>
}

function GuitarControlsComponent({ host }: { host: GuitarHostWsClient }) {
  const { hostConnected, hostDisconnected } = useIntlayer("menu");
  const shortcuts = useShortcuts();

  const s = useUi((x) => x);
  const tuning = TuningUtils.tuning(s.guitarType, s.guitarTuning);

  return <div className='guitarControls' title={shortcuts.tooltip('guitarOptions')}>
    <div className='tuning'>
      <div
        className={combineClassNames(['status', 'hostStatus', s.guitarHostConnected ? 'connected' : 'disconnected'])}
        title={s.guitarHostConnected ? hostConnected : hostDisconnected}>
      </div>
      <Tuning tuning={tuning} colors={s.laneColors} />
      <div className='pitchTone'>
        Pitch: {host.pitch}
      </div>
    </div>
  </div>;
}

export default function GuitarOptions() {
  const app = useApp();
  const host = app.tauri.GuitarHost;
  const open = useUi((s) => s.guitarCfgOpen);

  return <FlyoutContainer
    show={open}
    component={<GuitarControlsComponent host={host} />}
    flyout={<GuitarControlsFlyout host={host} />}
    onShowChange={(show) => app.ui.set({ guitarCfgOpen: show })}
  />
}