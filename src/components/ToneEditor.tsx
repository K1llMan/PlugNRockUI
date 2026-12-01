import React, { useState, useRef } from 'react';

import '@/css/ToneEditor.css';

export interface ToneConfig {
  ModelPath: string;
  OutputGain?: number;
}

export type ToneMap = Record<string, ToneConfig>;

interface ToneEditorProps {
  value: ToneMap;
  onChange: (updatedTones: ToneMap) => void;
}

export const ToneEditor: React.FC<ToneEditorProps> = ({ value, onChange }) => {
  const [newName, setNewName] = useState('');
  const [newPath, setNewPath] = useState('');
  const [newGain, setNewGain] = useState<string>('');
  const [statusMessage, setStatusMessage] = useState<{ text: string; isError: boolean } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Экспорт в JSON
  const handleExport = () => {
    const jsonString = JSON.stringify(value, null, 2);
    const blob = new Blob([jsonString], { type: 'application/json' });
    const url = URL.createObjectURL(blob);

    const link = document.createElement('a');
    link.href = url;
    link.download = 'nam-tones.json';
    link.click();

    URL.revokeObjectURL(url);
    setStatusMessage({ text: 'Конфигурация экспортирована в nam-tones.json', isError: false });
  };

  // Импорт из JSON
  const handleImportClick = () => {
    fileInputRef.current?.click();
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const parsed = JSON.parse(event.target?.result as string);

        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
          throw new Error('Некорректный формат: ожидается JSON-объект.');
        }

        const validated: ToneMap = {};
        for (const [key, val] of Object.entries(parsed)) {
          const item = val as Record<string, unknown>;
          if (typeof item !== 'object' || typeof item.ModelPath !== 'string') {
            throw new Error(`Ошибка в пресете "${key}": отсутствует строковое поле ModelPath.`);
          }
          validated[key] = {
            ModelPath: item.ModelPath,
            ...(typeof item.OutputGain === 'number' ? { OutputGain: item.OutputGain } : {}),
          };
        }

        onChange(validated);
        setStatusMessage({ text: `Успешно загружено пресетов: ${Object.keys(validated).length}`, isError: false });
      } catch (err) {
        setStatusMessage({
          text: err instanceof Error ? err.message : 'Ошибка чтения JSON-файла',
          isError: true,
        });
      } finally {
        e.target.value = '';
      }
    };
    reader.readAsText(file);
  };

  // Добавление нового тона
  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = newName.trim();

    if (!trimmedName) {
      setStatusMessage({ text: 'Укажите название тона (например, Lead или Crunch)', isError: true });
      return;
    }
    if (value[trimmedName]) {
      setStatusMessage({ text: `Тон "${trimmedName}" уже существует`, isError: true });
      return;
    }
    if (!newPath.trim()) {
      setStatusMessage({ text: 'Укажите путь к файлу .nam', isError: true });
      return;
    }

    const newTone: ToneConfig = { ModelPath: newPath.trim() };
    if (newGain !== '' && !isNaN(Number(newGain))) {
      newTone.OutputGain = Number(newGain);
    }

    onChange({ ...value, [trimmedName]: newTone });
    setNewName('');
    setNewPath('');
    setNewGain('');
    setStatusMessage(null);
  };

  const handleDelete = (toneName: string) => {
    const updated = { ...value };
    delete updated[toneName];
    onChange(updated);
  };

  const handlePathChange = (toneName: string, path: string) => {
    onChange({
      ...value,
      [toneName]: { ...value[toneName], ModelPath: path },
    });
  };

  const handleGainChange = (toneName: string, gainStr: string) => {
    const currentTone = { ...value[toneName] };
    if (gainStr === '') {
      delete currentTone.OutputGain;
    } else {
      const parsed = parseFloat(gainStr);
      if (!isNaN(parsed)) currentTone.OutputGain = parsed;
    }
    onChange({ ...value, [toneName]: currentTone });
  };

  const handleRename = (oldName: string, nextName: string) => {
    const trimmed = nextName.trim();
    if (!trimmed || trimmed === oldName || value[trimmed]) return;

    const updated: ToneMap = {};
    Object.keys(value).forEach((key) => {
      updated[key === oldName ? trimmed : key] = value[key];
    });
    onChange(updated);
  };

  return (
    <div className="ToneEditor">
      <div className="header">
        <div className="toolbar">
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            onChange={handleFileChange}
            className="hidden-input"
          />
          <button
            type="button"
            onClick={handleImportClick}
            className="btn--tonal"
          >
            Импорт JSON
          </button>
          <button
            type="button"
            onClick={handleExport}
            className="btn--outlined"
          >
            Экспорт JSON
          </button>
        </div>
      </div>

      {statusMessage && (
        <div
          className={`banner ${statusMessage.isError ? 'banner--error' : ''
            }`}
        >
          <span>{statusMessage.text}</span>
          <button
            type="button"
            onClick={() => setStatusMessage(null)}
            className="banner-close"
            aria-label="Закрыть"
          >
            ✕
          </button>
        </div>
      )}

      <div className='container'>
        <div className="list">
          {Object.entries(value).map(([name, config]) => (
            <div key={name} className="card">
              <div className="field">
                <label>Название</label>
                <input
                  type="text"
                  defaultValue={name}
                  onBlur={(e) => handleRename(name, e.target.value)}
                  className="input input--bold"
                />
              </div>

              <div className="field">
                <label>Путь к модели (.nam)</label>
                <input
                  type="text"
                  value={config.ModelPath}
                  onChange={(e) => handlePathChange(name, e.target.value)}
                  placeholder="c:/2/nam/model.nam"
                  className="input"
                />
              </div>

              <div className="field">
                <label>OutputGain</label>
                <input
                  type="number"
                  step="0.1"
                  value={config.OutputGain ?? ''}
                  onChange={(e) => handleGainChange(name, e.target.value)}
                  placeholder="По умолч."
                  className="input"
                />
              </div>

              <button
                type="button"
                onClick={() => handleDelete(name)}
                className="btn--delete"
                title="Удалить пресет"
              >
                Удалить
              </button>
            </div>
          ))}

          <form onSubmit={handleAdd} className="add-card">
            <div className="add-header">Добавить новый тон</div>
            <div className="add-grid">
              <input
                type="text"
                placeholder="Имя (напр. Lead)"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                className="input"
              />
              <input
                type="text"
                placeholder="Путь к .nam файлу"
                value={newPath}
                onChange={(e) => setNewPath(e.target.value)}
                className="input"
              />
              <input
                type="number"
                step="0.1"
                placeholder="Gain (опц.)"
                value={newGain}
                onChange={(e) => setNewGain(e.target.value)}
                className="input"
              />
              <button type="submit" className="btn--filled">
                + Добавить
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
