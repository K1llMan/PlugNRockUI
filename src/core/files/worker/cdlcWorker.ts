import type { LoadedSong } from '../../../types';
import type { IFileSource } from '../interfaces';
import { CDLCProcessor } from '../CDLCProcessor';
import CdlcWorker from './cdlc.worker?worker&inline';
import type {
  BatchMetadataResult,
  ExtractMetadataResultMessage,
  IoRequest,
  NodeMeta,
  PreviewResultMessage,
  ProcessResultMessage,
  WorkerMessage,
  WorkerSongResult,
} from './protocol';

interface Job<T = unknown> {
  resolve: (value: T) => void;
  reject: (error: Error) => void;
  /** Все источники, встреченные в ходе задачи, по fullPath (для IO-запросов воркера). */
  sources: Map<string, IFileSource>;
  /** Промежуточный прогресс extractMetadataBatch (готово / всего). */
  onProgress?: (done: number, total: number) => void;
  /** Промежуточный результат extractMetadataBatch: метаданные одной песни. */
  onItem?: (metadata: BatchMetadataResult['items'][number]['metadata']) => void;
}

/** Хуки хода выполнения extractMetadataBatch. */
export interface ExtractMetadataHooks {
  /** Вызывается по мере обработки: готово / всего к обработке. */
  onProgress?: (done: number, total: number) => void;
  /** Вызывается сразу после извлечения метаданных каждой песни. */
  onItem?: (metadata: BatchMetadataResult['items'][number]['metadata']) => void;
}

/** Ошибка обработки CDLCProcessor: повторять её в основном потоке бессмысленно. */
class ProcessingError extends Error {}

let worker: Worker | null = null;
let seq = 0;
const jobs = new Map<number, Job<any>>();

const metaOf = (source: IFileSource): NodeMeta => ({
  name: source.name,
  fullPath: source.fullPath,
  isFile: source.isFile,
  isDirectory: source.isDirectory,
});

const errorMessage = (err: unknown): string =>
  err instanceof Error ? err.message : String(err);

function failJobs(error: Error): void {
  for (const job of jobs.values()) job.reject(error);
  jobs.clear();
}

function spawn(): Worker {
  if (worker) return worker;

  const w = new CdlcWorker();
  w.onmessage = (ev: MessageEvent) => {
    const msg = ev.data as WorkerMessage | undefined;
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'io') void handleIo(w, msg);
    else if (msg.type === 'result') handleResult(msg);
    else if (msg.type === 'metadataResult') handleMetadataResult(msg);
    else if (msg.type === 'metadataProgress') jobs.get(msg.id)?.onProgress?.(msg.done, msg.total);
    else if (msg.type === 'metadataItem') jobs.get(msg.id)?.onItem?.(msg.metadata);
    else if (msg.type === 'previewResult') handlePreviewResult(msg);
  };
  w.onerror = (ev: ErrorEvent) => {
    ev.preventDefault?.();
    failJobs(new Error(ev.message || 'the CDLC worker stopped'));
    try { w.terminate(); } catch { /* уже мёртв */ }
    worker = null;
  };
  worker = w;
  return w;
}

async function handleIo(w: Worker, msg: IoRequest): Promise<void> {
  const job = jobs.get(msg.jobId);
  const source = job?.sources.get(msg.path);

  const reply = (payload: Record<string, unknown>, transfer: Transferable[] = []): void => {
    w.postMessage({ type: 'ioResult', id: msg.id, op: msg.op, ...payload }, transfer);
  };

  if (!job || !source) {
    reply({ ok: false, error: `unknown path in the worker job: ${msg.path}` });
    return;
  }

  try {
    switch (msg.op) {
      case 'readBytes': {
        const bytes = await source.readBytes();
        // Если вью занимает весь буфер — передаём его без копирования,
        // иначе отправляем копию точного размера.
        const clean = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength;
        const buffer: ArrayBuffer = clean
          ? (bytes.buffer as ArrayBuffer)
          : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        reply({ ok: true, buffer }, clean ? [buffer] : []);
        return;
      }
      case 'readText':
        reply({ ok: true, text: await source.readText() });
        return;
      case 'stat':
        reply({ ok: true, stat: await source.stat() });
        return;
      case 'readDir': {
        const children = await source.readDirectory();
        const metas = children.map((child) => {
          job.sources.set(child.fullPath, child);
          return metaOf(child);
        });
        reply({ ok: true, children: metas });
        return;
      }
    }
  } catch (err) {
    reply({ ok: false, error: errorMessage(err) });
  }
}

function handleResult(msg: ProcessResultMessage): void {
  const job = jobs.get(msg.id);
  if (!job) return;
  jobs.delete(msg.id);

  if (!msg.ok || !msg.song) {
    // Ошибка именно обработки — основной поток повторил бы её с тем же результатом.
    job.reject(new ProcessingError(msg.error || 'CDLC processing failed'));
    return;
  }

  try {
    job.resolve(materializeSong(msg.song));
  } catch (err) {
    job.reject(err instanceof Error ? err : new Error(String(err)));
  }
}

