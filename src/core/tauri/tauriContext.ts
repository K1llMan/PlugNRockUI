import { invoke } from '@tauri-apps/api/core';
import { join } from '@tauri-apps/api/path';

import { GuitarHostWsClient } from '../websocket/guitarHostWsClient';
import type { TauriSetting } from './interfaces';
import type { NamConfig } from '../websocket/transport';

const defaultTonesConfig = "tones.json";

/**
 * Обёртка для работы в рамках контекста приложения
 */
class TauriContext {
  private portableDir: string = '';
  private settings: TauriSetting | null = null;
  private guitarHost: GuitarHostWsClient | null = null;
  private namModels: string[] = [];

  constructor() {
  }

  private getResource(dir: string) {
    return join(this.portableDir, dir);
  }

  async init() {
    await invoke<string>('get_portable_path')
      .then(dir => this.portableDir = dir)
      .then(() => invoke<TauriSetting>('load_settings'))
      .then(async () => {
        this.settings = await invoke<TauriSetting>('load_settings');
        this.guitarHost = new GuitarHostWsClient(this.settings.host);
      }
      )
      .then(async () => console.log(await this.getResource('models')))
      .then(() => this.updateModels())
      .then(m => this.namModels = m);
  }

  get GuitarHost() {
    return this.guitarHost!;
  }

  get Models() {
    return this.namModels;
  }

  updateModels() {
    return this.getResource('models')
      .then(d => invoke<string[]>('get_files_in_dir', {
        path: this.settings?.modelsPath,
        extensions: ['nam']
      }));
  }

  loadTonesConfig(fileName: string = defaultTonesConfig) {
    return invoke<NamConfig>('load_nam_config', { fileName });
  }

  async saveTonesConfig(config: NamConfig, fileName: string = defaultTonesConfig) {
    await invoke('save_nam_config', { fileName, config });
  }
}

const context = new TauriContext();

export { context as TauriContext };