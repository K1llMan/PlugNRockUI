import type { Arrangement, SongPayload } from '../types';
import { type EngineState, type Geom } from './state';
import type { UiStore } from './store';
import type { AudioEngine } from './audio';
import type { SongSource } from './songSource';
import type { ChartProcessor } from './chart';
import type { LoopController } from './loop';
import { REST_HEAD_START } from './const';
import type { Surface } from '../render/surface';
import type { CameraController } from '../render/camera';
import type { FrameLoop } from './frame';
import { loadPrefs } from './prefs';
import type { TauriContext } from './tauri/tauriContext';
import { getLocaleDict } from './util';

/* ------------------------- Интерфейсы внедрения зависимостей ------------------------- */

/** Все зависимости Session, внедряемые через конструктор. */
export interface SessionDeps {
  /** Состояние движка (STATE). */
  state: EngineState;
  /** Аудио-движок (ENGINE): воспроизведение, загрузка стемов, синтез нот. */
  engine: AudioEngine;
  /** Локальные данные открытой песни: аудио, стемы, payload, обложка. */
  song: SongSource;
  /** Контроллер лупа (LOOP): сброс выделения фраз при restChart. */
  loop: LoopController;
  /** Поверхность рендера (SURFACE): resize после загрузки песни. */
  surface: Surface;
  /** Камера хайвэя (CAMERA): координация keepOnLoad при загрузке аранжировки. */
  camera: CameraController;
  /** Чартовый процессор (CHART): сброс HUD/лирики, загрузка данных песни, выбор аранжировки, фразы, смещение. */
  chart: ChartProcessor;
  /** Кадровый цикл (FRAMES): запуск после boot и загрузки песни. */
  frames: FrameLoop;
  /** UI-стор: публикация title/artist/album/... и статусные сообщения. */
  ui: UiStore;
  /** Геометрия прокрутки: нужна для загрузки настроек (pushPrefs/updGeom). */
  geom: Geom;
  /** Tauri-контекст: инициализация и обработчики хоста гитары. */
  tauri: TauriContext;
}

/**
 * Сессия песни: запуск приложения, открытие песни, смена стемов, сброс чарта и камеры.
 * Зависимости внедряются через конструктор (SessionDeps); экземпляр создаётся в композиционном корне (core/app.ts).
 */
export class Session {
  private readonly deps: SessionDeps;
  /** Первая ли это песня в приложении: query-параметры URL применяются только при открытии первой. */
  private firstSong = true;

  constructor(deps: SessionDeps) { this.deps = deps; }

  private get state(): EngineState { return this.deps.state; }

  fadeTo(v: number): Promise<void> {
    const state = this.state;
    state.visTo = v;
    return new Promise<void>((res) => {
      const t0 = performance.now();
      const chk = () => { if (Math.abs(state.vis - v) < 0.01 || performance.now() - t0 > 900) { state.vis = v; res(); } else setTimeout(chk, 40); };
      chk();
    });
  }

  cameraAtRest(): Promise<void> { return new Promise<void>((r) => setTimeout(r, REST_HEAD_START * 1000)); }

  restChart(): void {
    const state = this.state;
    state.all = []; state.chords = []; state.hands = []; state.holds = []; state.hits = []; state.syn = []; state.phrases = [];
    state.lyrics = []; state.lyrPairs = []; state.beats = []; state.sections = [];
    state.tones = { base: '', changes: [], names: {} };
    state.anchors = [{ t: 0, fret: 6, f0: 6, width: 4, width0: 4, row: false }];
    state.maxSus = 0; state.capo = 0; state.resting = true; state.time = 0; this.deps.engine.offset = 0;
    this.deps.loop.sel.i0 = this.deps.loop.sel.i1 = -1; this.deps.loop.sel.drag = null;
    state.loop = false; state.loopSel = false; state.loopB = 0;
    this.deps.chart.resetHud();
    this.deps.ui.set({ loop: false, loopSel: false, arrs: [], arrIdx: 0, tuning: null, stems: [], stemId: '', sections: [], toneChanges: [], tone: null, secIdx: -1, secName: '', hasSong: false, hasArt: false, cover: '', tabRev: this.deps.ui.get().tabRev + 1 });
  }

