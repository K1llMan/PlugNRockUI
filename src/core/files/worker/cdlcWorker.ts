import type { LoadedSong } from '../../../types';
import type { IFileSource } from '../interfaces';
import { CDLCProcessor } from '../CDLCProcessor';
import CdlcWorker from './cdlc.worker?worker&inline';
import type {
  BatchMetadataResult,
  ExtractMetadataResultMessage,
  IoRequest,
  NodeMeta,
  ProcessResultMessage,
  WorkerMessage,
  WorkerSongResult,
} from './protocol';

interface Job<T = unknown> {
  resolve: (value: T) => void;
  reject: (error: Error) => void;
  /** Все источники, встреченные в ходе задачи, по fullPath (для IO-запросов воркера). */
  sources: Map<string, IFileSource>;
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

/** Заменяет placeholder-URL воркера (cdlc-blob://worker/N) на настоящие object URL. */
function materializeSong(song: WorkerSongResult): LoadedSong {
  let cover = song.cover;
  for (const { url, blob } of song.blobs) {
    cover = cover.split(url).join(URL.createObjectURL(blob));
  }
  return { payload: song.payload, cover, audio: song.audio, stems: song.stems };
}

/** Рекурсивно собирает все вложенные файлы и каталоги для fallback в основном потоке. */
async function collectAllSources(root: IFileSource): Promise<IFileSource[]> {
  const result: IFileSource[] = [root];
  if (root.isDirectory) {
    const children = await root.readDirectory();
    for (const child of children) {
      result.push(...(await collectAllSources(child)));
    }
  }
  return result;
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
 * Рекурсивно обходит переданный IFileSource (файл или директорию Tauri),
 * собирает все вложенные файлы и каталоги и запускает CDLCProcessor.extractMetadataBatch в воркере.
 */
export function extractMetadataBatch(source: IFileSource): Promise<BatchMetadataResult> {
  let w: Worker;
  try {
    w = spawn();
  } catch (err) {
    return fallbackExtractMetadata(source, err);
  }

  const id = ++seq;
  return new Promise<BatchMetadataResult>((resolve, reject) => {
    jobs.set(id, { resolve, reject, sources: new Map([[source.fullPath, source]]) });
    try {
      w.postMessage({ type: 'extractMetadata', id, root: metaOf(source) });
    } catch (err) {
      jobs.delete(id);
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  }).catch((err: unknown) => {
    if (err instanceof ProcessingError) throw err;
    return fallbackExtractMetadata(source, err);
  });
}

async function fallbackExtractMetadata(
  source: IFileSource,
  cause: unknown
): Promise<BatchMetadataResult> {
  console.warn('CDLC worker failed, extracting metadata in the page:', cause);
  const sources = await collectAllSources(source);
  return CDLCProcessor.extractMetadataBatch(sources);
}
