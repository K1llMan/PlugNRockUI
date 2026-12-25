import { useRef, useState } from "react";
import { useIntlayer } from "react-intlayer";

import { IconGear, IconPlay, IconStop, IconTrash } from "../ui/Icons";
import { Select } from "./Select";
import { Slider } from "./Slider";

import type { Tone } from "../core/websocket/transport";

import '@/css/ToneRow.css';

export const GAIN_MIN = 0;
export const GAIN_MAX = 2;
export const GAIN_DEFAULT = 1;

/** Разбивает путь на имя файла и каталог (поддержка / и \). */
const splitPath = (p: string): { file: string; dir: string } => {
  const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
  return i === -1 ? { file: p, dir: '' } : { file: p.slice(i + 1) || p, dir: p.slice(0, i) };
};

export const clampGain = (n: number): number =>
  Math.round(Math.min(GAIN_MAX, Math.max(GAIN_MIN, n)) * 100) / 100;

export const hasFiles = (e: React.DragEvent): boolean =>
  Array.from(e.dataTransfer.types).includes('Files');

interface ToneRowProps {
  name: string;
  /** Список .nam-моделей (для тонов NAM). */
  models: string[];
  /** Список VST3-плагинов (для тонов VST3). */
  vstPlugins: string[];
  tone: Tone;
  index: number;
  options: string[];
  gainDraft?: string;
  isPlaying: boolean;
  /** Блокирует строку (например, на время применения изменения тона на хосте). */
  disabled?: boolean;
  onRename: (next: string) => void;
  /** Смена цели тона: путь .nam-модели (NAM) или имя VST3-плагина. */
  onTargetChange: (target: string) => void;
  /** Смена типа тона (NAM ⇄ VST3). */
  onTypeChange: (type: Tone['Type']) => void;
  onGainCommit: (gain: number) => void;
  onGainDraft: (draft: string | undefined) => void;
  onDelete: () => void;
  onTogglePreview: () => void;
  /** Открытие редактора VST-плагина (только для тонов VST3). */
  onOpenEditor?: () => void;
  onInvalidFile: (fileName: string) => void;
}

