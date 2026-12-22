/* ---------- Состояние соединения ---------- */
export type ConnectionState = "disconnected" | "connecting" | "connected" | "error";

/* Модели данных */

export interface NAMDescriptor {
  Type: 'NAM',
  Model: string;
  OutputGain?: number;
}

export interface VSTDescriptor {
  Type: 'VST3',
  Name: string,
  /** Состояние плагина в кодировке base64 (на проводе MessagePack — байтовый массив) */
  State: string
}

export type Tone = NAMDescriptor | VSTDescriptor;

export type ToneSwitcherConfig = Record<string, Tone>;

/** Входящее сообщение: состояние VST-плагина от хоста.
    `name` — идентификатор тона (ключ в ToneSwitcherConfig). */
export interface VSTState {
  name: string;
  state: string;
}