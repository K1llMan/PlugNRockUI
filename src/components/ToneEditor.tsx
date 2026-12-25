import { open } from '@tauri-apps/plugin-dialog';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useIntlayer } from 'react-intlayer';

import { clampGain, hasFiles, ToneRow } from './ToneRow';
import { Select } from './Select';
import { IconFolder, IconPick, IconPlus, IconRestart, IconWave } from '../ui/Icons';

import type { ToneSwitcherConfig, Tone } from '../core/websocket/transport';
import type { TauriContext } from '../core/tauri/tauriContext';

import '@/css/ToneEditor.css';
import { IconButton } from './IconButton';

/** Заранее сформированный список имён тонов. Переопределяется через prop `toneNames`. */
export const DEFAULT_TONE_NAMES: readonly string[] = [
  'Default', 'Acoustic', 'Bass', 'Chorus', 'Clean', 'Crunch', 'Delay', 'Direct', 'Distortion', 'Echo',
  'Effect', 'Emulated', 'Filter', 'Flanger', 'Fuzz', 'High Gain', 'Jazz', 'Lead', 'Low Output', 'Multi-Effect',
  'Octave', 'Overdrive', 'Phaser', 'Processed', 'Reverb', 'Rotary', 'Special Effect', 'Tremolo', 'Vibrato',
];

type StatusKind = 'success' | 'error' | 'info';
interface Status {
  text: string;
  kind: StatusKind;
  action?: { label: string; run: () => void };
}

/* ---------- Основной компонент ---------- */
interface ToneEditorProps {
  value: ToneSwitcherConfig;
  /** Список .nam-моделей для тонов NAM. */
  models: string[];
  /** Список VST3-плагинов для тонов VST3. */
  vstPlugins?: string[];
  onChange: (updatedTones: ToneSwitcherConfig) => void;
  /** Необязательный свой список имён; по умолчанию DEFAULT_TONE_NAMES. */
  toneNames?: readonly string[];
  /** Запуск препрослушивания тона (например, команда движку NAM по websocket).
      Если не задан — используется встроенный WebAudio-превью. */
  onPreview?: (toneName: string, tone: Tone) => void;
  /** Остановка препрослушивания. Вызывается при Stop, смене строки, удалении и переименовании. */
  onPreviewStop?: (toneName: string, tone: Tone) => void;
  /** Открытие редактора VST-тона (кнопка в строке VST3). */
  onOpenVstEditor?: (toneName: string, tone: Tone) => void;
  /** Вызывается после успешного обновления списка моделей (кнопка «Обновить модели»)
      с актуальным списком из TauriContext.Models. */
  onModelsUpdated?: (models: string[]) => void;
  /** Tauri-контекст (настройки/модели); внедряется родителем из композиционного корня. */
  context: TauriContext;
  /** Блокирует редактор (например, на время инициализации тонов на хосте). */
  disabled?: boolean;
  /** Блокирует строки таблицы (например, на время применения изменения тона). */
  rowsDisabled?: boolean;
}

/** Цель тона: путь .nam-модели (NAM) или имя VST3-плагина. */
const toneTarget = (tone: Tone): string => (tone.Type === 'NAM' ? tone.Model : tone.Name);

/** Пустой дескриптор указанного типа. */
const emptyTone = (type: Tone['Type']): Tone =>
  type === 'NAM' ? { Type: 'NAM', Model: '' } : { Type: 'VST3', Name: '', State: '' };

