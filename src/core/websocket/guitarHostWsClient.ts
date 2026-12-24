import {
  HubConnectionBuilder,
  HubConnectionState,
} from "@microsoft/signalr";
import type { HubConnection, IRetryPolicy } from "@microsoft/signalr";
import { MessagePackHubProtocol } from "@microsoft/signalr-protocol-msgpack";
import {
  type ConnectionState,
  type NAMDescriptor,
  type Tone,
  type ToneSwitcherConfig,
  type VSTDescriptor,
  type VSTState,
} from "./transport";
import type { RNote } from "../../types";

/**
 * Дескриптор тона «на проводе»: у серверного VSTDescriptor.State — byte[],
 * поэтому в протоколе MessagePack его нужно передавать байтовым массивом (bin),
 * тогда как в модели он хранится строкой base64.
 */
type WireTone =
  | NAMDescriptor
  | (Omit<VSTDescriptor, "State"> & { State: Uint8Array });

/** Декодирует строку base64 в байтовый массив (для State тона VST3) */
function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/** Приводит конфигурацию тонов к формату, ожидаемому хабом */
function toWireConfig(config: ToneSwitcherConfig): Record<string, WireTone> {
  const result: Record<string, WireTone> = {};
  for (const [name, tone] of Object.entries(config)) {
    result[name] = tone.Type === "VST3"
      ? { ...tone, State: tone.State ? base64ToBytes(tone.State) : new Uint8Array(0) }
      : tone;
  }
  return result;
}

/**
 * Клиент гитарного хоста по SignalR.
 *
 * Хаб подключён по пути /ws (MapHub<GuitarHostHub>("/ws")).
 * Сервер регистрирует бинарный протокол MessagePack
 * (AddSignalR(...).AddMessagePackProtocol()), поэтому клиент
 * использует MessagePackHubProtocol вместо JSON по умолчанию.
 *
 * Публичный API: команды верхнего уровня (init, start, stop, ...),
 * возвращающие Promise выполнения вызова на хосте, и одноразовые
 * Promise-подписки на данные хоста (nextTuner, nextVstState,
 * whenConnected, whenDisconnected).
 */
export class GuitarHostWsClient {
  private retryCount = 0;
  private maxRetries = 30; // ~6 секунд при интервале 200 мс
  private retryDelayMs = 200;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private manualDisconnect = false;

  private readonly connection: HubConnection;
  private state: ConnectionState = "disconnected";

  private isTonesInit: boolean = false;

  private driversList: string[] = [];
  private vstPluginsList: string[] = [];
  private curToneSwitcherConfig: ToneSwitcherConfig | null = null;
  private curNotes: number[] = [];
  private frequency: number = 0;
  private curPitch: number = 0;

  /** Одноразовые ожидающие подписчики на внутренние события (Promise-подписки) */
  private readonly waiters = new Map<string, ((data: unknown) => void)[]>();

  /** Постоянные подписчики на изменения состояния инициализации тонов */
  private readonly tonesInitListeners = new Set<(initializing: boolean) => void>();

  constructor(url?: string) {
    // Политика переподключения при обрыве: как при первичном подключении —
    // интервал 200 мс, до 30 попыток
    const retryPolicy: IRetryPolicy = {
      nextRetryDelayInMilliseconds: (context) =>
        context.previousRetryCount < this.maxRetries ? this.retryDelayMs : null,
    };

    this.connection = new HubConnectionBuilder()
      .withUrl(this.resolveUrl(url))
      .withHubProtocol(new MessagePackHubProtocol())
      .withAutomaticReconnect(retryPolicy)
      .build();

    this.registerHubHandlers();
  }

  /* ---------- Жизненный цикл соединения ---------- */
  connect(): Promise<void> {
    if (this.retryTimer || this.connection.state !== HubConnectionState.Disconnected)
      return Promise.resolve();

    this.manualDisconnect = false;
    this.retryCount = 0;
    this.setState("connecting");
    return this.startWithRetry();
  }

  disconnect(): void {
    this.manualDisconnect = true;
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    if (this.connection.state !== HubConnectionState.Disconnected) {
      void this.connection.stop();
    }
  }

