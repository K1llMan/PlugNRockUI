import { Buffer } from 'buffer';
window.Buffer = window.Buffer || Buffer;

import { useMemo } from 'react';
import { createRoot } from 'react-dom/client';
import { IntlayerProvider, useIntlayer } from 'react-intlayer';
import { Locales, type LocalesValues } from 'intlayer';

import { getStorageItem } from './core/prefs';
import { ShortcutsProvider } from './components/ShortcutsContext';
import App from './App';

import { getCommands } from './core/commands';
import { createApp } from './core/app';
import { AppProvider, useApp } from './ui/AppContext';

import './css/styles.css';

const savedLocale = getStorageItem().locale as LocalesValues || Locales.RUSSIAN_RUSSIA;

function Commands() {
    const commandTitles = useIntlayer('commands');
    const app = useApp();
    const commands = useMemo(() => getCommands(commandTitles, app), [commandTitles, app]);

    return <ShortcutsProvider initialCommands={commands}>
        <App />
    </ShortcutsProvider>
}

function Root() {
    const app = useMemo(() => createApp(), []);
    return <AppProvider app={app}>
      <IntlayerProvider locale={savedLocale}>
        <Commands />
      </IntlayerProvider>
    </AppProvider>
}

createRoot(document.getElementById('root')!).render(<Root />);