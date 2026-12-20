import { encode, decode } from "@msgpack/msgpack";
import {
  type TransportMessage, OutgoingCommand, type ConnectionState,
  IncomingCommand,
  type ToneSwitcherConfig, type VSTState
} from "./transport";
import type { RNote } from "../../types";

type Handler = (parameters: any) => void;
type Listener<T = unknown> = (data: T) => void;

export class WsClient {
  private retryCount = 0;
  private maxRetries = 30; // ~6 секунд при интервале 200 мс
  private retryDelayMs = 200;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private manualDisconnect = false;

  private ws: WebSocket | null = null;
  private url: string;
  private handlers = new Map<string, Set<Handler>>();
  private listeners = new Map<string, Set<Listener>>();
  private state: ConnectionState = "disconnected";

  constructor(url?: string) {
    this.url = this.resolveUrl(url);
  }

  /* ---------- Жизненный цикл соединения ---------- */
  connect(): void {
    if (this.ws || this.retryTimer) return;

    this.manualDisconnect = false;
    this.setState("connecting");

    this.ws = new WebSocket(this.url);
    this.ws.binaryType = "arraybuffer";

    this.ws.onopen = () => {
      this.retryCount = 0; // Сбрасываем счетчик при успешном подключении
      this.setState("connected");
      this.emit("open");
    };

    this.ws.onmessage = (ev) => this.handleMessage(ev);

    this.ws.onclose = () => {
      this.ws = null;

      // Если закрыли не вручную и не исчерпали лимит попыток — пробуем снова
      if (!this.manualDisconnect && this.retryCount < this.maxRetries) {
        this.retryCount++;
        this.retryTimer = setTimeout(() => {
          this.retryTimer = null;
          this.connect();
        }, this.retryDelayMs);
        return; // Не переводим в "disconnected", пока идут попытки подключения
      }

      this.setState("disconnected");
      this.emit("close");
    };

    this.ws.onerror = () => {
      // Во время первичного ожидания запуска sidecar не спамим ошибками в UI,
      // пока идут попытки переподключения
      if (this.retryCount === 0 && !this.manualDisconnect) {
        return;
      }
      this.setState("error");
      this.emit("error");
    };
  }

  disconnect(): void {
    this.manualDisconnect = true;
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }

  /* ---------- Отправка команд ---------- */
  send(command: TransportMessage): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN)
      return;

    // parameters сериализуются в JSON-строку согласно исходному протоколу
    const payload = {
      type: command.type,
      parameters: command.parameters === null ? null : JSON.stringify(command.parameters)
    };
    this.ws.send(encode(payload));
    this.emit("sent", command);
  }

  /* ---------- Расширение: регистрация обработчиков входящих ---------- */
  onMessage(type: string, handler: Handler): void {
    if (!this.handlers.has(type))
      this.handlers.set(type, new Set());
    this.handlers.get(type)!.add(handler);
  }

  offMessage(type: string): void {
    this.handlers.delete(type);
  }

  /* ---------- Общая шина событий ---------- */
  on(event: string, listener: Listener): void {
    if (!this.listeners.has(event))
      this.listeners.set(event, new Set());
    this.listeners.get(event)!.add(listener);
  }

  off(event: string, listener: Listener): void {
    this.listeners.get(event)?.delete(listener);
  }

  getState(): ConnectionState { return this.state; }

  /* ---------- Внутренние методы ---------- */
  private handleMessage(ev: MessageEvent): void {
    try {
      const msg = decode(ev.data) as TransportMessage;
      this.emit("message", msg);

      const value = IncomingCommand.getIncomingParameters(msg);
      const handlers = this.handlers.get(msg.type);
      if (handlers)
        handlers.forEach(h => h(value));
      else
        this.emit("unhandled", msg);
    } catch (e) {
      this.emit("decodeError", e);
    }
  }

  protected emit(event: string, data?: unknown): void {
    this.listeners.get(event)?.forEach((l) => l(data));
  }

  private setState(s: ConnectionState): void {
    this.state = s;
    this.emit("state", s);
  }

  private resolveUrl(url?: string): string {
    const proto = (protocol: string) => protocol === "https:" ? "wss:" : "ws:";

    if (url) {
      const userUrl = new URL(url)
      return `${proto(userUrl.protocol)}//${userUrl.host}/ws`;
    }

    return `${proto(location.protocol)}//${location.host}/ws`;
  }
}

export class GuitarHostWsClient extends WsClient {
  private driversList: string[] = [];
  private vstPluginsList: string[] = [];
  private curToneSwitcherConfig: ToneSwitcherConfig | null = null;
  private curNotes: number[] = [];
  private frequency: number = 0;
  private curPitch: number = 0;

  constructor(url?: string) {
    super(url);

    this.onMessage('drivers', (value: string[]) => {
      this.driversList = value;
    });

    this.onMessage('notes', (notes: number[]) => {
      // Ноты с учётом установленного смещения
      this.curNotes = notes
        .map((n) => n + this.curPitch);
    });

    this.onMessage('tuner', (frequency: number) => {
      this.frequency = frequency;
    });

    this.onMessage('getVSTPlugins', (plugins: string[]) => {
      this.vstPluginsList = plugins;
      this.emit('vstPlugins', plugins);
    });

    // Состояние VST-плагина от хоста (изменения в редакторе плагина):
    // обновляем дескриптор соответствующего тона и передаём его слушателям
    this.onMessage('vstState', ({ name, state }: VSTState) => {
      const tone = this.curToneSwitcherConfig?.[name];
      if (this.curToneSwitcherConfig && tone?.Type === 'VST3') {
        this.curToneSwitcherConfig = {
          ...this.curToneSwitcherConfig,
          [name]: { ...tone, State: state },
        };
      }
      this.emit('vstState', { name, state });
    });

    // Запрос списков драйверов и VST-плагинов
    this.on('open', () => {
      this.send(OutgoingCommand.drivers());
      this.send(OutgoingCommand.getVSTPlugins());
    });
  }

  get drivers(): string[] {
    return this.driversList;
  }

  get vstPlugins(): string[] {
    return this.vstPluginsList;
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

  init(driver: string) {
    this.send(OutgoingCommand.initProcessor(driver));
  }

  start() {
    this.send(OutgoingCommand.startProcessor());
  }

  stop() {
    this.send(OutgoingCommand.stopProcessor());
  }

  initToneSwitcher(config: ToneSwitcherConfig) {
    this.curToneSwitcherConfig = config;
    this.send(OutgoingCommand.initToneSwitcher(config));
  }

  setToneSwitcherEffect(effect: string) {
    this.send(OutgoingCommand.setToneSwitcherEffect(effect));
  }

  openVSTEditor(name: string, window: number) {
    this.send(OutgoingCommand.OpenVSTEditor(name, window));
  }

  setPitch(pitch: number) {
    this.curPitch = pitch;
    this.send(OutgoingCommand.setPitch(pitch));
  }

  setVolume(value: number) {
    this.send(OutgoingCommand.setVolume(value));
  }

  setVolumeBalance(value: number) {
    this.send(OutgoingCommand.setVolumeBalance(value));
  }

  enableTuner(enable: boolean) {
    this.send(OutgoingCommand.enableTuner(enable));
  }
}