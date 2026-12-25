import { getCurrentWindow } from "@tauri-apps/api/window";

import React, { useEffect, useState } from 'react';
import { getLocaleName } from 'intlayer';
import { useIntlayer, useLocale } from 'react-intlayer';

import Options from './Options';
import GuitarOptions from './GuitarOptions';
import { Search } from "../components/Search";
import { IconClose, IconMaximize, IconMinimize, IconRestore } from "./Icons";
import { Select } from '../components/Select';
import { AppTour } from "../components/AppTour";

import { setPref } from '../core/prefs';
import { useApp, useUi } from './AppContext';

import { extractMetadataBatch } from "../core/files/worker/cdlcWorker";
import { FileAdapters } from "../core/files/adapters";
import { processSource } from "../core/files";
import type { SearchMeta } from "../types";

import '@/css/TopMenu.css';

const appWindow = getCurrentWindow();

export interface TopMenuProps extends React.HTMLAttributes<HTMLDivElement> {
}

function LocaleSelector({ locale }: { locale: string }) {
  const app = useApp();
  const { availableLocales, setLocale } = useLocale();

  return <Select
    className='locale'
    selectedOption={locale}
    onChange={(value) => {
      setLocale(value);
      setPref(app.state, 'locale', value, app);
    }}
    options={availableLocales.map((localeItem) => {
      return {
        value: localeItem,
        name: getLocaleName(localeItem, localeItem)
      }
    })}
  />
}

function TitleBarControls() {
  const { minimize, maximize, close, restore } = useIntlayer("common");
  const [isMaximized, setIsMaximized] = useState(false);
  const [isFull, setIsFull] = useState(false);

  useEffect(() => {
    appWindow.isFullscreen().then(setIsFull);

    // Проверяем начальное состояние и следим за ресайзом окна
    const updateMaximized = async () => {
      setIsMaximized(await appWindow.isMaximized());
    };

    updateMaximized();
    const unlisten = appWindow.onResized(async () => {
      updateMaximized();
      setIsFull(await appWindow.isFullscreen());
    });

    return () => {
      unlisten.then((fn) => fn());
    };
  }, []);

  const appWindow = getCurrentWindow();

  if (isFull)
    return <></>;

  return <div className="titlebar-controls">
    <button
      type="button"
      className="titlebar-button"
      onClick={() => appWindow.minimize()}
      title={minimize}
    >
      <IconMinimize />
    </button>

    <button
      type="button"
      className="titlebar-button"
      onClick={() => appWindow.toggleMaximize()}
      title={isMaximized ? restore : maximize}
    >
      {isMaximized ? <IconRestore /> : <IconMaximize />}
    </button>
    <button
      type="button"
      className="titlebar-button close"
      onClick={() => appWindow.close()}
      title={close}
    >
      <IconClose />
    </button>
  </div>
}

export const TopMenu: React.FC<TopMenuProps> = () => {
  const app = useApp();

  const s = useUi((x) => x);

  return (
    <div className="TopMenu" data-tauri-drag-region>
      <GuitarOptions />
      <Search
        show={s.searchOpen}
        player={app.previewPlayer}
        initialDirs={app.tauri.Settings?.songsPaths || []}
        db={app.tauri.DB}
        onShowChange={(show) => app.ui.set({ searchOpen: show })}
        onChangeDirs={async (d) => {
          if (app.tauri.Settings) {
            app.tauri.Settings.songsPaths = d;
            await app.tauri.saveSettings()
              .catch((err) => console.warn('Не удалось сохранить настройки:', err));
          }
        }}
        onUpdate={async (p) => {
          // Буфер инкрементального сохранения: не дёргаем invoke на каждый файл,
          // а сбрасываем пачкой раз в EXTRACT_FLUSH_MS или по завершении.
          const EXTRACT_FLUSH_MS = 500;
          const buffer: SearchMeta[] = [];
          let flushTimer: ReturnType<typeof setTimeout> | null = null;
          const flush = () => {
            flushTimer = null;
            if (buffer.length === 0) return;
            const batch = buffer.splice(0, buffer.length);
            app.tauri.DB.saveSearchSongs(batch)
              .catch((err) => console.warn('Не удалось сохранить метаданные поиска:', err));
          };
          const scheduleFlush = () => {
            flushTimer ??= setTimeout(flush, EXTRACT_FLUSH_MS);
          };
          try {
            await extractMetadataBatch(await FileAdapters.fromTauriPath(p), {
              onProgress: (done, total) => app.ui.set({ extractProgress: { done, total } }),
              onItem: (metadata) => {
                buffer.push(metadata);
                scheduleFlush();
              },
            });
          } finally {
            if (flushTimer) clearTimeout(flushTimer);
            flush();
            app.ui.set({ extractProgress: null });
          }
        }}
        onSelectSong={async (s) => await processSource(await FileAdapters.fromTauriPath(s.path), app)}
      />
      <div className='rightControls'>
        <div className='lang'>
          <LocaleSelector locale={s.locale} />
        </div>
        <div className="buttons">
          <AppTour />
          <Options />
        </div>
        <TitleBarControls />
      </div>
    </div>
  )
}