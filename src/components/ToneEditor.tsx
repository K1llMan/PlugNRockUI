import { save } from '@tauri-apps/plugin-dialog';
import { writeTextFile } from '@tauri-apps/plugin-fs';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useIntlayer } from 'react-intlayer';

import { clampGain, hasFiles, ToneRow } from './ToneRow';
import { Select } from './Select';
import { IconCheckmark, IconDownload, IconPick, IconPlus, IconUpload, IconWave } from '../ui/Icons';

import type { NamConfig, NamModel } from '../core/websocket/transport';

import '@/css/ToneEditor.css';

/** Заранее сформированный список имён тонов. Переопределяется через prop `toneNames`. */
export const DEFAULT_TONE_NAMES: readonly string[] = [
  'Acoustic', 'Bass', 'Chorus', 'Clean', 'Crunch', 'Delay', 'Direct', 'Distortion', 'Echo', 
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
  value: NamConfig;
  onChange: (updatedTones: NamConfig) => void;
  /** Необязательный свой список имён; по умолчанию DEFAULT_TONE_NAMES. */
  toneNames?: readonly string[];
  /** Запуск препрослушивания тона (например, команда движку NAM по websocket).
      Если не задан — используется встроенный WebAudio-превью. */
  onPreview?: (toneName: string, model: NamModel) => void;
  /** Остановка препрослушивания. Вызывается при Stop, смене строки, удалении и переименовании. */
  onPreviewStop?: (toneName: string, model: NamModel) => void;
  onApplyConfig?: (config: NamConfig) => void;
}

export const ToneEditor: React.FC<ToneEditorProps> = ({
  value, onChange, toneNames, onPreview, onPreviewStop, onApplyConfig
}) => {
  const {
    tonesHeader, subtitle, applyTonesBtn, importJsonBtn, exportJsonBtn,
    tableColName, tableColPath, tableColGain, emptyTitle,
    emptyHint, addBtn, dragAndDropHint, missingModelsCount, availableNamesCount,
    undoAction, statusExportSuccess, statusImportSuccess, statusToneDeleted, statusToneRestored,
    errorPreviewStart, errorInvalidJsonFormat, errorPresetNotObject, errorPresetMissingPath,
    errorJsonRead, errorFileRead, errorToneAlreadyExists, errorInvalidFileExtension,
  } = useIntlayer('toneEditor');

  const names = toneNames ?? DEFAULT_TONE_NAMES;

  const [pendingName, setPendingName] = useState('');
  const [gainDrafts, setGainDrafts] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<Status | null>(null);
  const [previewName, setPreviewName] = useState<string | null>(null);

  const importRef = useRef<HTMLInputElement | null>(null);
  const statusTimer = useRef<number | null>(null);
  const valueRef = useRef(value);
  const previewRef = useRef<{ name: string; model: NamModel } | null>(null);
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
  const missingCount = entries.filter(([, m]) => !m.ModelPath).length;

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
      try { onPreviewStop(cur.name, cur.model); } catch { /* ошибка обработчика родителя */ }
    }
  }, [onPreviewStop]);

  const startPreview = (name: string) => {
    const model = value[name];
    if (!model || !model.ModelPath) return;
    stopPreview();
    previewRef.current = { name, model };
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

  /* --- Экспорт / импорт JSON --- */
  const handleExport = async () => {
    const filePath = await save({
      filters: [{ name: 'NAM Tones', extensions: ['json'] }],
      defaultPath: 'nam-tones.json'
    });

    if (filePath) {
      const content = JSON.stringify(value, null, 2);
      await writeTextFile(filePath, content);
      showStatus({ text: statusExportSuccess.value, kind: 'success' });
    }
  };

  const handleImportChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const parsed = JSON.parse(String(event.target?.result ?? ''));
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
          throw new Error(errorInvalidJsonFormat.value);
        }
        const validated: NamConfig = {};
        for (const [key, val] of Object.entries(parsed)) {
          if (val === null || typeof val !== 'object' || Array.isArray(val)) {
            throw new Error(key + errorPresetNotObject.value);
          }
          const item = val as Record<string, unknown>;
          if (typeof item.ModelPath !== 'string') {
            throw new Error(key + errorPresetMissingPath.value);
          }
          const model: NamModel = { ModelPath: item.ModelPath };
          if (typeof item.OutputGain === 'number' && Number.isFinite(item.OutputGain)) {
            model.OutputGain = clampGain(item.OutputGain);
          }
          validated[key] = model;
        }
        stopPreview();
        onChange(validated);
        setGainDrafts({});
        setPendingName('');
        showStatus({
          text: statusImportSuccess.value + Object.keys(validated).length,
          kind: 'success',
        });
      } catch (err) {
        showStatus({
          text: err instanceof Error ? err.message : errorJsonRead.value,
          kind: 'error',
        });
      }
    };
    reader.onerror = () => showStatus({ text: errorFileRead.value, kind: 'error' });
    reader.readAsText(file);
  };

  /* --- Мутации таблицы --- */
  const handleAdd = () => {
    if (!addName) return;
    onChange({ ...value, [addName]: { ModelPath: '' } });
    setPendingName('');
  };

  const handleRename = (oldName: string, nextName: string) => {
    if (!nextName || nextName === oldName || value[nextName]) return;
    if (previewName === oldName) stopPreview();
    const updated: NamConfig = {};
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

  const handlePathChange = (name: string, path: string) => {
    if (!value[name]) return;
    onChange({ ...value, [name]: { ...value[name], ModelPath: path } });
  };

  const handleGainCommit = (name: string, raw: number) => {
    if (!value[name]) return;
    onChange({ ...value, [name]: { ...value[name], OutputGain: clampGain(raw) } });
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

  return (
    <div className="ToneEditor">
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
          <input
            ref={importRef}
            type="file"
            accept=".json,application/json"
            onChange={handleImportChange}
            className="hidden-input"
          />
          <button type="button" onClick={() => onApplyConfig?.(value)} className="btn--outlined">
            <IconCheckmark />{applyTonesBtn}
          </button>
          <button type="button" onClick={() => importRef.current?.click()} className="btn--tonal">
            <IconUpload />{importJsonBtn}
          </button>
          <button type="button" onClick={handleExport} className="btn--outlined">
            <IconDownload />{exportJsonBtn}
          </button>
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
                  model={model}
                  index={i}
                  options={optionsFor(name)}
                  gainDraft={gainDrafts[name]}
                  isPlaying={previewName === name}
                  onRename={(next) => handleRename(name, next)}
                  onPathChange={(path) => handlePathChange(name, path)}
                  onGainCommit={(g) => handleGainCommit(name, g)}
                  onGainDraft={(d) => setDraft(name, d)}
                  onDelete={() => handleDelete(name)}
                  onTogglePreview={() => (previewName === name ? stopPreview() : startPreview(name))}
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
          <span className="meta-hint">{dragAndDropHint}</span>
          {missingCount > 0 && (
            <span className="meta-warn">{missingModelsCount}{missingCount}</span>
          )}
          <span>{availableNamesCount}{availableNames.length}</span>
        </div>
      </div>
    </div>
  );
};