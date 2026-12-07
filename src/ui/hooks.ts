import { useEffect } from 'react';

import { STATE } from '../core/state';
import { ui, inputLocked } from '../core/store';
import { unlockAudio } from '../core/audio';
import { savePrefs } from '../core/prefs';
import { clamp } from '../core/util';
import { processSource } from '../core/files';
import { FileAdapters } from '../core/files/adapters';
import type { TauriFile } from '../core/tauri/tauriDragBridge';

export function useGlobalInput() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (inputLocked()) { e.preventDefault(); return; }
      const el = e.target as HTMLElement;
      if (el.tagName === 'SELECT' || (el.tagName === 'INPUT' && (el as HTMLInputElement).type !== 'range')) return;
      const k = e.key;
      if (el.tagName === 'INPUT' && k.startsWith('Arrow'))
        return;
      if (unlockAudio())
        return;
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    const onWheel = (e: WheelEvent) => {
      if (inputLocked()) { e.preventDefault(); return; }
      const t = e.target as HTMLElement;
      if (!t.closest?.('.chart')) return;
      e.preventDefault();
      STATE.zoom = clamp(STATE.zoom * (e.deltaY < 0 ? 1.06 : 0.94), 0.55, 3);
      ui.set({ zoom: STATE.zoom }); savePrefs();
    };
    const unlock = () => { unlockAudio(); };
    window.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('pointerdown', unlock, true);
    return () => { window.removeEventListener('wheel', onWheel); window.removeEventListener('pointerdown', unlock, true); };
  }, []);

  useEffect(() => {
    let depth = 0;
    const has = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');
    const enter = (e: DragEvent) => {
      if (!has(e))
        return;
      e.preventDefault();
      if (inputLocked())
        return;
      depth++;
      ui.set({ dropActive: true });
    };
    const over = (e: DragEvent) => { if (!has(e)) return; e.preventDefault(); e.dataTransfer!.dropEffect = inputLocked() ? 'none' : 'copy'; };
    const leave = (e: DragEvent) => { if (!has(e)) return; if (--depth <= 0) { depth = 0; ui.set({ dropActive: false }); } };
    const drop = async (e: DragEvent) => {
      if (!has(e)) return;
      e.preventDefault();
      depth = 0;
      ui.set({ dropActive: false });
      if (inputLocked()) return;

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
        processSource(await FileAdapters.fromTauriPath(processPath));
    };

    window.addEventListener('dragenter', enter);
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);

    return () => {
      window.removeEventListener('dragenter', enter); window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave); window.removeEventListener('drop', drop);
    };
  }, []);
}