  /**
   * Первичное подключение с повторами: хост (sidecar) может ещё
   * не успеть запуститься к моменту старта приложения.
   */
  private async startWithRetry(): Promise<void> {
    try {
      await this.connection.start();
      this.retryCount = 0;
      this.setState("connected");
      this.emit("open");
      await this.requestLists();
    } catch {
      // Во время первичного ожидания запуска хоста не спамим ошибками в UI,
      // пока идут попытки подключения
      if (this.manualDisconnect)
        return;

      if (this.retryCount < this.maxRetries) {
        this.retryCount++;
        this.retryTimer = setTimeout(() => {
          this.retryTimer = null;
          void this.startWithRetry();
        }, this.retryDelayMs);
        return; // Не переводим в "disconnected", пока идут попытки подключения
      }

      this.setState("error");
    }
  }

  /* ---------- События сервера ---------- */
  private registerHubHandlers(): void {
    this.connection.on("tuner", (frequency: number) => {
      this.frequency = frequency;
      this.emit("tuner", frequency);
    });

    this.connection.on("notes", (notes: number[]) => {
      // Ноты с учётом установленного смещения
      this.curNotes = (notes ?? []).map((n) => n + this.curPitch);
    });

    // Состояние VST-плагина от хоста (изменения в редакторе плагина):
    // обновляем дескриптор соответствующего тона и передаём его слушателям
    this.connection.on("vstState", ({ name, state }: VSTState) => {
      const tone = this.curToneSwitcherConfig?.[name];
      if (this.curToneSwitcherConfig && tone?.Type === "VST3") {
        this.curToneSwitcherConfig = {
          ...this.curToneSwitcherConfig,
          [name]: { ...tone, State: state },
        };
      }
      this.emit("vstState", { name, state });
    });

    this.connection.onreconnecting(() => {
      this.setState("connecting");
    });

    this.connection.onreconnected(() => {
      this.retryCount = 0;
      this.setState("connected");
      this.emit("open");
      void this.requestLists();
    });

    this.connection.onclose(() => {
      this.setState("disconnected");
      this.emit("close");
    });
  }

  /** Запрашивает у хоста списки драйверов и VST-плагинов */
  private async requestLists(): Promise<void> {
    try {
      const drivers = await this.connection.invoke<string[]>("GetDrivers");
      this.driversList = drivers ?? [];
    } catch (e) {
      console.error("GuitarHost: не удалось получить список драйверов", e);
    }

    try {
      const plugins = await this.connection.invoke<string[]>("GetVSTPlugins");
      this.vstPluginsList = plugins ?? [];
    } catch (e) {
      console.error("GuitarHost: не удалось получить список VST-плагинов", e);
    }
  }

  /* ---------- Вызов методов хаба ---------- */
  /**
   * Вызывает метод хаба и возвращает Promise его выполнения.
   * Без соединения Promise отклоняется с ошибкой.
   */
  private invoke(method: string, ...args: unknown[]): Promise<void> {
    let call: Promise<void>;

    if (this.connection.state !== HubConnectionState.Connected) {
      console.warn(`GuitarHost: нет соединения, пропущен вызов ${method}`);
      call = Promise.reject(new Error(`GuitarHost: нет соединения, пропущен вызов ${method}`));
    } else {
      call = this.connection.invoke<void>(method, ...args).catch((e) => {
        console.error(`GuitarHost: ошибка вызова ${method}`, e);
        throw e;
      });
    }

    // Вызывающий код может не ждать результат — страхуемся от
    // необработанного отклонения (ошибка уже залогирована)
    void call.catch(() => { /* ошибка уже залогирована */ });

    return call;
  }

  /* ---------- Подписки на данные хоста (Promise) ----------
     Одноразовые подписки: каждый метод разрешается при следующем
     событии; для ожидания следующего события метод вызывается заново. */

  /** Разрешается со следующей частотой сигнала с тюнера хоста */
  nextTuner(): Promise<number> {
    return this.next<number>("tuner");
  }

  /** Разрешается со следующим состоянием VST-плагина от хоста */
  nextVstState(): Promise<VSTState> {
    return this.next<VSTState>("vstState");
  }

  /** Разрешается при следующем установлении соединения (включая переподключение) */
  whenConnected(): Promise<void> {
    return this.next<void>("open");
  }

  /** Разрешается при следующем разрыве соединения */
  whenDisconnected(): Promise<void> {
    return this.next<void>("close");
  }

  getState(): ConnectionState { return this.state; }

  /* ---------- Внутренние методы ---------- */
  /** Регистрирует одноразовый ожидающий callback на событие */
  private next<T = unknown>(event: string): Promise<T> {
    return new Promise<T>((resolve) => {
      let waiters = this.waiters.get(event);
      if (!waiters) {
        waiters = [];
        this.waiters.set(event, waiters);
      }
      waiters.push(resolve);
    });
  }

