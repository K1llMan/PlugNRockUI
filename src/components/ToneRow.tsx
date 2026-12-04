import { open } from '@tauri-apps/plugin-dialog';

import { useRef, useState } from "react";
import { useIntlayer } from "react-intlayer";

import { IconFolder, IconPlay, IconStop, IconTrash } from "../ui/Icons";
import { Select } from "./Select";
import { Slider } from "./Slider";

import type { NamModel } from "../core/websocket/transport";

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
  model: NamModel;
  index: number;
  options: string[];
  gainDraft?: string;
  isPlaying: boolean;
  onRename: (next: string) => void;
  onPathChange: (path: string) => void;
  onGainCommit: (gain: number) => void;
  onGainDraft: (draft: string | undefined) => void;
  onDelete: () => void;
  onTogglePreview: () => void;
  onInvalidFile: (fileName: string) => void;
}

export const ToneRow: React.FC<ToneRowProps> = ({
  name, model, index, options, gainDraft, isPlaying,
  onRename, onPathChange, onGainCommit, onGainDraft, onDelete, onTogglePreview, onInvalidFile,
}) => {
  const {
    previewTitleNoModel, previewTitleStop, previewTitlePlay, selectFileDialogTitle,
    filePlaceholder, gainInputTitle, deleteToneTitle,
  } = useIntlayer('toneEditor');

  const dragDepth = useRef(0);
  const [drag, setDrag] = useState(false);

  const gain = model.OutputGain ?? GAIN_DEFAULT;
  const display = gainDraft ?? gain.toFixed(2);
  const draftInvalid =
    gainDraft !== undefined && gainDraft.trim() !== '' &&
    !Number.isFinite(parseFloat(gainDraft.replace(',', '.')));
  const { file, dir } = splitPath(model.Model);

  /** В Electron File.path содержит абсолютный путь; в браузере доступен только имя файла. */
  const openFile = async () => {
    const path = await open({
      multiple: false,
      directory: false,
      filters: [
        {
          name: 'NAM Model',
          extensions: ['nam']
        }
      ]
    });

    // Тут возвращается имя файла вместо полного
    applyFile(path!.split(/[/\\]/).pop() || '');
  }

  const applyFile = (path: string) => {
    if (!path) return;
    if (!/\.nam$/i.test(path)) { onInvalidFile(path); return; }
    onPathChange(path);
  };

  const handleNumChange = (raw: string) => {
    onGainDraft(raw);
    const n = parseFloat(raw.replace(',', '.'));
    if (Number.isFinite(n)) onGainCommit(n);
  };

  const previewTitle = !model.Model
    ? previewTitleNoModel.value
    : isPlaying
      ? previewTitleStop.value + name
      : previewTitlePlay.value + name;

  return (
    <div
      className={`ToneRow ${drag ? 'drop' : ''} ${isPlaying ? 'playing' : ''}`}
      style={{ animationDelay: `${Math.min(index, 8) * 35}ms` }}
      onDragEnter={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        dragDepth.current += 1;
        setDrag(true);
      }}
      onDragOver={(e) => {
        if (!hasFiles(e)) return;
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

      <div className="cell-name">
        <Select
          selectedOption={name}
          options={options.map((n) => ({ name: n, value: n }))}
          onChange={(value) => onRename(value)}
        />
      </div>

      <div className="cell-path">
        <button
          type="button"
          className={`file-btn ${model.Model ? '' : 'file-btn--empty'}`}
          onClick={openFile}
          title={model.Model || selectFileDialogTitle.value}
        >
          <IconFolder />
          {model.Model ? (
            <span className="file-text">
              <span className="file-name">{file}</span>
              {dir && <span className="file-dir">{dir}</span>}
            </span>
          ) : (
            <span className="file-placeholder">{filePlaceholder}</span>
          )}
        </button>
      </div>

      <div className="cell-gain">
        <Slider
          className="gain-slider"
          min={GAIN_MIN}
          max={GAIN_MAX}
          step={0.01}
          value={gain}
          style={{ '--gain-fill': `${(gain / GAIN_MAX) * 100}%` }}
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
      </div>

      <div className="cell-act">
        <div className="row-actions">
          <button
            type="button"
            className={`btn--preview ${isPlaying ? 'is-playing' : ''}`}
            onClick={onTogglePreview}
            disabled={!model.Model}
            aria-pressed={isPlaying}
            title={previewTitle}
          >
            {isPlaying ? <IconStop /> : <IconPlay />}
          </button>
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
