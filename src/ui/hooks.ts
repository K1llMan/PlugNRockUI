import { useEffect } from 'react';

import { savePrefs } from '../core/prefs';
import { clamp } from '../core/util';
import { processSource } from '../core/files';
import { FileAdapters } from '../core/files/adapters';
import type { TauriFile } from '../core/tauri/tauriDragBridge';
import { useApp } from './AppContext';

export function useGlobalInput() {
  const app = useApp();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (app.ui.inputLocked()) { e.preventDefault(); return; }
      const el = e.target as HTMLElement;
      if (el.tagName === 'SELECT' || (el.tagName === 'INPUT' && (el as HTMLInputElement).type !== 'range')) return;
      const k = e.key;
      if (el.tagName === 'INPUT' && k.startsWith('Arrow'))
        return;
      if (app.engine.unlock())
        return;
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [app]);

  useEffect(() => {
    const onWheel = (e: WheelEvent) => {
      if (app.ui.inputLocked()) { e.preventDefault(); return; }
      const t = e.target as HTMLElement;
      if (t.id !== "hw") return;
      e.preventDefault();
      app.state.zoom = clamp(app.state.zoom * (e.deltaY < 0 ? 1.06 : 0.94), 0.55, 3);
      app.ui.set({ zoom: app.state.zoom }); savePrefs(app.state);
    };
    const unlock = () => { app.engine.unlock(); };
    window.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('pointerdown', unlock, true);
    return () => { window.removeEventListener('wheel', onWheel); window.removeEventListener('pointerdown', unlock, true); };
  }, [app]);

  useEffect(() => {
    let depth = 0;
    const has = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');
    const enter = (e: DragEvent) => {
      if (!has(e))
        return;
      e.preventDefault();
      if (app.ui.inputLocked())
        return;
      depth++;
      app.ui.set({ dropActive: true });
    };
    const over = (e: DragEvent) => { if (!has(e)) return; e.preventDefault(); e.dataTransfer!.dropEffect = app.ui.inputLocked() ? 'none' : 'copy'; };
    const leave = (e: DragEvent) => { if (!has(e)) return; if (--depth <= 0) { depth = 0; app.ui.set({ dropActive: false }); } };
    const drop = async (e: DragEvent) => {
      if (!has(e)) return;
      e.preventDefault();
      depth = 0;
      app.ui.set({ dropActive: false });
      if (app.ui.inputLocked()) return;

      if (!e.dataTransfer?.files || e.dataTransfer?.files.length == 0)
        return;

      let processPath;

      // Один элемент
      if (e.dataTransfer?.files.length == 1)
        processPath = (e.dataTransfer?.files[0] as TauriFile).path;
      else {
        // Множество элементов
        const getPath = (fileName: string) => {
          const lastSlashIndex = Math.max(
            fileName.lastIndexOf('/'),
            fileName.lastIndexOf('\\')
          );

          return lastSlashIndex === -1 ? '' : fileName.substring(0, lastSlashIndex);
        }

        const paths = new Set([...e.dataTransfer?.files || []]
          .map((v) => getPath((v as TauriFile).path))
        );

        // Не смогли определить единый путь
        if (paths.size > 1)
          return;

        processPath = paths.values().next().value;
      }

      if (processPath)
        processSource(await FileAdapters.fromTauriPath(processPath), app);
    };

    window.addEventListener('dragenter', enter);
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);

    return () => {
      window.removeEventListener('dragenter', enter); window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave); window.removeEventListener('drop', drop);
    };
  }, [app]);
}