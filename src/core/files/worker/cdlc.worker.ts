import { Buffer } from 'buffer';

import type { LoadedSong } from '../../../types';
import { CDLCProcessor } from '../CDLCProcessor';
import { clearRegisteredBlobs, collectRegisteredBlobs, installWorkerBlobRegistry } from './blobRegistry';
import { MainIoBridge, WorkerProxySource } from './ProxySource';
import type { ClientMessage, ExtractMetadataRequest, PreviewRequest, ProcessRequest, WorkerSongResult } from './protocol';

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



/**
 * Очищает результат extractMetadataBatch от несериализуемых полей (например,
 * экземпляров WorkerProxySource с замыканием bridge.postMessage и методами),
 * заменяя их на чистый NodeMeta / DTO перед отправкой через postMessage.
 */
function sanitizeMetadata<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeMetadata(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    if (value instanceof WorkerProxySource) {
      return {
        name: value.name,
        fullPath: value.fullPath,
        isFile: value.isFile,
        isDirectory: value.isDirectory,
      } as unknown as T;
    }
    if (value instanceof Map) {
      const cleanMap = new Map();
      for (const [k, v] of value.entries()) {
        cleanMap.set(sanitizeMetadata(k), sanitizeMetadata(v));
      }
      return cleanMap as unknown as T;
    }
    if (value instanceof Set) {
      const cleanSet = new Set();
      for (const v of value.values()) {
        cleanSet.add(sanitizeMetadata(v));
      }
      return cleanSet as unknown as T;
    }
    if (
      value instanceof ArrayBuffer ||
      ArrayBuffer.isView(value) ||
      value instanceof Blob ||
      value instanceof Date ||
      value instanceof RegExp
    ) {
      return value;
    }

    const cleanObj: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value)) {
      if (typeof val !== 'function') {
        cleanObj[key] = sanitizeMetadata(val);
      }
    }
    return cleanObj as T;
  }
  return value;
}

async function runProcess(msg: ProcessRequest): Promise<void> {
  const bridge = new MainIoBridge(msg.id, (message) => scope.postMessage(message));
  activeBridge = bridge;
  const root = new WorkerProxySource(msg.root, bridge);

  try {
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

/** Минимальный интервал отправки сообщений прогресса в основной поток (мс). */
const PROGRESS_THROTTLE_MS = 100;

async function runExtractMetadata(msg: ExtractMetadataRequest): Promise<void> {
  const bridge = new MainIoBridge(msg.id, (message) => scope.postMessage(message));
  activeBridge = bridge;
  const root = new WorkerProxySource(msg.root, bridge);

  let lastProgressAt = 0;
  try {
    // collectProcessableSources рекурсивно обходит директории сам, поэтому
    // передаём корень как есть: пред-развёрнутый список дал бы дубли файлов.
    const rawMetadata = await CDLCProcessor.extractMetadataBatch([root], {
      onProgress: (done, total) => {
        const now = Date.now();
        // Финальный отчёт (done === total) отправляем всегда, остальные троттлим.
        if (done !== total && now - lastProgressAt < PROGRESS_THROTTLE_MS) return;
        lastProgressAt = now;
        scope.postMessage({ type: 'metadataProgress', id: msg.id, done, total });
      },
      onItem: (item) => {
        scope.postMessage({
          type: 'metadataItem',
          id: msg.id,
          metadata: sanitizeMetadata(item.metadata),
        });
      },
    });
    const metadata = sanitizeMetadata(rawMetadata);
    scope.postMessage({ type: 'metadataResult', id: msg.id, ok: true, metadata });
  } catch (err) {
    scope.postMessage({
      type: 'metadataResult',
      id: msg.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  } finally {
    activeBridge = null;
  }
}

async function runPreview(msg: PreviewRequest): Promise<void> {
  const bridge = new MainIoBridge(msg.id, (message) => scope.postMessage(message));
  activeBridge = bridge;
  const root = new WorkerProxySource(msg.root, bridge);

  try {
    const blob = await CDLCProcessor.loadPreview(root);
    scope.postMessage({ type: 'previewResult', id: msg.id, ok: true, blob });
  } catch (err) {
    scope.postMessage({
      type: 'previewResult',
      id: msg.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  } finally {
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
    return;
  }

  if (msg.type === 'extractMetadata') {
    queue = queue.catch(() => undefined).then(() => runExtractMetadata(msg));
    return;
  }

  if (msg.type === 'preview') {
    queue = queue.catch(() => undefined).then(() => runPreview(msg));
  }
};
