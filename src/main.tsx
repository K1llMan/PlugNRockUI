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

import './css/styles.css';

const savedLocale = getStorageItem().locale as LocalesValues || Locales.RUSSIAN_RUSSIA;

function Commands() {
    const commandTitles = useIntlayer('commands');
    const commands = useMemo(() => getCommands(commandTitles), [commandTitles]);

    return <ShortcutsProvider initialCommands={commands}>
        <App />
    </ShortcutsProvider>
}

function Root() {
    return <IntlayerProvider locale={savedLocale}>
        <Commands />
    </IntlayerProvider>
}

createRoot(document.getElementById('root')!).render(<Root />);