export const ToneRow: React.FC<ToneRowProps> = ({
  name, models, vstPlugins, tone, index, options, gainDraft, isPlaying, disabled,
  onRename, onTargetChange, onTypeChange, onGainCommit, onGainDraft, onDelete, onTogglePreview, onOpenEditor, onInvalidFile,
}) => {
  const {
    previewTitleNoModel, previewTitleNoPlugin, previewTitleStop, previewTitlePlay,
    gainInputTitle, gainNotAvailableTitle, deleteToneTitle, openVstEditorTitle,
  } = useIntlayer('toneEditor');

  const dragDepth = useRef(0);
  const [drag, setDrag] = useState(false);

  const isNam = tone.Type === 'NAM';
  /** Цель тона: путь .nam-модели или имя VST3-плагина. */
  const target = isNam ? tone.Model : tone.Name;
  const gain = isNam ? (tone.OutputGain ?? GAIN_DEFAULT) : GAIN_DEFAULT;
  const display = gainDraft ?? gain.toFixed(2);
  const draftInvalid =
    gainDraft !== undefined && gainDraft.trim() !== '' &&
    !Number.isFinite(parseFloat(gainDraft.replace(',', '.')));
  /** Для NAM в списке показывается имя файла, для VST3 — имя плагина. */
  const file = isNam ? splitPath(tone.Model).file : tone.Name;

  const applyFile = (path: string) => {
    if (!path) return;
    if (!/\.nam$/i.test(path)) { onInvalidFile(path); return; }
    onTargetChange(path);
  };

  const handleNumChange = (raw: string) => {
    onGainDraft(raw);
    const n = parseFloat(raw.replace(',', '.'));
    if (Number.isFinite(n)) onGainCommit(n);
  };

  const previewTitle = !target
    ? (isNam ? previewTitleNoModel.value : previewTitleNoPlugin.value)
    : isPlaying
      ? previewTitleStop.value + name
      : previewTitlePlay.value + name;

  return (
    <div
      className={`ToneRow ${drag ? 'drop' : ''} ${isPlaying ? 'playing' : ''} ${disabled ? 'disabled' : ''}`}
      inert={disabled}
      style={{ animationDelay: `${Math.min(index, 8) * 35}ms` }}
      onDragEnter={(e) => {
        if (!isNam || !hasFiles(e)) return;
        e.preventDefault();
        dragDepth.current += 1;
        setDrag(true);
      }}
      onDragOver={(e) => {
        if (!isNam || !hasFiles(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }}
      onDragLeave={() => {
        dragDepth.current -= 1;
        if (dragDepth.current <= 0) { dragDepth.current = 0; setDrag(false); }
      }}
      onDrop={(e) => {
        e.preventDefault();
        dragDepth.current = 0;
        setDrag(false);
        if (!isNam) return;
        applyFile(e.dataTransfer.files?.[0].name);
      }}
    >
      <div className="cell-idx">
        {isPlaying ? (
          <span className="eq"><i /><i /><i /></span>
        ) : (
          String(index + 1).padStart(2, '0')
        )}
      </div>

      <div className="cell-type">
        <Select
          selectedOption={tone.Type}
          options={[{ name: 'NAM', value: 'NAM' }, { name: 'VST3', value: 'VST3' }]}
          onChange={(value) => onTypeChange(value)}
        />
      </div>

      <div className="cell-name">
        <Select
          selectedOption={name}
          options={options.map((n) => ({ name: n, value: n }))}
          onChange={(value) => onRename(value)}
        />
      </div>

      <div className="cell-path">
        <Select
          className={target ? '' : 'model-empty'}
          selectedOption={file}
          options={(isNam ? models : vstPlugins).map((n) => ({ name: n, value: n }))}
          onChange={(value) => onTargetChange(value)}
        />
      </div>

      <div className={`cell-gain ${isNam ? '' : 'cell-gain--muted'}`}>
        {isNam ? (
          <>
            <Slider
              className="gain-slider"
              min={GAIN_MIN}
              max={GAIN_MAX}
              step={0.01}
              value={gain}
              style={{ '--gain-fill': `${(gain / GAIN_MAX) * 100}%` } as React.CSSProperties}
              changeValue={(v) => { onGainDraft(undefined); onGainCommit(Number(v)); }}
            />
            <input
              type="text"
              inputMode="decimal"
              autoComplete="off"
              className={`${gain >= 1.75 ? 'gain-num--hot' : ''} ${draftInvalid ? 'gain-num--invalid' : ''}`}
              value={display}
              onChange={(e) => handleNumChange(e.target.value)}
              onFocus={(e) => e.target.select()}
              onBlur={() => onGainDraft(undefined)}
              onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
              title={gainInputTitle.value}
            />
          </>
        ) : (
          <span className="gain-na" title={gainNotAvailableTitle.value}>—</span>
        )}
      </div>

      <div className="cell-act">
        <div className="row-actions">
          <button
            type="button"
            className={`btn--preview ${isPlaying ? 'is-playing' : ''}`}
            onClick={onTogglePreview}
            disabled={!target}
            aria-pressed={isPlaying}
            title={previewTitle}
          >
            {isPlaying ? <IconStop /> : <IconPlay />}
          </button>
          {!isNam && onOpenEditor && (
            <button
              type="button"
              className="btn--editor"
              onClick={onOpenEditor}
              disabled={!target}
              title={openVstEditorTitle.value + name}
            >
              <IconGear />
            </button>
          )}
          <button
            type="button"
            className="btn--delete"
            onClick={onDelete}
            title={deleteToneTitle.value + name}
          >
            <IconTrash />
          </button>
        </div>
      </div>
    </div>
  );
};
