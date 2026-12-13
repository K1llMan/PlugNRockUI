import { invoke } from '@tauri-apps/api/core';

import type { SearchQueryParams, SearchPageResult } from './interfaces';
import type { SearchMeta } from '../../types';

/**
 * Работа с локальной БД метаданных поиска
 */
export class TauriDB {
  /// Загружает все сохранённые метаданные поиска
  loadSearchSongs() {
    return invoke<SearchMeta[]>('get_search_songs');
  }

  /// Сохраняет (upsert) метаданные поиска, сформированные на интерфейсе.
  /// Ключом записи выступает поле id.
  async saveSearchSongs(songs: SearchMeta[]) {
    await invoke('save_search_songs', { songs });
  }

  /// Удаляет одну запись метаданных поиска по идентификатору записи (id)
  async deleteSearchSong(id: string) {
    await invoke('delete_search_song', { id: id });
  }

  /// Полностью очищает таблицу метаданных поиска
  async clearSearchSongs() {
    await invoke('clear_search_songs');
  }

  /// Устанавливает флаг «Избранное» для песни по идентификатору записи (id)
  async setSongFavorite(id: string, favorite: boolean) {
    await invoke('set_song_favorite', { id, favorite });
  }

  /// Устанавливает время последнего запуска песни по идентификатору записи (id) (ISO-строка)
  async setSongLastLaunch(id: string, time: string) {
    await invoke('set_song_last_launch', { id, time });
  }

  /// Поиск с фильтрацией, сортировкой и пагинацией на стороне БД
  searchSongs(params: SearchQueryParams) {
    return invoke<SearchPageResult>('search_songs', { params });
  }

  /// Список уникальных строев, присутствующих в локальной БД
  getTunings() {
    return invoke<string[]>('get_tunings');
  }
}