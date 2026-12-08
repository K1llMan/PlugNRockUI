import { invoke } from '@tauri-apps/api/core';
import { join } from '@tauri-apps/api/path';

import { GuitarHostWsClient } from '../websocket/guitarHostWsClient';
import type { TauriSettings, SearchQueryParams, SearchPageResult } from './interfaces';
import type { SearchMeta } from '../../types';
import type { NamConfig } from '../websocket/transport';

const defaultTonesConfig = "tones.json";

/**
 * Обёртка для работы в рамках контекста приложения
 */
class TauriContext {
  private portableDir: string = '';
  private settings: TauriSettings | null = null;
  private guitarHost: GuitarHostWsClient | null = null;
  private namConfig: NamConfig = {};
  private namModels: string[] = [];

  constructor() {
  }

  private getResource(dir: string) {
    return join(this.portableDir, dir);
  }

  private initGuitarHost() {
    this.guitarHost = new GuitarHostWsClient(this.settings!.host);
    this.guitarHost.on('open', () => {
      this.guitarHost?.initNAM(this.namConfig)
    });
  }

  async init() {
    await invoke<string>('get_portable_path')
      .then(dir => this.portableDir = dir)
      .then(async () => this.settings = await invoke<TauriSettings>('load_settings'))
      .then(async () => this.namConfig = await this.loadTonesConfig())
      .then(() => this.initGuitarHost())
      .then(() => this.updateModels())
      .then(() => {
        console.log('Tauri context initialized.');
        /*
        console.log(this.settings);
        console.log(this.namConfig);
        console.log(this.Models);
        */
      });
  }

  get GuitarHost() {
    return this.guitarHost!;
  }

  get Models() {
    return this.namModels;
  }
  get NAMConfig() {
    return this.namConfig;
  }

  get Settings() {
    return this.settings;
  }

  async updateModels() {
    const models = await invoke<string[]>('get_files_in_dir', {
      path: this.settings?.modelsPath,
      extensions: ['nam']
    });

    this.namModels = models;
    return models;
  }

  loadTonesConfig(fileName: string = defaultTonesConfig) {
    return invoke<NamConfig>('load_nam_config', { fileName });
  }

  async saveTonesConfig(config: NamConfig, fileName: string = defaultTonesConfig) {
    await invoke('save_nam_config', { fileName, config });
  }

  // --- Локальная БД метаданных поиска ---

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

  /// Поиск с фильтрацией, сортировкой и пагинацией на стороне БД
  searchSongs(params: SearchQueryParams) {
    return invoke<SearchPageResult>('search_songs', { params });
  }

  /// Список уникальных строев, присутствующих в локальной БД
  getTunings() {
    return invoke<string[]>('get_tunings');
  }
}

const context = new TauriContext();

export { context as TauriContext };