export const ToneEditor: React.FC<ToneEditorProps> = ({
  value, models, vstPlugins = [], onChange, toneNames, onPreview, onPreviewStop, onOpenVstEditor, onModelsUpdated, context, disabled, rowsDisabled
}) => {
  const {
    tonesHeader, subtitle, refreshModelsBtn, selectModelsPathBtn,
    tableColName, tableColType, tableColPath, tableColGain, emptyTitle,
    emptyHint, addBtn, missingModelsCount, availableNamesCount,
    undoAction, statusModelsUpdated, statusToneDeleted, statusToneRestored,
    errorPreviewStart, errorModelsUpdate, errorToneAlreadyExists, errorInvalidFileExtension,
    applyingTones,
  } = useIntlayer('toneEditor');

  const names = toneNames ?? DEFAULT_TONE_NAMES;

  const [pendingName, setPendingName] = useState('');
  const [pendingType, setPendingType] = useState<Tone['Type']>('NAM');
  const [gainDrafts, setGainDrafts] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<Status | null>(null);
  const [previewName, setPreviewName] = useState<string | null>(null);

  const statusTimer = useRef<number | null>(null);
  const valueRef = useRef(value);
  const previewRef = useRef<{ name: string; tone: Tone } | null>(null);
  const silentTimer = useRef<number | null>(null);

  useEffect(() => { valueRef.current = value; }, [value]);
  useEffect(() => () => {
    if (statusTimer.current !== null) window.clearTimeout(statusTimer.current);
  }, []);

  const entries = useMemo(() => Object.entries(value), [value]);
  const usedNames = useMemo(() => new Set(entries.map(([k]) => k)), [entries]);
  const availableNames = useMemo(
    () => names.filter((n) => !usedNames.has(n)),
    [names, usedNames],
  );
  const addName = availableNames.includes(pendingName) ? pendingName : '';
  const missingCount = entries.filter(([, t]) => !toneTarget(t)).length;

  const showStatus = (s: Status) => {
    if (statusTimer.current !== null) window.clearTimeout(statusTimer.current);
    setStatus(s);
    statusTimer.current = s.kind === 'error'
      ? null
      : window.setTimeout(() => setStatus(null), 6000);
  };
  const dismissStatus = () => {
    if (statusTimer.current !== null) window.clearTimeout(statusTimer.current);
    statusTimer.current = null;
    setStatus(null);
  };

  /* --- Препрослушивание: одновременно звучит только один тон --- */
  const stopPreview = useCallback(() => {
    if (silentTimer.current !== null) {
      window.clearTimeout(silentTimer.current);
      silentTimer.current = null;
    }

    const cur = previewRef.current;
    previewRef.current = null;
    setPreviewName(null);
    if (cur && onPreviewStop) {
      try { onPreviewStop(cur.name, cur.tone); } catch { /* ошибка обработчика родителя */ }
    }
  }, [onPreviewStop]);

  const startPreview = (name: string) => {
    const model = value[name];
    if (!model || !toneTarget(model)) return;
    stopPreview();
    previewRef.current = { name, tone: model };
    setPreviewName(name);

    if (onPreview) {
      try {
        onPreview(name, model);
      } catch {
        previewRef.current = null;
        setPreviewName(null);
        showStatus({ text: errorPreviewStart.value + name, kind: 'error' });
      }
      return;
    }
  };

  /* Строка исчезла (удаление/импорт) — останавливаем её превью. */
  useEffect(() => {
    if (previewName && !value[previewName]) stopPreview();
  }, [value, previewName, stopPreview]);

  /* OutputGain меняется во время звучания — громкость превью следует за слайдером. */
  useEffect(() => {
    if (!previewName || onPreview) return;
  }, [value, previewName, onPreview]);

  /** Опции строки: текущее имя + все ещё не занятые имена из списка. */
  const optionsFor = (current: string): string[] => {
    const opts = names.filter((n) => n === current || !usedNames.has(n));
    return opts.includes(current) ? opts : [current, ...opts];
  };

  const setDraft = (name: string, draft: string | undefined) => {
    setGainDrafts((prev) => {
      if (draft === undefined) {
        if (!(name in prev)) return prev;
        const next = { ...prev };
        delete next[name];
        return next;
      }
      return { ...prev, [name]: draft };
    });
  };

  /* --- Экспорт JSON --- */
  const selectModelsPath = async () => {
    const modelsPath = await open({ directory: true, multiple: false });

    if (modelsPath && context.Settings) {
      context.Settings.modelsPath = modelsPath;
      await context.saveSettings();
      await handleRefreshModels();
    }
  };

  /* --- Обновление списка моделей из каталога --- */
  const handleRefreshModels = async () => {
    try {
      const list = await context.updateModels();
      onModelsUpdated?.(list);
      showStatus({
        text: `${statusModelsUpdated.value} (${list.length})`,
        kind: 'success',
      });
    } catch {
      showStatus({ text: errorModelsUpdate.value, kind: 'error' });
    }
  };

  /* --- Мутации таблицы --- */
  const handleAdd = () => {
    if (!addName) return;
    onChange({ ...value, [addName]: emptyTone(pendingType) });
    setPendingName('');
  };

  const handleRename = (oldName: string, nextName: string) => {
    if (!nextName || nextName === oldName || value[nextName]) return;
    if (previewName === oldName) stopPreview();
    const updated: ToneSwitcherConfig = {};
    for (const [k, v] of Object.entries(value)) {
      updated[k === oldName ? nextName : k] = v;
    }
    setGainDrafts((prev) => {
      if (!(oldName in prev)) return prev;
      const next = { ...prev };
      next[nextName] = next[oldName];
      delete next[oldName];
      return next;
    });
    onChange(updated);
  };

  /** Смена цели тона: путь .nam-модели (NAM) или имя VST3-плагина. */
  const handleTargetChange = (name: string, target: string) => {
    const tone = value[name];
    if (!tone) return;
    onChange({
      ...value,
      [name]: tone.Type === 'NAM'
        ? { ...tone, Model: target }
        : { ...tone, Name: target },
    });
  };

  /** Смена типа тона (NAM ⇄ VST3); дескриптор заменяется пустым. */
  const handleTypeChange = (name: string, nextType: Tone['Type']) => {
    const tone = value[name];
    if (!tone || tone.Type === nextType) return;
    if (previewName === name) stopPreview();
    onChange({ ...value, [name]: emptyTone(nextType) });
    setDraft(name, undefined);
  };

  const handleGainCommit = (name: string, raw: number) => {
    const tone = value[name];
    if (!tone || tone.Type !== 'NAM') return;
    onChange({ ...value, [name]: { ...tone, OutputGain: clampGain(raw) } });
  };

  const handleDelete = (name: string) => {
    const list = Object.entries(value);
    const index = list.findIndex(([k]) => k === name);
    if (index === -1) return;
    if (previewName === name) stopPreview();
    const model = list[index][1];
    const updated = { ...value };
    delete updated[name];
    onChange(updated);
    setDraft(name, undefined);
    showStatus({
      text: name + statusToneDeleted.value,
      kind: 'info',
      action: {
        label: undoAction.value,
        run: () => {
          const cur = valueRef.current;
          if (cur[name]) {
            showStatus({ text: name + errorToneAlreadyExists.value, kind: 'error' });
            return;
          }
          const next = Object.entries(cur);
          next.splice(Math.min(index, next.length), 0, [name, model]);
          onChange(Object.fromEntries(next));
          showStatus({ text: name + statusToneRestored.value, kind: 'success' });
        },
      },
    });
  };

  // inert блокирует взаимодействие (мышь и клавиатуру), пока редактор заблокирован
  return (
    <div className={`ToneEditor${disabled ? ' disabled' : ''}`} inert={disabled}>
      <div className="header">
        <div className="title">
          <span className="title-badge"><IconWave /></span>
          <div className="title-text">
            <h2>{tonesHeader}</h2>
            <span className="subtitle">{subtitle}</span>
          </div>
          <span className="count-chip">{entries.length}</span>
        </div>
        <div className="toolbar">
          <IconButton onClick={handleRefreshModels} title={refreshModelsBtn}>
            <IconRestart />
          </IconButton>
          <IconButton onClick={selectModelsPath} title={selectModelsPathBtn}>
            <IconFolder />
          </IconButton>
        </div>
      </div>

      {status && (
        <div
          className={`banner ${status.kind === 'error' ? 'banner--error' : ''}`}
          role={status.kind === 'error' ? 'alert' : 'status'}
        >
          <span className="banner-text">{status.text}</span>
          <div className="banner-actions">
            {status.action && (
              <button type="button" className="banner-action" onClick={status.action.run}>
                {status.action.label}
              </button>
            )}
            <button
              type="button"
              onClick={dismissStatus}
              className="banner-close"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      <div
        className="table-scroll"
        onDragOver={(e) => { if (hasFiles(e)) e.preventDefault(); }}
        onDrop={(e) => e.preventDefault()}
      >
        <div className="tones-table">
          <div className="head">
            <div className="col-idx">#</div>
            <div className="col-type">{tableColType}</div>
            <div className="col-name">{tableColName}</div>
            <div className="col-path">{tableColPath}</div>
            <div className="col-gain">{tableColGain}</div>
            <div className="col-act"></div>
          </div>
          <div className="body">
            {entries.length === 0 ? (
              <div className="empty-row">
                <div className="empty">
                  <IconPick />
                  <div className="empty-title">{emptyTitle}</div>
                  <div className="empty-hint">{emptyHint}</div>
                </div>
              </div>
            ) : (
              entries.map(([name, model], i) => (
                <ToneRow
                  key={name}
                  name={name}
                  models={models}
                  vstPlugins={vstPlugins}
                  tone={model}
                  index={i}
                  options={optionsFor(name)}
                  gainDraft={gainDrafts[name]}
                  isPlaying={previewName === name}
                  disabled={rowsDisabled}
                  onRename={(next) => handleRename(name, next)}
                  onTargetChange={(target) => handleTargetChange(name, target)}
                  onTypeChange={(type) => handleTypeChange(name, type)}
                  onGainCommit={(g) => handleGainCommit(name, g)}
                  onGainDraft={(d) => setDraft(name, d)}
                  onDelete={() => handleDelete(name)}
                  onTogglePreview={() => (previewName === name ? stopPreview() : startPreview(name))}
                  onOpenEditor={onOpenVstEditor ? () => onOpenVstEditor(name, model) : undefined}
                  onInvalidFile={(fileName) =>
                    showStatus({
                      text: `'${fileName}'` + errorInvalidFileExtension.value,
                      kind: 'error',
                    })
                  }
                />
              ))
            )}
          </div>
        </div>
      </div>

      <div className="footer">
        <div className="add-controls">
          <div className="select-wrap select-wrap--type">
            <Select
              selectedOption={pendingType}
              options={[{ name: 'NAM', value: 'NAM' }, { name: 'VST3', value: 'VST3' }]}
              onChange={(value) => setPendingType(value === 'VST3' ? 'VST3' : 'NAM')}
            />
          </div>
          <div className="select-wrap">
            <Select
              selectedOption={addName}
              disabled={availableNames.length === 0}
              options={availableNames.map((n) => ({ name: n, value: n }))}
              onChange={(value) => setPendingName(value)}
            />
          </div>
          <button type="button" className="btn--filled" onClick={handleAdd} disabled={!addName}>
            <IconPlus />{addBtn}
          </button>
        </div>
        <div className="footer-meta">
          {missingCount > 0 && (
            <span className="meta-warn">{missingModelsCount}{missingCount}</span>
          )}
          <span>{availableNamesCount}{availableNames.length}</span>
        </div>
      </div>

      {/* Пока редактор заблокирован (инициализация тонов на хосте
          или применение изменений), показываем сообщение пользователю */}
      {(disabled || rowsDisabled) && (
        <div className="applying-overlay" role="status">
          <span className="applying-spinner" aria-hidden="true" />
          <span>{applyingTones.value}</span>
        </div>
      )}
    </div>
  );
};