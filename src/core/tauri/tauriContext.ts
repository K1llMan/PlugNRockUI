import { invoke } from '@tauri-apps/api/core';
import { join } from '@tauri-apps/api/path';

import { GuitarHostWsClient } from '../websocket/guitarHostWsClient';
import type { TauriSettings } from './interfaces';
import type { ToneSwitcherConfig } from '../websocket/transport';
import type { UiStore } from '../store';
import { TauriDB } from './tauriDB';

const defaultTonesConfig = "tones.json";

/**
 * Обёртка для работы в рамках контекста приложения
 */
export class TauriContext {
  private portableDir: string = '';
  private settings: TauriSettings | null = null;
  private guitarHost: GuitarHostWsClient | null = null;
  private toneSwitcherConfig: ToneSwitcherConfig = {};
  private namModels: string[] = [];
  private windowHandle: number | null = null;
  private db: TauriDB = new TauriDB();
  /** UI-стор: публикация выбранного драйвера для реактивного обновления интерфейса. */
  private readonly ui: UiStore;

  constructor(ui: UiStore) { this.ui = ui; }

  private getResource(dir: string) {
    return join(this.portableDir, dir);
  }

  /// Создаёт клиент гитарного хоста. Лёгкая операция: клиент лишь строит
  /// соединение с хабом и регистрирует обработчики, без сетевого взаимодействия.
  /// Экземпляр создаётся в init(), чтобы обработчики и UI могли сразу на него ссылаться.
  private createGuitarHost(): void {
    this.guitarHost = new GuitarHostWsClient(this.settings!.host);
  }

  /// Инициализирует гитарный хост: подключается к хабам, настраивает аудиодрайвер
  /// и инициализирует переключатель тонов. Тяжёлая операция (вызовы на стороне
  /// хоста), поэтому Session.boot() запускает её после отрисовки интерфейса.
  async initGuitarHost(): Promise<void> {
    await this.GuitarHost.connect()
      .then(async () => {
        // Если драйверы получены, но ни один не был настроен, то устанавливаем первый доступный
        if (!this.Settings?.driver && this.GuitarHost.drivers.length > 0)
          await this.setDriver(this.GuitarHost.drivers[0]);
        else {
          await this.GuitarHost.init(this.Settings?.driver);
          await this.GuitarHost.start();
        }

        // Инициализация эффектов с установкой эффекта по умолчанию
        if (this.ToneSwitcherConfig) {
          await this.GuitarHost.initToneSwitcher(this.ToneSwitcherConfig);
          await this.GuitarHost.setToneSwitcherEffect('Default');
        }
      });
  }

  /// Получает дескриптор окна Tauri (HWND) и сохраняет его в контексте.
  /// Гитарный хост использует его при открытии редактора VST-тона.
  private async initWindowHandle() {
    this.windowHandle = await invoke<number>('get_window_handle');
  }

  async init() {
    await invoke<string>('get_portable_path')
      .then(dir => this.portableDir = dir)
      .then(async () => this.settings = await invoke<TauriSettings>('load_settings'))
      // Сохранённый драйвер публикуем в UI-стор: выбор драйвера в настройках
      // отображает значение из стора и должно обновляться реактивно
      .then(() => this.ui.set({ driver: this.settings?.driver || '' }))
      .then(async () => this.toneSwitcherConfig = await this.loadTonesConfig())
      .then(() => this.initWindowHandle())
      .then(() => this.createGuitarHost())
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
  get ToneSwitcherConfig() {
    return this.toneSwitcherConfig;
  }

  get Settings() {
    return this.settings;
  }

  /// Дескриптор окна Tauri (HWND); нужен для передачи гитарному хосту
  /// при открытии/закрытии редактора VST-тона
  get WindowHandle() {
    return this.windowHandle;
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
    return invoke<ToneSwitcherConfig>('load_nam_config', { fileName });
  }

  async saveTonesConfig(config: ToneSwitcherConfig, fileName: string = defaultTonesConfig) {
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
    // Публикуем драйвер в UI-стор, чтобы отображение в настройках обновилось
    this.ui.set({ driver });

    this.GuitarHost.stop();
    this.GuitarHost.init(driver);
    this.GuitarHost.start();

    await this.saveSettings();
  }
}

/* Экземпляр Tauri-контекста создаётся в композиционном корне (core/app.ts). */