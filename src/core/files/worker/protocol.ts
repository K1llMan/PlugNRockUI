import type { SongPayload } from '../../../types';
import type { CDLCProcessor } from '../CDLCProcessor';

export type BatchMetadataResult = Awaited<ReturnType<typeof CDLCProcessor.extractMetadataBatch>>;

/** Сериализуемое описание узла файла или директории (без содержимого). */
export interface NodeMeta {
  name: string;
  fullPath: string;
  isFile: boolean;
  isDirectory: boolean;
}

/** Blob, созданный внутри воркера, и его placeholder-URL вида cdlc-blob://worker/N. */
export interface RegisteredBlob {
  url: string;
  blob: Blob;
}

// ── Основной поток → воркер ──────────────────────────────────────────────

export type IoOp = 'readBytes' | 'readText' | 'stat' | 'readDir';

export interface ProcessRequest {
  type: 'process';
  id: number;
  root: NodeMeta;
}

export interface ExtractMetadataRequest {
  type: 'extractMetadata';
  id: number;
  root: NodeMeta;
}

export interface PreviewRequest {
  type: 'preview';
  id: number;
  root: NodeMeta;
}

export interface IoResultMessage {
  type: 'ioResult';
  id: number;
  op: IoOp;
  ok: boolean;
  error?: string;
  /** Для readBytes: буфер точного размера (передан или скопирован основным потоком). */
  buffer?: ArrayBuffer;
  /** Для readText. */
  text?: string;
  /** Для stat. */
  stat?: { size: number; lastModified?: number };
  /** Для readDir. */
  children?: NodeMeta[];
}

export type ClientMessage = ProcessRequest | ExtractMetadataRequest | PreviewRequest | IoResultMessage;

// ── Воркер → основной поток ──────────────────────────────────────────────

export interface IoRequest {
  type: 'io';
  jobId: number;
  id: number;
  op: IoOp;
  path: string;
}

export interface WorkerSongResult {
  payload: SongPayload;
  /** Может содержать placeholder-URL вида cdlc-blob://worker/N. */
  cover: string;
  audio: Blob | null;
  stems: Map<string, Blob> | null;
  blobs: RegisteredBlob[];
}

export interface ProcessResultMessage {
  type: 'result';
  id: number;
  ok: boolean;
  song?: WorkerSongResult;
  error?: string;
}

export interface ExtractMetadataResultMessage {
  type: 'metadataResult';
  id: number;
  ok: boolean;
  metadata?: BatchMetadataResult;
  error?: string;
}

/** Промежуточный прогресс извлечения метаданных: готово / всего. */
export interface ExtractMetadataProgressMessage {
  type: 'metadataProgress';
  id: number;
  done: number;
  total: number;
}

/** Промежуточный результат: метаданные одной песни сразу после извлечения. */
export interface ExtractMetadataItemMessage {
  type: 'metadataItem';
  id: number;
  metadata: BatchMetadataResult['items'][number]['metadata'];
}

export interface PreviewResultMessage {
  type: 'previewResult';
  id: number;
  ok: boolean;
  blob?: Blob | null;
  error?: string;
}

export type WorkerMessage =
  | IoRequest
  | ProcessResultMessage
  | ExtractMetadataResultMessage
  | ExtractMetadataProgressMessage
  | ExtractMetadataItemMessage
  | PreviewResultMessage;
