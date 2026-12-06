import { open } from '@tauri-apps/plugin-dialog';
import { getCurrentWindow } from "@tauri-apps/api/window";

import React, { useEffect, useState } from 'react';
import { getLocaleName } from 'intlayer';
import { useIntlayer, useLocale } from 'react-intlayer';

import Options from './Options';
import GuitarOptions from './GuitarOptions';
import { IconClose, IconMaximize, IconMinimize, IconRestore } from "./Icons";

import { setPref } from '../core/prefs';
import { useUi } from '../core/store';
import { Select } from '../components/Select';

import '@/css/TopMenu.css';

import { FileAdapters } from '../core/files/adapters';
import { LOCAL, showSong } from '../core/session';
import { processCDLC } from '../core/files/worker/cdlcWorker';

const appWindow = getCurrentWindow();

export interface TopMenuProps extends React.HTMLAttributes<HTMLDivElement> {
}

function LocaleSelector({ locale }: { locale: string }) {
  const { availableLocales, setLocale } = useLocale();

  return <Select
    className='locale'
    selectedOption={locale}
    onChange={(value) => {
      setLocale(value);
      setPref('locale', value);
    }}
    options={availableLocales.map((localeItem) => {
      return {
        value: localeItem,
        name: getLocaleName(localeItem, localeItem)
      }
    })}
  />
}

export const TopMenu: React.FC<TopMenuProps> = (props) => {
  const { minimize, maximize, close, restore } = useIntlayer("common");

  const [isMaximized, setIsMaximized] = useState(false);

  useEffect(() => {
    // Проверяем начальное состояние и следим за ресайзом окна
    const updateMaximized = async () => {
      setIsMaximized(await appWindow.isMaximized());
    };

    updateMaximized();
    const unlisten = appWindow.onResized(updateMaximized);

    return () => {
      unlisten.then((fn) => fn());
    };
  }, []);

  const s = useUi((x) => x);

  const openFile = async () => {
    const path = await open({
      multiple: false,
      directory: false,
      filters: [
        {
          name: 'Arrangements',
          extensions: [ 'psarc', 'xml', 'feedpak', 'sloppak', 'json']
        }
      ]
    });

    
    if (!path) return;

    const file = await FileAdapters.fromTauriPath(path);
    const song = await processCDLC(file);

    LOCAL.payload = song.payload; 
    LOCAL.cover = song.cover; 
    LOCAL.audio = song.audio; 
    LOCAL.stems = song.stems;
    await showSong();
  }

  return (
    <div className="TopMenu" data-tauri-drag-region>
      <GuitarOptions />

      <div className='rightControls'>
        <div className='lang'>
          <LocaleSelector locale={s.locale} />
        </div>
        <button onClick={openFile}>test</button>
        <Options />
        <div className="titlebar-controls">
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
      </div>
    </div>
  )
}