import { open } from '@tauri-apps/plugin-dialog';

import React, { useEffect, useRef, useState } from 'react';
import { useIntlayer } from 'react-intlayer';

import { IconChevronDown, IconPlus, IconRestart, IconTrash } from '../ui/Icons';
import { combineClassNames } from '../core/util';
import { hasFiles } from './ToneRow';

import '@/css/DirList.css';

export interface DirListProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'onChange'> {
  /** Контролируемый список путей */
  paths: string[];
  /** Заголовок кнопки действия в записи меню */
  itemActionTitle?: string;
  /** Заголовок основной кнопки */
  applyAllTitle?: string;
  /** Изменение списка при добавлении/удалении */
  onChange?: (paths: string[]) => void;
  /** Обработчик конкретного пути (кнопка в записи меню) */
  onItemAction?: (path: string, index: number) => Promise<void>;
  /** Общий обработчик (основная кнопка): получает весь список.
      Если не задан — компонент в цикле вызывает onItemAction для каждого пути. */
  onApplyAll?: (paths: string[]) => Promise<void>;
}

/** Задержка перед закрытием меню при уходе курсора (мс) */
const MENU_CLOSE_DELAY = 250;

export const DirList: React.FC<DirListProps> = ({
  paths, onChange, onItemAction, onApplyAll, itemActionTitle, applyAllTitle,
  className, style, ...props
}) => {
  const { applyAllBtn, menuTitle, addBtn, addTitle, deleteTitle } = useIntlayer('dirList');

  const dragDepth = useRef(0);
  const [drag, setDrag] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuWrap = useRef<HTMLDivElement>(null);
  const closeTimer = useRef<number | null>(null);

  const clearCloseTimer = () => {
    if (closeTimer.current !== null) { window.clearTimeout(closeTimer.current); closeTimer.current = null; }
  };
  const openMenu = () => { clearCloseTimer(); setMenuOpen(true); };
  /** Закрытие с задержкой, чтобы курсор успел попасть в меню */
  const scheduleClose = () => {
    clearCloseTimer();
    closeTimer.current = window.setTimeout(() => setMenuOpen(false), MENU_CLOSE_DELAY);
  };

  useEffect(() => () => {
    if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
  }, []);

  // Закрытие по клику вне меню и по Escape
  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!menuWrap.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  /** Добавляет пути, пропуская пустые и уже существующие */
  const addPaths = (list: string[]) => {
    const fresh = list.filter((p) => p && !paths.includes(p));
    if (!fresh.length) return;
    onChange?.([...paths, ...fresh]);
  };

  /** Выбор директорий через нативный диалог Tauri (последний пункт меню) */
  const pickDirectory = async () => {
    const selected = await open({ directory: true, multiple: true });
    if (!selected) return;
    addPaths(Array.isArray(selected) ? selected : [selected]);
  };

  const removeAt = (index: number) => {
    onChange?.(paths.filter((_, i) => i !== index));
  };

  /** Основная кнопка: весь список целиком либо цикл по onItemAction */
  const applyAll = () => {
    if (!paths.length) return;
    if (onApplyAll) onApplyAll(paths);
    else if (onItemAction) paths.forEach((p, i) => onItemAction(p, i));
  };

  return (
    <div
      className={combineClassNames(['DirList', drag ? 'drop' : '', className || ''])}
      style={style}
      {...props}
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
        if (!hasFiles(e)) return;
        e.preventDefault();
        // Чтобы глобальный обработчик «броска песни» (useGlobalInput) не сработал
        e.stopPropagation();
        dragDepth.current = 0;
        setDrag(false);

        const dt = e.dataTransfer;
        if (!dt) return;

        // Только директории: мост Tauri отдаёт записи с абсолютными путями
        const dirs: string[] = [];
        const files = dt.files;
        for (let i = 0; i < files.length; i++) {
          const entry = dt.items?.[i]?.webkitGetAsEntry?.();
          if (entry?.isDirectory && entry.fullPath) dirs.push(entry.fullPath);
        }
        addPaths(dirs);
      }}
    >
      <div className="toolbar">
        <button
          type="button"
          className="btn--main"
          onClick={applyAll}
          disabled={!paths.length || (!onApplyAll && !onItemAction)}
          title={applyAllTitle ?? applyAllBtn}
        >
          <IconRestart />
        </button>

        <div
          ref={menuWrap}
          className="menu-wrap"
          onMouseEnter={openMenu}
          onMouseLeave={scheduleClose}
        >
          <button
            type="button"
            className={combineClassNames(['btn--arrow', menuOpen ? 'on' : ''])}
            title={menuTitle}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => (menuOpen ? setMenuOpen(false) : openMenu())}
          >
            <IconChevronDown />
          </button>

          {menuOpen && (
            <div className="menu" role="menu">
              <div className='container'>
                {paths.map((p, i) => (
                  <div className="menu-item" key={p} role="menuitem">
                    <span className="path" title={p}>{p}</span>
                    {onItemAction && (
                      <button
                        type="button"
                        className="btn--action"
                        title={itemActionTitle}
                        onClick={() => onItemAction(p, i)}
                      >
                        <IconRestart />
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn--delete"
                      title={deleteTitle}
                      onClick={() => removeAt(i)}
                    >
                      <IconTrash />
                    </button>
                  </div>
                ))}
              </div>
              <button
                type="button"
                className="menu-add"
                role="menuitem"
                title={addTitle}
                onClick={pickDirectory}
              >
                <IconPlus />{addBtn}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};