import { invoke } from '@tauri-apps/api/core';
import { join } from '@tauri-apps/api/path';

import { GuitarHostWsClient } from '../websocket/guitarHostWsClient';
import type { TauriSettings } from './interfaces';
import type { NamConfig } from '../websocket/transport';
import { TauriDB } from './tauriDB';

const defaultTonesConfig = "tones.json";

/**
 * Обёртка для работы в рамках контекста приложения
 */
export class TauriContext {
  private portableDir: string = '';
  private settings: TauriSettings | null = null;
  private guitarHost: GuitarHostWsClient | null = null;
  private namConfig: NamConfig = {};
  private namModels: string[] = [];
  private db: TauriDB = new TauriDB();

  constructor() {
  }

  private _getResource(dir: string) {
    return join(this.portableDir, dir);
  }

  private initGuitarHost() {
    this.guitarHost = new GuitarHostWsClient(this.settings!.host);
    this.guitarHost.on('open', () => {
      // Инициализация хоста, если драйвер уже настроен
      if (this.Settings?.driver) {
        this.GuitarHost.init(this.Settings?.driver);
        this.GuitarHost.start();
      }

      // Инициализация эффектов с установкой эффекта по умолчанию
      if (this.NAMConfig) {
        this.GuitarHost.initNAM(this.NAMConfig);
        this.GuitarHost.setNAMEffect('Default');
      }
    });

    // Если получили драйверы, но ни один не был настроен, то устанавливаем первый доступный
    this.GuitarHost.onMessage('drivers', (value: string[]) => {
      if (!this.Settings?.driver) 
        this.setDriver(value[0] || '');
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

  get DB() {
    return this.db;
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

  /// Сохраняет текущие настройки на диск (settings.json)
  async saveSettings() {
    if (!this.settings) return;
    await invoke('save_settings', { settings: this.settings });
  }

  async setDriver(driver: string) {
    if (!this.Settings || !driver) return;
    this.Settings.driver = driver;

    this.GuitarHost.stop();
    this.GuitarHost.init(driver);
    this.GuitarHost.start();

    await this.saveSettings();
  }
}

/* Экземпляр Tauri-контекста создаётся в композиционном корне (core/app.ts). */