  async showSong(noPlay?: boolean): Promise<void> {
    const noticeMessages = getLocaleDict('notice');
    const state = this.state;

    this.deps.ui.showHint(false);
    this.deps.ui.busy(noticeMessages.readingChart);
    const d: SongPayload = this.deps.song.payload!;
    if ((d as unknown as { error?: string }).error) throw new Error((d as unknown as { error: string }).error);
    if (this.deps.engine.playing) this.deps.engine.pause();
    this.deps.engine.buf = null; this.deps.engine.offset = 0; this.deps.engine.playing = false;
    state.time = 0; state.playing = false; state.offMs = 0; state.bpm = 0; state.loopB = 0; state.loop = false; state.loopSel = false;
    this.deps.engine.synth.kill();
    this.deps.chart.resetLyricTold();
    this.deps.chart.resetHud();
    this.deps.ui.set({ playing: false, loop: false, loopSel: false, offMs: 0, lyricError: '' });
    this.deps.chart.loadSongData(d);
    state.duration = +(d.meta && d.meta.duration) || 0;

    if (state.beats.length > 3) {
      const gaps: number[] = [];
      for (let i = 1; i < state.beats.length; i++) { const g = state.beats[i].time - state.beats[i - 1].time; if (g > 0.08 && g < 2) gaps.push(g); }
      gaps.sort((a, b) => a - b);
      if (gaps.length) state.bpm = 60 / gaps[gaps.length >> 1];
    }
    const coverSrc = this.deps.song.cover;
    this.deps.ui.set({
      title: state.meta.title || '—', artist: state.meta.artist || '—',
      album: [state.meta.album, state.meta.year].filter(Boolean).join(' · ') || '',
      cover: state.meta.cover ? coverSrc : '', hasArt: !!state.meta.cover && !!coverSrc,
      hasSong: true, bpm: state.bpm, duration: state.duration, stemId: '',
    });
    this.deps.camera.keepOnLoad = this.deps.camera.active; state.resting = false; state.vis = 0; state.visTo = 1;
    this.deps.chart.selectArrangement(0); this.deps.camera.keepOnLoad = false;
    const q = new URLSearchParams(this.firstSong ? location.search : ''); this.firstSong = false;
    if (q.has('arr')) this.deps.chart.selectArrangement(Math.min(parseInt(q.get('arr')!, 10) || 0, Math.max(0, state.arrs.length - 1)));
    if (q.has('t')) this.deps.engine.seek(Math.min(parseFloat(q.get('t')!) || 0, Math.max(0, state.duration - 0.1)));
    if (q.has('cfg')) this.deps.ui.set({ cfgOpen: true });
    if (q.has('off')) this.deps.chart.applyOffset(Math.max(-60000, Math.min(60000, Math.round(parseFloat(q.get('off')!) || 0))));
    const cum = +(state.meta.note_offset_ms || 0);
    this.deps.ui.set({ offMsg: cum ? `this pack has already been shifted ${cum > 0 ? '+' : ''}${cum} ms in total` : 'Positive offset = chart later than the audio.' });
    this.deps.surface.resize();
    this.deps.frames.start();
    this.deps.ui.busy(noticeMessages.decodingAudio);
    try {
      await this.deps.engine.load('');
      this.deps.chart.buildPhrases();
      this.deps.ui.set({ duration: state.duration, tabRev: this.deps.ui.get().tabRev + 1 });
    }
    catch (err) {
      console.warn('audio unavailable:', err);
      this.deps.ui.notice(noticeMessages.cantDecodeAudio);
      setTimeout(() => this.deps.ui.idle(), 6000); return;
    }
    this.deps.ui.idle();
    this.deps.engine.synth.setAll(d.arrangements.map((v: Arrangement) => ({ a: v })));
    this.deps.engine.synth.solo(null);

    if (this.deps.engine.silent) {
      this.deps.ui.notice(noticeMessages.noAudio);
      setTimeout(() => this.deps.ui.idle(), 7000);
    }
    if (noPlay || q.has('paused'))
      return;
    this.deps.engine.play();
    if (this.deps.engine.ctx && this.deps.engine.ctx.state === 'suspended') {
      this.deps.engine.setWaiting(true);
      this.deps.ui.notice(noticeMessages.ready);
    }
  }

