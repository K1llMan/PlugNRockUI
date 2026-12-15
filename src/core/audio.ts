import type { EngineState } from './state';
import type { UiStore } from './store';
import { clamp, getLocaleDict } from './util';
import { LOOP_LEAD } from './const';
import { Synth } from './synth';
import type { SongSource } from './songSource';
import type { CameraController } from '../render/camera';

/* ------------------------- Интерфейсы внедрения зависимостей ------------------------- */

/** Фабрика AudioContext: внедряется для тестов; по умолчанию — браузерная с webkit-фолбэком. */
export type AudioContextFactory = () => AudioContext;

/** Все зависимости AudioEngine, внедряемые через конструктор. */
export interface AudioEngineDeps {
  state: EngineState;
  camera: CameraController;
  song: SongSource;
  createCtx: AudioContextFactory;
  /** UI-стор: публикация duration/songRate/playing и статусы busy/idle. */
  ui: UiStore;
}

/* ------------------------------ Утилиты модуля ------------------------------ */

const SWITCH_FADE_LOCAL = 1;
const breathe = () => new Promise((r) => setTimeout(r, 0));

/** Браузерная фабрика AudioContext с webkit-фолбэком. */
export function browserCtxFactory(): AudioContext {
  const C = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  return new C();
}

/**
 * Аудио-движок песни: воспроизведение (буферный/элементный режимы), микширование стемов,
 * метроном, скорость. Владеет синтезатором нот (Synth) и выступает его источником времени.
 * Зависимости внедряются через конструктор (AudioEngineDeps);
 * экземпляр создаётся в композиционном корне (core/app.ts).
 */
export class AudioEngine {
  private readonly deps: AudioEngineDeps;
  /** Синтезатор нот: принадлежит движку, источником времени служит сам движок. */
  readonly synth: Synth;

  /* Аудио-состояние (бывший объект AUDIO) */
  private _ctx: AudioContext | null = null;
  private _buf: AudioBuffer | null = null;
  private _src: AudioBufferSourceNode | null = null;
  private _gain: GainNode | null = null;
  private _gainClick: GainNode | null = null;
  private _startAtCtx = 0;
  private _offset = 0;
  private _playing = false;
  private _mode: 'buf' | 'el' = 'buf';
  private _el: HTMLAudioElement | null = null;
  private _elUrl: string | null = null;
  private _silent = false;
  private _beatIdx = 0;
  private _waitingForGesture = false;

  constructor(deps: AudioEngineDeps) { this.deps = deps; this.synth = new Synth(this, deps.state); }

  private get state(): EngineState { return this.deps.state; }

  private get ui(): UiStore { return this.deps.ui; }

  /* ---- Публичное состояние: внешняя поверхность (бывш. AUDIO.*) ---- */

  get ctx(): AudioContext | null { return this._ctx; }
  get gain(): GainNode | null { return this._gain; }
  get gainClick(): GainNode | null { return this._gainClick; }
  get silent(): boolean { return this._silent; }
  get buf(): AudioBuffer | null { return this._buf; }
  set buf(v: AudioBuffer | null) { this._buf = v; }
  get playing(): boolean { return this._playing; }
  set playing(v: boolean) { this._playing = v; }
  get offset(): number { return this._offset; }
  set offset(v: number) { this._offset = v; }

  /* ---- Инициализация и разблокировка ---- */

  init(): void {
    if (this._ctx) return;
    this._ctx = this.deps.createCtx();
    this._gain = this._ctx.createGain(); this._gainClick = this._ctx.createGain();
    this._gain.connect(this._ctx.destination); this._gainClick.connect(this._ctx.destination);
    this._gain.gain.value = this.state.muted ? 0 : this.state.master;
    this._gainClick.gain.value = this.state.clickLevel;
    this._ctx.onstatechange = () => { if (this._ctx?.state === 'running' && this._waitingForGesture) { this._waitingForGesture = false; this.ui.idle(); } };
  }