function handleMetadataResult(msg: ExtractMetadataResultMessage): void {
  const job = jobs.get(msg.id);
  if (!job) return;
  jobs.delete(msg.id);

  if (!msg.ok || !msg.metadata) {
    job.reject(new ProcessingError(msg.error || 'CDLC metadata extraction failed'));
    return;
  }

  job.resolve(msg.metadata);
}

function handlePreviewResult(msg: PreviewResultMessage): void {
  const job = jobs.get(msg.id);
  if (!job) return;
  jobs.delete(msg.id);

  if (!msg.ok) {
    // Ошибка именно загрузки превью — повторять её в основном потоке бессмысленно.
    job.reject(new ProcessingError(msg.error || 'CDLC preview loading failed'));
    return;
  }

  job.resolve(msg.blob ?? null);
}

/** Заменяет placeholder-URL воркера (cdlc-blob://worker/N) на настоящие object URL. */
function materializeSong(song: WorkerSongResult): LoadedSong {
  let cover = song.cover;
  for (const { url, blob } of song.blobs) {
    cover = cover.split(url).join(URL.createObjectURL(blob));
  }
  return { payload: song.payload, cover, audio: song.audio, stems: song.stems };
}



/**
 * Запускает CDLCProcessor.process в фоновом воркере.
 * Если воркер недоступен или упал — обрабатывает в основном потоке
 * (тот же паттерн, что openLocal/openSet в core/files.ts). Ошибки самой
 * обработки (ProcessingError) не ретраятся.
 */
export function processCDLC(source: IFileSource): Promise<LoadedSong> {
  let w: Worker;
  try {
    w = spawn();
  } catch (err) {
    return fallback(source, err);
  }

  const id = ++seq;
  return new Promise<LoadedSong>((resolve, reject) => {
    jobs.set(id, { resolve, reject, sources: new Map([[source.fullPath, source]]) });
    try {
      w.postMessage({ type: 'process', id, root: metaOf(source) });
    } catch (err) {
      jobs.delete(id);
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  }).catch((err: unknown) => {
    if (err instanceof ProcessingError) throw err;
    return fallback(source, err);
  });
}

async function fallback(source: IFileSource, cause: unknown): Promise<LoadedSong> {
  console.warn('CDLC worker failed, processing in the page:', cause);
  return CDLCProcessor.process(source);
}

/**
 * Загружает аудио-превью источника в фоновом воркере (тот же паттерн,
 * что processCDLC: при падении воркера — загрузка в основном потоке).
 * Возвращает null, если превью нет или загрузить его не удалось.
 */
export function loadPreview(source: IFileSource): Promise<Blob | null> {
  let w: Worker;
  try {
    w = spawn();
  } catch (err) {
    return fallbackPreview(source, err);
  }

  const id = ++seq;
  return new Promise<Blob | null>((resolve, reject) => {
    jobs.set(id, { resolve, reject, sources: new Map([[source.fullPath, source]]) });
    try {
      w.postMessage({ type: 'preview', id, root: metaOf(source) });
    } catch (err) {
      jobs.delete(id);
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  }).catch((err: unknown) => {
    if (err instanceof ProcessingError) return null;
    return fallbackPreview(source, err);
  });
}

async function fallbackPreview(source: IFileSource, cause: unknown): Promise<Blob | null> {
  console.warn('CDLC worker failed, loading preview in the page:', cause);
  try {
    return await CDLCProcessor.loadPreview(source);
  } catch {
    return null;
  }
}

/**
 * Рекурсивно обходит переданный IFileSource (файл или директорию Tauri),
 * собирает все вложенные файлы и каталоги и запускает CDLCProcessor.extractMetadataBatch в воркере.
 * Через hooks можно получать промежуточный прогресс и метаданные по мере обработки.
 */
export function extractMetadataBatch(
  source: IFileSource,
  hooks: ExtractMetadataHooks = {}
): Promise<BatchMetadataResult> {
  let w: Worker;
  try {
    w = spawn();
  } catch (err) {
    return fallbackExtractMetadata(source, err, hooks);
  }

  const id = ++seq;
  return new Promise<BatchMetadataResult>((resolve, reject) => {
    jobs.set(id, {
      resolve,
      reject,
      sources: new Map([[source.fullPath, source]]),
      onProgress: hooks.onProgress,
      onItem: hooks.onItem,
    });
    try {
      w.postMessage({ type: 'extractMetadata', id, root: metaOf(source) });
    } catch (err) {
      jobs.delete(id);
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  }).catch((err: unknown) => {
    if (err instanceof ProcessingError) throw err;
    return fallbackExtractMetadata(source, err, hooks);
  });
}

async function fallbackExtractMetadata(
  source: IFileSource,
  cause: unknown,
  hooks: ExtractMetadataHooks = {}
): Promise<BatchMetadataResult> {
  console.warn('CDLC worker failed, extracting metadata in the page:', cause);
  // collectProcessableSources рекурсивно обходит директории сам — передаём корень.
  return CDLCProcessor.extractMetadataBatch([source], {
    onProgress: hooks.onProgress,
    onItem: hooks.onItem ? (item) => hooks.onItem?.(item.metadata) : undefined,
  });
}
