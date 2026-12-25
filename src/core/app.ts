import { createState, createFlags, createGeom, type EngineState, type Flags, type Geom } from './state';
import { createUiStore, type UiStore } from './store';
import { createSongSource, type SongSource } from './songSource';
import { CameraController } from '../render/camera';
import { Surface } from '../render/surface';
import { TauriContext } from './tauri/tauriContext';
import { AudioEngine, browserCtxFactory } from './audio';
import { ChartProcessor } from './chart';
import { LoopController } from './loop';
import { FrameLoop } from './frame';
import { Session } from './session';
import { PreviewPlayer } from './previewPlayer';

/**
 * Композиционный корень: единое место создания всех сервисов приложения.
 * Порядок создания явный и не зависит от порядка вычисления импортов модулей.
 */
export interface App {
  /** Состояние движка (ноты, биты, секции, настройки). */
  state: EngineState;
  /** Флаги сессии (opening). */
  flags: Flags;
  /** Геометрия прокрутки (sc/hor). */
  geom: Geom;
  /** UI-стор. */
  ui: UiStore;
  /** Локальные данные открытой песни. */
  local: SongSource;
  /** Камера хайвэя. */
  camera: CameraController;
  /** Растровая поверхность (канвас). */
  surface: Surface;
  /** Tauri-контекст (GuitarHost, DB, Settings). */
  tauri: TauriContext;
  /** Аудио-движок. */
  engine: AudioEngine;
  /** Чартовый процессор. */
  chart: ChartProcessor;
  /** Контроллер лупа. */
  loop: LoopController;
  /** Кадровый цикл. */
  frames: FrameLoop;
  /** Сессия песни. */
  session: Session;
  /** Плеер превью песни. */
  previewPlayer: PreviewPlayer;
}

export function createApp(): App {
  const state = createState();
  const flags = createFlags();
  const geom = createGeom();
  const ui = createUiStore();
  const local = createSongSource();

  const camera = new CameraController(state);
  const surface = new Surface(state);
  const tauri = new TauriContext(ui);

  const engine = new AudioEngine({ state, camera, song: local, createCtx: browserCtxFactory, ui });
  const chart = new ChartProcessor({ state, ui, engine, camera, tauri });
  const loop = new LoopController({ state, ui, engine, chart });
  // Разрыв цикла chart ↔ loop: связь выполняется явно здесь, после создания обоих.
  chart.setLoop(loop);

  const frames = new FrameLoop({ state, flags, engine, chart, surface, ui });
  const session = new Session({ state, engine, song: local, loop, surface, camera, chart, frames, ui, geom, tauri });
  const previewPlayer = new PreviewPlayer(state);

  return { state, flags, geom, ui, local, camera, surface, tauri, engine, chart, loop, frames, session, previewPlayer };
}