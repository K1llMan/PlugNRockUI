import { createContext, useContext, useSyncExternalStore, type ReactNode } from 'react';
import type { App } from '../core/app';
import type { UiState } from '../core/store';

const AppContext = createContext<App | null>(null);

/** Provides the composition root (App) to the component tree. */
export function AppProvider({ app, children }: { app: App; children: ReactNode }) {
  return <AppContext.Provider value={app}>{children}</AppContext.Provider>;
}

/** Returns the composition root; must be used inside <AppProvider>. */
export function useApp(): App {
  const app = useContext(AppContext);
  if (!app) throw new Error('useApp: нет AppProvider над деревом компонентов');
  return app;
}

/** Subscription to the UI store (an analogue of the former useUi from core/store). */
export function useUi<T>(sel: (s: UiState) => T): T {
  const { ui } = useApp();
  return useSyncExternalStore(ui.sub, () => sel(ui.get()), () => sel(ui.get()));
}