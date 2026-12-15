import type { SongPayload } from '../types';

/**
 * Локальные данные открытой песни: аудио, стемы, payload, обложка.
 * Вынесено из session.ts, чтобы audio.ts не зависел от сессии (разрыв цикла audio ↔ session)
 * и получал источник данных через внедрение зависимостей.
 */
export interface SongSource {
  payload: SongPayload | null;
  cover: string;
  audio: Blob | null;
  stems: Map<string, Blob> | null;
}

export function createSongSource(): SongSource {
  return {
    payload: null,
    cover: '',
    audio: null,
    stems: null
  };
}