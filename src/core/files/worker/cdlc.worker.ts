import { Buffer } from 'buffer';

import type { LoadedSong } from '../../../types';
import { CDLCProcessor } from '../CDLCProcessor';
import { clearRegisteredBlobs, collectRegisteredBlobs, installWorkerBlobRegistry } from './blobRegistry';
import { MainIoBridge, WorkerProxySource } from './ProxySource';
import type { ClientMessage, ProcessRequest, WorkerSongResult } from './protocol';

/**
 * Минимальный тип области воркера: в tsconfig проекта подключена только
 * DOM-библиотека, поэтому DedicatedWorkerGlobalScope недоступен.
 */
interface WorkerScope {
  onmessage: ((ev: MessageEvent) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
}

const scope = self as unknown as WorkerScope;

// ww2ogg-ts использует глобальный Buffer (в основном потоке его полифиллит
// main.tsx); в воркере нет window, поэтому выставляем его на globalThis.
(globalThis as { Buffer?: unknown }).Buffer ??= Buffer;

// Подменяем URL.createObjectURL внутри воркера на реестр Blob-ов:
// процессор получает placeholder-URL, а основной поток превращает их
// в настоящие object URL (см. cdlcWorker.ts).
installWorkerBlobRegistry();

let activeBridge: MainIoBridge | null = null;
let queue: Promise<void> = Promise.resolve();

async function runProcess(msg: ProcessRequest): Promise<void> {
  const bridge = new MainIoBridge(msg.id, (message) => scope.postMessage(message));
  activeBridge = bridge;
  const root = new WorkerProxySource(msg.root, bridge);

  try {
    console.log(await CDLCProcessor.extractMetadataBatch([root]));

    const song: LoadedSong = await CDLCProcessor.process(root);
    const result: WorkerSongResult = {
      payload: song.payload,
      cover: song.cover,
      audio: song.audio,
      stems: song.stems,
      blobs: collectRegisteredBlobs(),
    };
    scope.postMessage({ type: 'result', id: msg.id, ok: true, song: result });
  } catch (err) {
    scope.postMessage({
      type: 'result',
      id: msg.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  } finally {
    clearRegisteredBlobs();
    activeBridge = null;
  }
}

scope.onmessage = (ev: MessageEvent) => {
  const msg = ev.data as ClientMessage | undefined;
  if (!msg || typeof msg !== 'object') return;

  if (msg.type === 'ioResult') {
    activeBridge?.handleResult(msg);
    return;
  }

  if (msg.type === 'process') {
    // Задачи выполняются последовательно: IO-мост привязан к одной задаче,
    // а параллельный парсинг внутри одного воркера выигрыша не даёт.
    queue = queue.catch(() => undefined).then(() => runProcess(msg));
  }
};