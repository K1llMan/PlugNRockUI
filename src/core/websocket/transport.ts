/* ---------- Состояние соединения ---------- */
export type ConnectionState = "disconnected" | "connecting" | "connected" | "error";

/* Модели данных */

export interface NamModel {
  ModelPath: string;
  OutputGain?: number;
}

export type NamConfig = Record<string, NamModel>;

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
type InitNamOutCommand = TransportMessage<NamConfig> & { type: "initNAM" };
type SetNamEffectOutCommand = TransportMessage<string> & { type: "setNAMEffect" };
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
   * Инициализировать NAM-модели.
   * Пример:
   * initNam({
   *   Dist:  { ModelPath: "c:/2/nam/BOG UU II Gain BAL CAB.nam" },
   *   Clean: { ModelPath: "c:/2/nam/TL LUSH CLEAN.nam", OutputGain: 1.5 },
   * })
   */
  static initNam(config: NamConfig): InitNamOutCommand {
    return {
      type: "initNAM",
      parameters: config,
    };
  }

  /** Переключить активный NAM-эффект */
  static setNamEffect(effectName: string): SetNamEffectOutCommand {
    return {
      type: "setNAMEffect",
      parameters: effectName,
    };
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

    switch(message.type) {
      case 'drivers': return value as string[];
      case 'notes': return value as number[];
      case 'tuner': return value as number;
    }
  }
}