  unlock(): boolean {
    if (this._ctx && this._ctx.state === 'suspended' && this.state.playing) { this._ctx.resume(); return true; }
    return false;
  }

  setWaiting(v: boolean): void { this._waitingForGesture = v; }

  /* ---- Время песни и источники ---- */

  private slow(): boolean { return this.state.rate < 0.999; }

  songTime(): number {
    return !this._playing || !this._ctx ? this._offset
      : clamp(this._mode === 'el' && this._el ? this._el.currentTime : this._ctx.currentTime - this._startAtCtx + this._offset, 0, this.state.duration || 1e9);
  }

  private stopSources(): void {
    if (this._src) { this._src.onended = null; try { this._src.stop(); } catch { /* уже остановлен */ } this._src = null; }
    this._el?.pause();
  }

  /* ---- Загрузка и микширование ---- */

  private async mixStems(stem: string): Promise<AudioBuffer> {
    const noticeMessages = getLocaleDict('notice');

    const ctx = this._ctx!;
    const stems = this.deps.song.stems;
    if (stem && stems?.has(stem)) return ctx.decodeAudioData(await stems.get(stem)!.arrayBuffer());
    const blobs = [...(stems as Map<string, Blob>).values()];
    const SLICE = 1 << 20, POOL = Math.max(1, Math.min(2, blobs.length));
    let out: AudioBuffer | null = null, done = 0, next = 0, adding: Promise<void> = Promise.resolve();
    this.ui.busy(`${noticeMessages.mixingStems} 0/${blobs.length}`);
    const add = async (buf: AudioBuffer) => {
      if (!out || buf.length > out.length) {
        const bigger = ctx.createBuffer(2, buf.length, buf.sampleRate);
        if (out) for (let c = 0; c < 2; c++) { bigger.getChannelData(c).set(out.getChannelData(c)); await breathe(); }
        out = bigger;
      }
      const L = out.getChannelData(0), R = out.getChannelData(1);
      const l = buf.getChannelData(0), r = buf.numberOfChannels > 1 ? buf.getChannelData(1) : l;
      const n = Math.min(out.length, buf.length);
      for (let k0 = 0; k0 < n; k0 += SLICE) {
        const k1 = Math.min(n, k0 + SLICE);
        for (let k = k0; k < k1; k++) { L[k] += l[k]; R[k] += r[k]; }
        await breathe();
      }
      this.ui.busy(`${noticeMessages.mixingStems} ${++done}/${blobs.length}`);
    };
    const lane = async () => {
      while (next < blobs.length) {
        const buf = await ctx.decodeAudioData(await blobs[next++].arrayBuffer());
        adding = adding.then(() => add(buf)); await adding;
      }
    };
    await Promise.all(Array.from({ length: POOL }, lane)); await adding;
    return out!;
  }

  async load(stem: string): Promise<void> {
    this.init();
    const keep = this._offset; this._silent = false;
    const song = this.deps.song;
    if (song.stems && song.stems.size)
      this._buf = await this.mixStems(stem);
    else if (song.payload && !song.audio) {
      const last = Math.max(this.state.duration || 0, ...this.state.arrs.map((a) => {
        const n = a.notes || [], c = a.chords || [];
        return Math.max(n.length ? n[n.length - 1].t || 0 : 0, c.length ? c[c.length - 1].t || 0 : 0);
      }));
      this._buf = this._ctx!.createBuffer(1, Math.ceil((Math.max(10, last) + 3) * 8000), 8000);
      this._silent = true;
    } else {
      const raw: ArrayBuffer = await song.audio!.arrayBuffer();
      this._buf = await this._ctx!.decodeAudioData(raw);
    }
    this.slowForget();
    this.state.duration = Math.max(this.state.duration, this._buf!.duration);
    this._offset = keep; this._playing = false;
    this.ui.set({ duration: this.state.duration });
  }

