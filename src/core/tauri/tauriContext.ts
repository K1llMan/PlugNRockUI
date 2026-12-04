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

    constructor() {
    }

    private async getResource(dir: string) {
        return await join(this.portableDir, dir);
    }

    async init() {
        await invoke<string>('get_portable_path')
          .then(dir => this.portableDir = dir)
          .then(() => invoke<TauriSetting>('load_settings'))
          .then(s => {
            this.settings = s;
            this.guitarHost = new GuitarHostWsClient(this.settings.host);
          });
    }

    get GuitarHost() {
        return this.guitarHost!;
    }

    async loadTonesConfig(fileName: string = defaultTonesConfig) {
      return await invoke<NamConfig>('load_nam_config', { fileName });
    }

    async saveTonesConfig(config: NamConfig, fileName: string = defaultTonesConfig) {
      await invoke('save_nam_config', { fileName, config });
    }
}

const context = new TauriContext();

export { context as TauriContext };