  async changeStem(id: string): Promise<void> {
    const noticeMessages = getLocaleDict('notice');
    const state = this.state;

    const keep = state.time, was = state.playing;
    this.deps.engine.pause();
    this.deps.ui.busy(noticeMessages.decodingAudio);
    try { await this.deps.engine.load(id); } finally { this.deps.ui.idle(); }
    this.deps.engine.seek(Math.min(keep, state.duration - 0.05));
    this.deps.ui.set({ stemId: id });
    if (was) this.deps.engine.play();
  }

  async saveOffset(): Promise<void> {
    const ms = this.state.offMs;
    if (!ms) {
      this.deps.ui.set({ offMsg: 'offset is 0 - nothing to save.' });
    }
  }

  private initGuitarHostHandlers(): void {
    const host = this.deps.tauri.GuitarHost;

    const onOpen = (): void => {
      this.deps.ui.set({ guitarHostConnected: true });
      console.log('Guitar host connected.');
      const s = this.deps.ui.get();

      host.setVolume(s.guitarVolume);
      host.setVolumeBalance(s.guitarVolumeBalance);
      host.enableTuner(s.enableTuner);
    };

    // При каждом установлении соединения (включая переподключение)
    // применяем настройки и обновляем статус
    const watchConnect = (): void => {
      host.whenConnected().then(() => {
        onOpen();
        watchConnect();
      });
    };

    // При каждом разрыве соединения сбрасываем статус
    const watchDisconnect = (): void => {
      host.whenDisconnected().then(() => {
        this.deps.ui.set({ guitarHostConnected: false });
        console.log('Guitar host disconnected.');
        watchDisconnect();
      });
    };

    // Инициализация гитарного хоста отложена до отрисовки интерфейса, поэтому
    // соединение ещё не установлено — ждём первого подключения;
    // проверка уже установленного состояния — на всякий случай
    if (host.getState() === 'connected')
      onOpen();
    watchConnect();
    watchDisconnect();

    // Частота с тюнера приходит от хоста потоково — читаем её Promise-цепочкой
    const pumpTuner = (): void => {
      host.nextTuner().then((f) => {
        this.deps.ui.set({ tuner: f });
        pumpTuner();
      });
    };
    pumpTuner();
  }

  // Запускает инициализацию гитарного хоста после отрисовки интерфейса:
  // boot() завершается, React рисует UI, и только затем начинаются тяжёлые
  // операции на стороне хоста (подключение, драйвер, переключатель тонов).
  private startGuitarHostAfterRender(): void {
    // Двойной requestAnimationFrame: внутренний колбэк выполнится после первой
    // отрисовки кадра, т.е. когда интерфейс уже на экране.
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        this.deps.tauri.initGuitarHost().catch((err) => {
          console.error('Guitar host init failed:', err);
          this.deps.ui.notice('Guitar host: ' + (err as Error).message);
        });
      });
    });
  }

  async boot(): Promise<void> {
    const noticeMessages = getLocaleDict('notice');

    this.deps.ui.lockInput(true);
    try {
      await loadPrefs(this.state, this.deps);
      this.deps.ui.busy(noticeMessages.starting);

      await this.deps.tauri.init();

      this.initGuitarHostHandlers();

      this.restChart();
      this.deps.surface.resize();
      this.deps.frames.start();

      this.deps.ui.idle();
      this.deps.ui.showHint(true);

      // Тяжёлую инициализацию гитарного хоста запускаем после завершения boot()
      // и отрисовки интерфейса
      this.startGuitarHostAfterRender();
    } catch (err) {
      this.deps.ui.set({ msg: 'Could not start: ' + (err as Error).message, msgKind: 'plain' });
      console.error(err);
    }
    finally {
      this.deps.ui.lockInput(false);
    }
  }
}

/* Экземпляр сессии создаётся в композиционном корне (core/app.ts): UI и core-модули
 * работают с одним и тем же набором зависимостей. */