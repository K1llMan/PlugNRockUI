import { createRoot } from 'react-dom/client';
import { IntlayerProvider } from 'react-intlayer';

import { getStorageItem } from './core/prefs';
import { ShortcutsProvider } from './components/ShortcutsContext';
import App from './App';

import { commands } from './core/commands';

import './css/styles.css';
import type { LocalesValues } from 'intlayer';

const savedLocale = getStorageItem().locale as LocalesValues;

createRoot(document.getElementById('root')!).render(
    <ShortcutsProvider initialCommands={commands}>
        <IntlayerProvider locale={savedLocale}>
            <App />
        </IntlayerProvider>
    </ShortcutsProvider>
);