  private wavBlob(buf: AudioBuffer): Blob {
    const ch = Math.min(2, buf.numberOfChannels), n = buf.length, sr = buf.sampleRate;
    const out = new DataView(new ArrayBuffer(44 + n * ch * 2));
    const str = (o: number, t: string) => { for (let i = 0; i < t.length; i++) out.setUint8(o + i, t.charCodeAt(i)); };
    str(0, 'RIFF'); out.setUint32(4, 36 + n * ch * 2, true); str(8, 'WAVEfmt ');
    out.setUint16(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, ch, true);
    out.setUint32(24, sr, true); out.setUint32(28, sr * ch * 2, true); out.setUint16(32, ch * 2, true);
    out.setUint16(34, 16, true); str(36, 'data'); out.setUint32(40, n * ch * 2, true);
    const d: Float32Array[] = []; for (let c = 0; c < ch; c++) d.push(buf.getChannelData(c));
    const pcm = new Int16Array(out.buffer, 44);
    for (let i = 0, k = 0; i < n; i++) for (let c = 0; c < ch; c++) { const v = d[c][i]; pcm[k++] = v < -1 ? -32768 : v > 1 ? 32767 : Math.round(v * 32767); }
    return new Blob([out.buffer], { type: 'audio/wav' });
  }

  private slowForget(): void {
    if (this._el) { this._el.pause(); this._el.removeAttribute('src'); }
    if (this._elUrl) { URL.revokeObjectURL(this._elUrl); this._elUrl = null; }
  }

  private async slowReady(): Promise<void> {
    if (this._elUrl || !this._buf) return;

    const noticeMessages = getLocaleDict('notice');

    this.ui.busy(noticeMessages.preparingPlayback);
    await new Promise((r) => setTimeout(r, 30));
    this._elUrl = URL.createObjectURL(this.wavBlob(this._buf));
    if (!this._el) {
      this._el = new Audio(); this._el.preservesPitch = true;
      this._ctx!.createMediaElementSource(this._el).connect(this._gain!);
      this._el.onended = () => { if (this._playing && this._mode === 'el') this.songEnded(); };
    }
    this._el.src = this._elUrl;
    await new Promise<void>((res) => { this._el!.onloadedmetadata = () => res(); this._el!.onerror = () => res(); });
    this.ui.idle();
  }

  /* ---- Скорость и воспроизведение ---- */

  async setSongSpeed(r: number): Promise<void> {
    r = clamp(r, 0.2, 1);
    if (Math.abs(r - this.state.rate) < 0.001) return;
    const was = this._playing, t = this.songTime();
    if (was) this.stopSources();
    this.state.rate = r; this._offset = t; this.ui.set({ songRate: Math.round(r * 100) });
    if (this.slow()) await this.slowReady();
    if (was) this.startAt(t);
  }

  private songEnded(): void {
    if (this.state.loop) { this.startAt(Math.max(0, this.state.loopA - LOOP_LEAD)); return; }
    this._playing = false;
    this.state.playing = false; this.stopSources();
    this.synth.kill();
    const c = this.deps.camera.centerFret; this.seek(0); this.deps.camera.centerFret = c; this.ui.set({ playing: false });
  }

  private startAt(t: number): void {
    this.init(); if (!this._buf) return;
    this.stopSources();
    this._offset = clamp(t, 0, Math.max(0, this.state.duration - 0.02));
    if (this.slow() && this._elUrl && this._el) {
      this._mode = 'el'; this._el.playbackRate = this.state.rate; this._el.currentTime = this._offset;
      this._el.play().catch(() => { /* ждём жеста пользователя */ });
    } else {
      this._mode = 'buf';
      this._src = this._ctx!.createBufferSource(); this._src.buffer = this._buf; this._src.connect(this._gain!);
      this._startAtCtx = this._ctx!.currentTime; this._src.start(0, this._offset);
      this._src.onended = () => { if (this._playing && this._mode === 'buf') this.songEnded(); };
    }
    this._playing = true; this.state.playing = true; this.ui.set({ playing: true });
    this.syncBeats();
    this.synth.kill();
    this.synth.sync();
  }

