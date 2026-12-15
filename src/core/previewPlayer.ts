import { FileAdapters } from './files/adapters';
import { loadPreview } from './files/worker/cdlcWorker';
import type { EngineState } from './state';

/** Задержка перед началом проигрывания превью при наведении (мс). */
const HOVER_DELAY_MS = 400;
/**
 * Жёсткий предел проигрывания превью (сек): фолбэк-вариант — начало
 * исходного аудио, которое может быть длинным, поэтому останавливаем
 * воспроизведение принудительно.
 */
const PREVIEW_MAX_PLAY_SEC = 30;
/** Громкость превью относительно основной песни. */
const PREVIEW_VOLUME = 0.45;

/**
 * Плеер короткого превью песни при наведении на строку списка.
 * Экземпляр создаётся в композиционном корне (core/app.ts).
 *
 * Особенности:
 * - загрузка ставится в очередь только после истечения задержки наведения
 *   (быстрый «прогон» мышью не порождает лишних чтений);
 * - generation-токен отбрасывает результаты «старых» наведений и освободённые
 *   object URL;
 * - ошибки (битый архив, нет превью) молча игнорируются: превью не критично
 *   для основного потока.
 */
export class PreviewPlayer {
  /** Состояние движка: playing/muted; внедряется через конструктор. */
  private readonly state: EngineState;

  constructor(state: EngineState) { this.state = state; }

  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopTimer: ReturnType<typeof setTimeout> | null = null;
  private audio: HTMLAudioElement | null = null;
  private objectUrl: string | null = null;
  private generation = 0;

  /** Планирует превью песни после задержки наведения. */
  schedule(path: string): void {
    this.cancel();
    // Не мешаем основному воспроизведению и молчаливому режиму
    if (this.state.playing || this.state.muted) return;

    const gen = ++this.generation;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.play(path, gen);
    }, HOVER_DELAY_MS);
  }

  /** Отменяет отложенное превью и останавливает идущее проигрывание. */
  cancel(): void {
    this.generation++;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.release();
  }

  private async play(path: string, gen: number): Promise<void> {
    try {
      const source = await FileAdapters.fromTauriPath(path);
      const blob = await loadPreview(source);
      // Наведение устарело (ушли с строки / открыли песню) — результат выбрасываем
      if (gen !== this.generation || !blob) return;

      this.objectUrl = URL.createObjectURL(blob);
      const audio = new Audio(this.objectUrl);
      audio.volume = PREVIEW_VOLUME;
      audio.onended = () => {
        if (gen === this.generation) this.release();
      };
      this.audio = audio;

      await audio.play().catch(() => { /* воспроизведение отклонено или прервано */ });
      if (gen !== this.generation) return;

      // Жёсткая остановка: фолбэк-превью — это начало полной песни
      this.stopTimer = setTimeout(() => this.cancel(), PREVIEW_MAX_PLAY_SEC * 1000);
    } catch {
      // Превью не критично: ошибки игнорируем
    }
  }

  private release(): void {
    if (this.stopTimer) {
      clearTimeout(this.stopTimer);
      this.stopTimer = null;
    }
    if (this.audio) {
      this.audio.pause();
      this.audio.onended = null;
      this.audio.removeAttribute('src');
      this.audio = null;
    }
    if (this.objectUrl) {
      URL.revokeObjectURL(this.objectUrl);
      this.objectUrl = null;
    }
  }
}

/* Экземпляр плеера превью создаётся в композиционном корне (core/app.ts). */