  /** Разрешает всех текущих ожидающих данного события и снимает их подписку */
  private emit(event: string, data?: unknown): void {
    const waiters = this.waiters.get(event);
    if (!waiters || waiters.length === 0) return;
    this.waiters.delete(event);
    for (const resolve of waiters) resolve(data);
  }

  private setState(s: ConnectionState): void {
    this.state = s;
  }

  private resolveUrl(url?: string): string {
    // Хаб подключён по пути /ws; транспорт (WebSocket) клиент
    // согласует с сервером самостоятельно
    const proto = (protocol: string) => protocol === "https:" ? "https:" : "http:";

    if (url) {
      const userUrl = new URL(url);
      return `${proto(userUrl.protocol)}//${userUrl.host}/ws`;
    }

    return `${proto(location.protocol)}//${location.host}/ws`;
  }

  /* ---------- Данные ---------- */
  get drivers(): string[] {
    return this.driversList;
  }

  get vstPlugins(): string[] {
    return this.vstPluginsList;
  }

  get isTonesInitialization(): boolean {
    return this.isTonesInit;
  }

  /**
   * Подписывается на изменения состояния инициализации тонов (например,
   * чтобы UI блокировал редактор тонов на время переинициализации
   * переключателя на стороне хоста). Возвращает функцию отписки.
   */
  onTonesInitChanged(listener: (initializing: boolean) => void): () => void {
    this.tonesInitListeners.add(listener);
    return () => { this.tonesInitListeners.delete(listener); };
  }

  /// Устанавливает флаг инициализации тонов и оповещает подписчиков об изменении
  private setTonesInit(initializing: boolean): void {
    if (this.isTonesInit === initializing) return;
    this.isTonesInit = initializing;
    this.tonesInitListeners.forEach((l) => l(initializing));
  }

  get toneSwitcherEffects(): string[] {
    return Object.keys(this.curToneSwitcherConfig || {});
  }

  get pitch(): number {
    return this.curPitch;
  }

  get notes(): number[] {
    return this.curNotes;
  }

  get tuner() {
    return this.frequency;
  }

  isNotesPlaying(chartNotes: { note: RNote, midi: number }[]): RNote[] {
    return chartNotes
      .filter((n) => this.curNotes.includes(n.midi))
      .map((n) => n.note);
  }

  /* ---------- Команды ----------
     Возвращённый Promise завершится, когда хаб обработает вызов,
     либо будет отклонён при ошибке или отсутствии соединения. */
  init(driver?: string): Promise<void> {
    if (!driver)
      return Promise.resolve();

    return this.invoke("InitProcessor", driver);
  }

  start(): Promise<void> {
    return this.invoke("StartProcessor");
  }

  stop(): Promise<void> {
    return this.invoke("StopProcessor");
  }

  initToneSwitcher(config: ToneSwitcherConfig): Promise<void> {
    if (!config)
      return Promise.resolve()

    this.curToneSwitcherConfig = config;
    this.setTonesInit(true);
    // finally — чтобы флаг не зависал при ошибке (UI разблокирует редактор)
    return this.invoke("InitToneSwitcher", toWireConfig(config))
      .finally(() => {
        this.setTonesInit(false);
      });
  }

  setToneSwitcherEffect(effect: string): Promise<void> {
    return this.invoke("SetToneSwitcherEffect", effect);
  }

  openVSTEditor(name: string, window: number): Promise<void> {
    return this.invoke("OpenVSTEditor", { Name: name, Window: window });
  }

  changeTone(name: string, tone: Tone): Promise<void> {
    return this.invoke("ChangeTone", name, tone);
  }

  renameTone(oldName: string, newName: string): Promise<void> {
    return this.invoke("RenameTone", oldName, newName);
  }

  deleteTone(name: string): Promise<void> {
    return this.invoke("DeleteTone", name);
  }

  setPitch(pitch: number): Promise<void> {
    this.curPitch = pitch;
    return this.invoke("SetPitch", pitch);
  }

  setVolume(value: number): Promise<void> {
    return this.invoke("SetVolume", value);
  }

  setVolumeBalance(value: number): Promise<void> {
    return this.invoke("SetVolumeBalance", value);
  }

  enableTuner(enable: boolean): Promise<void> {
    return this.invoke("EnableTuner", enable);
  }
}