  play(): void {
    this.init();
    if (this._ctx!.state === 'suspended') this._ctx!.resume();
    if (this._playing) return;
    const from = this._offset >= this.state.duration - 0.05 ? 0 : this._offset;
    if (this.slow() && !this._elUrl) { this.slowReady().then(() => { if (!this._playing) this.startAt(from); }); return; }
    this.startAt(from);
  }

  pause(): void {
    if (!this._playing) return;
    this._offset = this.songTime(); this._playing = false; this.state.playing = false;
    this.stopSources();
    this.synth.kill();
    this.ui.set({ playing: false });
  }

  seek(t: number): void {
    const was = this._playing;
    if (Math.abs(t - this.state.time) > 1.5) this.deps.camera.reset();
    this._offset = clamp(t, 0, this.state.duration || 0); this.state.time = this._offset;
    if (was) this.startAt(this._offset); else this.syncBeats();
  }

  togglePlay(): void {
    if (this._ctx && this._ctx.state === 'suspended' && this.state.playing) { this._ctx.resume(); return; }
    this.state.playing ? this.pause() : this.play();
  }

  async fadeOutPlaying(): Promise<boolean> {
    if (!this.state.playing || !this._ctx) return false;
    const c = this._ctx, now = c.currentTime;
    for (const g of [this._gain, this._gainClick, this.synth.out]) {
      if (!g) continue;
      g.gain.cancelScheduledValues(now); g.gain.setValueAtTime(g.gain.value, now); g.gain.linearRampToValueAtTime(0, now + SWITCH_FADE_LOCAL);
    }
    this.state.visDur = SWITCH_FADE_LOCAL; this.state.visTo = 0;
    await new Promise((r) => setTimeout(r, SWITCH_FADE_LOCAL * 1000 + 30));
    this.pause();
    const t = c.currentTime;
    for (const [g, v] of [[this._gain, this.state.muted ? 0 : this.state.master], [this._gainClick, this.state.clickLevel], [this.synth.out, this.state.synthLevel]] as [GainNode | null, number][]) {
      if (!g) continue; g.gain.cancelScheduledValues(t); g.gain.setValueAtTime(v, t);
    }
    this.state.vis = 0; this.state.visDur = 0;
    return true;
  }

  /* ---- Метроном ---- */

  syncBeats(): void {
    const off = this.state.offMs / 1000; this._beatIdx = 0;
    while (this._beatIdx < this.state.beats.length && this.state.beats[this._beatIdx].time + off < this.state.time - 0.05) this._beatIdx++;
  }

  pump(): void {
    this.pumpMetronome();
    this.synth.pump();
  }

  private pumpMetronome(): void {
    if (!this.state.clickOn || !this._ctx || !this._playing) return;
    const now = this.state.time - this.state.offMs / 1000;
    for (let i = this._beatIdx; i < this.state.beats.length; i++) {
      const b = this.state.beats[i], dt = b.time - now;
      if (dt > 0.25 * this.state.rate) break;
      if (dt < -0.06) continue;
      this.click(this._ctx.currentTime + Math.max(0, dt) / this.state.rate, b.measure >= 0);
      this._beatIdx = i + 1;
    }
  }

  private click(when: number, down: boolean): void {
    const c = this._ctx!, o = c.createOscillator(), g = c.createGain();
    o.type = 'square'; o.frequency.value = down ? 1568 : 1046;
    g.gain.setValueAtTime(0, when);
    g.gain.linearRampToValueAtTime(down ? 0.5 : 0.32, when + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, when + 0.055);
    o.connect(g); g.connect(this._gainClick!); o.start(when); o.stop(when + 0.07);
  }
}

/* Экземпляр движка создаётся в композиционном корне (core/app.ts). Синтезатор
 * создаётся внутри AudioEngine (движок служит его источником времени), поэтому
 * циклической зависимости с synth.ts нет. */