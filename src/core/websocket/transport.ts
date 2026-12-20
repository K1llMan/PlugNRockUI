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

/* Базовый интерфейс транспорта */
export interface TransportMessage<P = unknown> {
  type: string;
  parameters: P | null;
}

/* Типы исходящих команд*/
type DriversOutCommand = TransportMessage<null> & { type: "drivers" };
type InitProcessorOutCommand = TransportMessage<string> & { type: "initProcessor" };
type StartProcessorOutCommand = TransportMessage<null> & { type: "startProcessor" };
type StopProcessorOutCommand = TransportMessage<null> & { type: "stopProcessor" };
type SetPitchOutCommand = TransportMessage<number> & { type: "setPitch" };
type InitToneSwitcherOutCommand = TransportMessage<ToneSwitcherConfig> & { type: "initToneSwitcher" };
type SetToneSwitcherEffectOutCommand = TransportMessage<string> & { type: "setToneSwitcherEffect" };
type GetVSTPluginsOutCommand = TransportMessage<null> & { type: "getVSTPlugins" };
type OpenVSTEditorOutCommand = TransportMessage<{ Name: string, Window: number }> & { type: "openVSTEditor" };
type SetVolumeOutCommand = TransportMessage<number> & { type: "setVolume" };
type SetVolumeBalOutCommand = TransportMessage<number> & { type: "setVolumeBalance" };
type EnableTunerOutCommand = TransportMessage<boolean> & { type: "enableTuner" };

/* Фабрика исходящих команд */
export class OutgoingCommand {
  /** Получить список драйверов */
  static drivers(): DriversOutCommand {
    return {
      type: "drivers",
      parameters: null,
    };
  }

  /** Инициализировать аудио-процессор указанным драйвером */
  static initProcessor(driverName: string): InitProcessorOutCommand {
    return {
      type: "initProcessor",
      parameters: driverName,
    };
  }

  /** Запустить аудио-процессор */
  static startProcessor(): StartProcessorOutCommand {
    return {
      type: "startProcessor",
      parameters: null,
    };
  }

  /** Остановить аудио-процессор */
  static stopProcessor(): StopProcessorOutCommand {
    return {
      type: "stopProcessor",
      parameters: null,
    };
  }

  /** Установить питч (например, -2) */
  static setPitch(value: number): SetPitchOutCommand {
    return {
      type: "setPitch",
      parameters: value,
    };
  }

  /**
   * Инициализировать переключатель тонов.
   * Пример:
   * initToneSwitcher({
   *    "Dist": { "Type": "NAM", "Model": "BOG UU II Gain BAL CAB.nam" },
   *    "Clean": { "Type": "NAM", "Model": "TL LUSH CLEAN.nam", "OutputGain": 1.5 },
   *    "Default": { "Type": "VST3", "Name": "Archetype Petrucci X" },
   * })
   */
  static initToneSwitcher(config: ToneSwitcherConfig): InitToneSwitcherOutCommand {
    return {
      type: "initToneSwitcher",
      parameters: config,
    };
  }

  /** Переключить активный эффект */
  static setToneSwitcherEffect(effectName: string): SetToneSwitcherEffectOutCommand {
    return {
      type: "setToneSwitcherEffect",
      parameters: effectName,
    };
  }

  /** Получить список VST-плагинов */
  static getVSTPlugins(): GetVSTPluginsOutCommand {
    return {
      type: "getVSTPlugins",
      parameters: null,
    }
  }

  /** Открыть редактор VST-тона */
  static OpenVSTEditor(name: string, window: number): OpenVSTEditorOutCommand {
    return {
      type: "openVSTEditor",
      parameters: {
        Name: name,
        Window: window
      },
    }
  }

  /** Установить громкость (0..1) */
  static setVolume(value: number): SetVolumeOutCommand {
    return {
      type: "setVolume",
      parameters: value,
    };
  }

  /** Установить баланс громкости (-1..1) */
  static setVolumeBalance(value: number): SetVolumeBalOutCommand {
    return {
      type: "setVolumeBalance",
      parameters: value,
    };
  }

  static enableTuner(enable: boolean): EnableTunerOutCommand {
    return {
      type: "enableTuner",
      parameters: enable,
    };
  }
}

/* Типы входящи команд*/
export class IncomingCommand {
  static getIncomingParameters(message: TransportMessage): any {
    let value: unknown = message.parameters;
    if (typeof value === "string") {
      try {
        value = JSON.parse(value);
      } catch {
        throw new Error(`Bad JSON in 'parameters' field of message "${message.type}"`);
      }
    }

    switch (message.type) {
      case 'drivers': return value as string[];
      case 'notes': return value as number[];
      case 'tuner': return value as number;
      case 'vstState': return value as VSTState;
      case 'getVSTPlugins': return value as string[];
    }
  }
}