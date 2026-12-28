import type { Arrangement, ChordEv, ChordTemplate, Hold, LyricBlock, PhraseBar, Pill, RAnchor, RNote, SongPayload } from '../types';
import type { EngineState } from './state';
import type { UiStore } from './store';
import { clamp, lowerBound, mkNote, chordLabel } from './util';
import { FING_GAP, FING_IN, FING_MOVE, HOLD_GAP, LYR_GAP, LYR_LEAD, NAMED_TUNINGS, NOTE_NAMES, OPEN_BASS, OPEN_GTR, REPEAT_GAP } from './const';
import type { SynthTrack } from './synth';
import type { LoopController } from './loop';
import type { AudioEngine } from './audio';
import type { CameraController } from '../render/camera';
import { GuitarTuning, TuningUtils } from './tuningUtils';
import type { TauriContext } from './tauri/tauriContext';

/* ------------------------- Интерфейсы внедрения зависимостей ------------------------- */

/** Все зависимости ChartProcessor, внедряемые через конструктор. */
export interface ChartDeps {
  /** Состояние движка (STATE). */
  state: EngineState;
  /** UI-стор: публикация tune/tone/arrIdx/secIdx/lyricError. */
  ui: UiStore;
  /** Аудио-движок (ENGINE): громкость треков синтезатора, синхронизация битов. */
  engine: AudioEngine;
  /** Камера хайвэя (CAMERA): сброс при загрузке аранжировки. */
  camera: CameraController;
  /** Tauri-контекст (CONTEXT): управление питчем и NAM-эффектом гитарного хоста. */
  tauri: TauriContext;
}

/**
 * Чартовый процессор: построение чарта из payload песни (ноты, аккорды, анкоры,
 * удержания, фразы, текст), выбор аранжировки, смещение, HUD (секции/тон) и
 * координация камеры с аудио-движком.
 * Зависимости внедряются через конструктор (ChartDeps); экземпляр создаётся в композиционном корне (core/app.ts).
 */
export class ChartProcessor {
  private readonly deps: ChartDeps;
  /** Сообщение об ошибке лирики уже показано: повторять не нужно. */
  private lyricTold = false;
  private lastSec = -2;
  private lastTone: string | undefined;
  private flashTimer = 0;
  /**
   * Контроллер лупа (LOOP): сброс выделения при смене аранжировки и пересчёт границ
   * лупа при смещении. Внедряется после создания (setLoop из loop.ts), так как loop.ts
   * зависит от CHART и не может импортироваться chart.ts на этапе выполнения (цикл).
   */
  private loop: LoopController | null = null;

  constructor(deps: ChartDeps) { this.deps = deps; }

  /** Внедряет контроллер лупа; вызывается из loop.ts сразу после создания синглтона LOOP. */
  setLoop(loop: LoopController) { this.loop = loop; }

  private get state(): EngineState { return this.deps.state; }

  /** Текущая аранжировка (аналог state.currentArr, но по внедрённому состоянию). */
  private currentArr(): Arrangement | null { return this.state.arrs[this.state.arrIdx] || null; }

  resetLyricTold() { this.lyricTold = false; }
  resetHud() { this.lastSec = -2; this.lastTone = undefined; }

  anchorIdx(t: number) {
    const A = this.state.anchors; let lo = 0, hi = A.length - 1, r = 0;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (A[m].t <= t) { r = m; lo = m + 1; } else hi = m - 1; }
    return r;
  }
  handAt(t: number) {
    const H = this.state.hands; let lo = 0, hi = H.length - 1, r = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (H[m].t <= t + 0.004) { r = m; lo = m + 1; } else hi = m - 1; }
    return r >= 0 && t <= H[r].t1 + 0.004 ? r : -1;
  }
  tuningText(a: Arrangement) {
    const state = this.state;
    const open = state.nStr === 4 ? OPEN_BASS : OPEN_GTR;
    const t = open.map((_, i) => +((a.tuning || [])[i] || 0));
    const nm = (i: number) => NOTE_NAMES[(((open[i] + t[i]) % 12) + 12) % 12];
    let name = NAMED_TUNINGS[t.join(',')] || 'Custom tuning';
    if (t.every((v) => v === t[0])) name = nm(0) + ' Standard';
    else if (t[0] === t[1] - 2 && t.slice(1).every((v) => v === t[1])) name = 'Drop ' + nm(0);
    return { name, notes: open.map((_, i) => nm(i)).join(' '), capo: state.capo > 0 ? 'Capo ' + state.capo : '' };
  }

  modifyPitch() {
    const s = this.deps.ui.get();

    const pitch = !s.autoPitch
      ? s.pitch
      : TuningUtils.tuning(s.guitarType, s.guitarTuning)
          .getPitchShift(new GuitarTuning(this.currentArr()?.tuning.slice(0, this.state.nStr)));

    this.deps.tauri.GuitarHost.setPitch(pitch);
  }

  /**
   * Пересчитывает позиции нот, якорей и аккордов под строй гитары: посеместровый
   * сдвиг через TuningUtils.getStringShifts(guitar, arrangement). Метод идемпотентен —
   * всегда вычисляет значения из исходных (f0/sl0/slu0, frets0), поэтому безопасен при
   * повторных вызовах и при отключении во время воспроизведения. Объекты мутируются на
   * месте, идентичность RNote/RAnchor/Hold сохраняется (подсветка hotMem не ломается).
   * На звук не влияет: синтезатор строит партии из wire-данных, а не из state.all.
   */
  applyTuningShift() {
    const state = this.state;
    const a = this.currentArr();
    const ui = this.deps.ui.get();

    let shifts: number[] = [];
    if (state.tuningShift && a) {
      const guitar = TuningUtils.tuning(ui.guitarType, ui.guitarTuning);
      const arr = new GuitarTuning((a.tuning || []).slice(0, state.nStr));
      shifts = TuningUtils.getStringShifts(guitar, arr);
    }

    // Ноты: посеместровый сдвиг из исходных значений.
    for (const n of state.all) {
      const d = shifts[n.s] || 0;
      n.f = n.f0 + d;
      if (n.sl0 > 0) n.sl = n.sl0 + d;
      if (n.slu0 > 0) n.slu = n.slu0 + d;
    }

    // Якоря: пересчитываем ладовое окно из сдвинутых нот. Единый сдвиг (мода
    // сдвигов) не работает для drop-строя, где сдвиг различается по струнам:
    // окно должно охватывать фактические (сдвинутые) ноты, иначе камера кадрирует
    // неверный диапазон и ноты выпадают из «бокса».
    const anyShift = shifts.some((s) => s !== 0);
    if (!anyShift) {
      for (const an of state.anchors) { an.fret = an.f0; an.width = an.width0; }
    } else {
      const moved = shifts.map((s) => s !== 0);
      const minF: number[] = new Array(state.anchors.length).fill(99);
      const maxF: number[] = new Array(state.anchors.length).fill(-1);
      const anyMoved: boolean[] = new Array(state.anchors.length).fill(false);
      for (const n of state.all) {
        if (n.f <= 0) continue; // открытые струны ставятся в центр зоны и не растягивают окно
        const ai = this.anchorIdx(n.t);
        if (moved[n.s]) anyMoved[ai] = true;
        if (n.f < minF[ai]) minF[ai] = n.f;
        if (n.f > maxF[ai]) maxF[ai] = n.f;
      }
      for (let i = 0; i < state.anchors.length; i++) {
        const an = state.anchors[i];
        // Нет прижатых нот или в сегменте ничего не сдвинулось — исходное окно.
        if (!anyMoved[i] || maxF[i] < 0) { an.fret = an.f0; an.width = an.width0; continue; }
        an.fret = Math.max(1, minF[i]);
        an.width = Math.max(4, maxF[i] - minF[i] + 1);
      }
    }

    // Удержания (диаграммы аккордов) и пилюли пальцев.
    for (const h of state.holds) {
      for (let s = 0; s < h.frets0.length; s++)
        h.frets[s] = h.frets0[s] >= 0 ? h.frets0[s] + (shifts[s] || 0) : h.frets0[s];
      for (const p of h.pills) p.f = p.f0 + (shifts[p.s0] || 0);
    }

    // Диапазон ладов пересчитываем из сдвинутых нот (камера/шейи).
    state.fMin = 99; state.fMax = -1;
    for (const n of state.all) {
      if (n.f > 0) { if (n.f < state.fMin) state.fMin = n.f; if (n.f > state.fMax) state.fMax = n.f; }
    }
    if (state.fMax < 0) { state.fMin = 1; state.fMax = 4; }

    // Метки ладов: аккордовые ноты — dedup по ладу в пределах события,
    // неаккордовые — как при построении (rep инвариантен к сдвигу).
    for (const ev of state.chords) {
      const seen = new Set<number>();
      for (const n of ev.notes) { n.lab = n.f > 0 && !seen.has(n.f); seen.add(n.f); }
    }
    for (const n of state.all) {
      if (n.ch === undefined) n.lab = !n.rep && n.f > 0;
    }
    this.markRows();
  }

  /** Отмечает якоря, у которых ладовое окно меняется относительно предыдущего
   *  (для маркеров номеров ладов на переходах зон). Вызывается после любого
   *  изменения зон (applyTuningShift), чтобы маркеры соответствовали текущим окнам. */
  markRows() {
    let lastRow = -1e9;
    this.state.anchors.forEach((an, idx) => {
      an.row = false; if (idx === 0) return;
      const pv = this.state.anchors[idx - 1];
      if (an.fret === pv.fret && an.width === pv.width) return;
      if (an.t - lastRow < 0.8) return;
      lastRow = an.t; an.row = true;
    });
  }

  selectArrangement(i: number) {
    const state = this.state;
    state.arrIdx = clamp(i, 0, Math.max(0, state.arrs.length - 1));
    const a = this.currentArr(); if (!a) return;
    state.nStr = (a.name || '').toLowerCase().includes('bass') ? 4 : 6;
    state.capo = a.capo | 0;
    const tpl = a.templates || [];
    state.hands = (a.handshapes || []).map((h) => ({ t: +h.start_time, t1: +h.end_time, arp: !!h.arp, id: h.chord_id | 0 }))
      .filter((h) => h.t1 > h.t).sort((p, q) => p.t - q.t);
    const all: RNote[] = (a.notes || []).map((n) => mkNote(n, n.t, undefined));
    state.chords = [];
    let prev: ChordEv | null = null;
    (a.chords || []).forEach((c, ci) => {
      const ns = (c.notes || []).map((cn) => mkNote(cn, c.t, ci));
      const T = tpl[c.id];
      const ev: ChordEv = {
        t: +c.t, notes: ns, rep: false, sig: '', name: T ? chordLabel(T.displayName || T.display_name || T.name) : '',
        mute: ns.length > 0 && ns.every((n) => n.mt), pm: ns.length > 0 && ns.every((n) => n.pm), hold: 0,
      };
      if (!ns.length) { ev.rep = true; if (prev) { ev.mute = prev.mute; ev.pm = prev.pm; } }
      else {
        ev.sig = (c.id | 0) + '|' + ns.map((n) => n.s + ':' + n.f).sort().join(',');
        const plain = ns.every((n) => n.sus < 0.25 && n.sl < 0 && n.slu < 0 && !n.bn);
        if (prev && prev.sig === ev.sig && plain) {
          const h0 = this.handAt(prev.t), h1 = this.handAt(ev.t);
          ev.rep = h1 >= 0 ? h0 === h1 && ev.t - prev.t < 2.5 : ev.t - prev.t < 0.6;
        }
        if (c.hd && prev) ev.rep = true;
        const seen = new Set<number>();
        for (const n of ns) { n.hide = ev.rep; n.lab = n.f > 0 && !seen.has(n.f); seen.add(n.f); all.push(n); }
      }
      state.chords.push(ev);
      if (ns.length) prev = ev;
    });
    state.all = all.sort((p, q) => p.t - q.t || p.s - q.s);
    const last: (RNote | null)[] = new Array(8).fill(null);
    for (const n of state.all) { const p = last[n.s]; if (p && p.ln && n.t <= p.t + p.sus + 0.06) n.linked = true; last[n.s] = n; }
    let prevSig: string | null = null, prevT = -Infinity, start = 0;
    for (let j = 1; j <= state.all.length; j++) {
      if (j < state.all.length && state.all[j].t === state.all[j - 1].t) continue;
      const parts: string[] = []; let chord = false;
      for (let k = start; k < j; k++) { const n = state.all[k]; if (n.ch !== undefined) chord = true; parts.push(n.s + ':' + n.f); }
      const sig = parts.sort().join('|'), t0 = state.all[start].t;
      const rep = !chord && prevSig !== null && sig === prevSig && t0 - prevT <= REPEAT_GAP;
      if (!chord) for (let k = start; k < j; k++) { state.all[k].rep = rep; state.all[k].lab = !rep && state.all[k].f > 0; }
      prevSig = chord ? null : sig; prevT = t0; start = j;
    }
    state.maxSus = 0; state.fMin = 99; state.fMax = -1;
    for (const n of state.all) {
      if (n.sus > state.maxSus) state.maxSus = n.sus;
      if (n.f > 0) { if (n.f < state.fMin) state.fMin = n.f; if (n.f > state.fMax) state.fMax = n.f; }
    }
    if (state.fMax < 0) { state.fMin = 1; state.fMax = 4; }
    state.anchors = (a.anchors || []).map<RAnchor>((x) => ({ t: +x.time, fret: clamp(x.fret | 0, 1, 24), f0: clamp(x.fret | 0, 1, 24), width: clamp((x.width | 0) || 4, 1, 24), width0: clamp((x.width | 0) || 4, 1, 24), row: false })).sort((p, q) => p.t - q.t);
    if (!state.anchors.length) state.anchors = [{ t: 0, fret: clamp(state.fMin, 1, 21), f0: clamp(state.fMin, 1, 21), width: 4, width0: 4, row: false }];
    this.buildHolds(tpl);
    this.applyTuningShift();

    // Установка громкости треков синтезатора
    this.deps.engine.synth.list()
      .forEach((t: SynthTrack) => {
        let isCurArr = t.arrangement?.name == a.name;
        let isBass = /bass/i.test(t.arrangement?.name || '');

        if (isBass)
          t.setLevel(isCurArr ? 0.8 : 0.6);
        else
          t.setLevel(isCurArr ? 1 : 0.8);
      });

    this.loop?.clearLoopBars();
    this.buildPhrases();

    this.modifyPitch();

    if (!this.deps.camera.keepOnLoad) this.deps.camera.reset();
    state.tones = { base: a.tones?.base || '', changes: a.tones?.changes || [], names: a.tones?.names || {} };
    const T = this.tuningText(a); state.tuneNames = T.notes.split(' ');
    this.deps.ui.set({ arrIdx: state.arrIdx, tuning: T, toneChanges: state.tones.changes.map((c) => ({ t: c.t })), tabRev: this.deps.ui.get().tabRev + 1, tone: null });
    this.applyOffset(state.offMs);
  }
  private buildHolds(tpl: ChordTemplate[]) {
    const state = this.state;
    const out: Hold[] = [];
    const played = (a: number, b: number) => { const i = lowerBound(state.all, 't', a + 0.03); return i < state.all.length && state.all[i].t < b - 0.03; };
    for (const h of state.hands) {
      const T = tpl[h.id]; if (!T) continue;
      const fr = T.frets || [], fg = T.fingers || [], name = chordLabel(T.displayName || T.display_name || T.name);
      const by = new Map<string, Pill>();
      for (let s = 0; s < fr.length && s < state.nStr; s++) {
        if (!(fr[s] > 0) || !(fg[s] >= 0)) continue;
        const k = fg[s] + ':' + fr[s], m = by.get(k);
        if (m) { m.s0 = Math.min(m.s0, s); m.s1 = Math.max(m.s1, s); }
        else by.set(k, { g: fg[s] === 0 ? 'T' : String(fg[s]), f: fr[s], f0: fr[s], s0: s, s1: s });
      }
      if (!by.size && !name) continue;
      const sig = name + '|' + fr.join(',') + '|' + fg.join(',');
      const p = out[out.length - 1];
      if (p && p.sig === sig && h.t - p.t1 <= HOLD_GAP && !played(p.t1, h.t)) { p.t1 = h.t1; continue; }
      out.push({ t: h.t, t1: h.t1, sig, name, pills: [...by.values()], frets: fr.slice(0, state.nStr), frets0: fr.slice(0, state.nStr), link: false, in0: h.t - FING_IN });
    }
    for (let i = 0; i < out.length; i++) {
      const h = out[i], q = out[i - 1], gap = q ? h.t - q.t1 : 1e9;
      h.link = gap <= FING_GAP;
      h.in0 = h.link ? h.t - Math.min(FING_MOVE, Math.max(gap, 0.12)) : h.t - FING_IN;
      if (q && h.in0 <= q.in0) h.in0 = q.in0 + 0.001;
    }
    state.holds = out;
    for (const ev of state.chords) {
      ev.hold = 0; if (!ev.name) continue;
      const h = out[lowerBound(out, 't', ev.t + 0.01) - 1];
      if (h && ev.t <= h.t1 + 0.01 && h.name === ev.name) ev.hold = ev.t > h.t + 0.02 ? 2 : 1;
    }
    const hs = new Set<number>();
    for (const n of state.all) if (!n.linked) hs.add(n.t);
    for (const c of state.chords) hs.add(c.t);
    state.hits = [...hs].sort((p, q) => p - q);
  }
  hitFlash(t: number) {
    const H = this.state.hits; let lo = 0, hi = H.length - 1, r = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (H[m] <= t) { r = m; lo = m + 1; } else hi = m - 1; }
    if (r < 0) return 0;
    const d = t - H[r]; return d < 0.12 ? 1 - d / 0.12 : 0;
  }
  buildPhrases() {
    const state = this.state;
    const a = this.currentArr(); state.phrases = []; state.phReal = false; if (!a) return;
    const src = (a.phrases || []).filter((p) => +p.end_time > +p.start_time);
    if (src.length > 1) {
      let mx = 1; for (const p of src) mx = Math.max(mx, p.max_difficulty | 0);
      state.phrases = src.map<PhraseBar>((p) => ({ t0: +p.start_time, t1: +p.end_time, lv: (p.max_difficulty | 0) > 0 ? (p.max_difficulty | 0) / mx : 0 }));
      state.phReal = true; return;
    }
    const D = state.duration || (state.all.length ? state.all[state.all.length - 1].t + 4 : 0);
    if (D <= 0) return;
    const cuts = new Set<number>([0]), secT = state.sections.map((s) => +s.time);
    let si = 0, cnt = 0;
    const downs = state.beats.filter((b) => b.measure >= 0);
    if (downs.length > 4) {
      for (const b of downs) {
        let crossed = false;
        while (si < secT.length && secT[si] <= b.time + 0.02) { si++; crossed = true; }
        if (crossed) { cnt = 0; cuts.add(+b.time.toFixed(3)); } else if (++cnt % 4 === 0) cuts.add(+b.time.toFixed(3));
      }
    } else { for (let x = 8; x < D; x += 8) cuts.add(x); for (const x of secT) cuts.add(x); }
    const ts = [...cuts].filter((x) => x >= 0 && x < D - 0.5).sort((p, q) => p - q);
    const ph: PhraseBar[] = [];
    for (let i = 0; i < ts.length; i++) {
      const t0 = ts[i], t1 = i + 1 < ts.length ? ts[i + 1] : D;
      if (t1 - t0 < 0.4) { if (ph.length) ph[ph.length - 1].t1 = t1; continue; }
      ph.push({ t0, t1, lv: 0, w: 0 });
    }
    let pi = 0, lastT = -1;
    for (const n of state.all) {
      while (pi < ph.length - 1 && n.t0 >= ph[pi].t1) pi++;
      if (!ph[pi] || n.t0 < ph[pi].t0) continue;
      ph[pi].w = (ph[pi].w || 0) + (n.t0 === lastT ? 0.35 : 1) + (n.ho || n.po || n.tp || n.bn || n.sl > 0 || n.hm || n.hp ? 0.5 : 0);
      lastT = n.t0;
    }
    const dens = ph.map((p) => (p.w || 0) / (p.t1 - p.t0)).filter((x) => x > 0).sort((p, q) => p - q);
    const ref = dens.length ? dens[Math.min(dens.length - 1, Math.floor(dens.length * 0.92))] : 1;
    for (const p of ph) { const d = (p.w || 0) / (p.t1 - p.t0); p.lv = d > 0 ? 0.22 + 0.78 * Math.min(1, d / ref) : 0; }
    state.phrases = ph;
  }
  buildLyricPairs() {
    const state = this.state;
    const L = state.lyrics, blocks: LyricBlock[] = [];
    for (let i = 0; i < L.length;) {
      const b: LyricBlock = { lines: [L[i++]], show: 0, end: 0, gone: 0, adv: [] };
      while (i < L.length && L[i].t - L[i - 1].end <= LYR_GAP) b.lines.push(L[i++]);
      blocks.push(b);
    }
    for (const b of blocks) {
      const n = b.lines.length;
      b.show = b.lines[0].t - LYR_LEAD; b.end = b.lines[n - 1].end; b.gone = b.end + 1;
      b.adv = b.lines.slice(0, -1).map((ln, i) => Math.max(ln.t, Math.min(ln.end + 0.15, b.lines[i + 1].t)));
    }
    state.lyrPairs = blocks;
  }
  loadSongData(d: SongPayload) {
    const state = this.state;
    state.meta = d.meta || {};
    state.arrs = (d.arrangements || []).filter((a) => (a.notes || []).length || (a.chords || []).length);
    state.beats = (d.beats || []).slice().sort((a, b) => a.time - b.time);
    state.sections = (d.sections || []).slice().sort((a, b) => a.time - b.time);
    state.stems = d.stems || [];
    state.lyrics = ((d.lyrics && d.lyrics.lines) || []).slice().sort((a, b) => a.t - b.t);
    const lerr = (d.lyrics && d.lyrics.error) || '';
    if (lerr && !this.lyricTold) {
      this.lyricTold = true; state.lyrics = [];
      this.deps.ui.set({ lyricError: lerr.charAt(0).toUpperCase() + lerr.slice(1) + '. Lyrics are hidden - repair them with Sync lyrics.' });
      setTimeout(() => this.deps.ui.set({ lyricError: '' }), 12000);
    } else { state.lyrics = lerr ? [] : state.lyrics; this.deps.ui.set({ lyricError: '' }); }
    for (const ln of state.lyrics) {
      if (!ln.syl || !ln.syl.length) ln.syl = [[ln.t, Math.max(0.2, (ln.end || ln.t + 2) - ln.t), ln.text]];
      if (!(ln.end > ln.t)) ln.end = ln.t + 2;
    }
    this.buildLyricPairs();
    this.deps.ui.set({ arrs: state.arrs.map((a) => ({ name: a.name })), sections: state.sections, stems: state.stems.map((s) => ({ id: s.id })) });
  }
  applyOffset(ms: number) {
    const state = this.state;
    state.offMs = Math.round(ms); this.deps.ui.set({ offMs: state.offMs }); this.resetHud();
    if (state.clickOn)
      this.deps.engine.syncBeats();

    this.deps.engine.synth.kill();
    this.deps.engine.synth.sync();

    const sel = this.loop?.sel;
    if (state.loopSel && sel && sel.i0 >= 0 && state.phrases[sel.i1]) {
      state.loopA = Math.max(0, state.phrases[sel.i0].t0 + state.offMs / 1000);
      state.loopB = state.phrases[sel.i1].t1 + state.offMs / 1000;
    }
  }
  toneKeyAt(tc: number) { const state = this.state; let k = state.tones.base || ''; for (const c of state.tones.changes) { if (c.t > tc) break; k = c.name; } return k; }
  toneLabel(k: string) { const n = this.state.tones.names[k]; return n ? n.real || n.raw : k; }
  updateHud(time: number, tc: number) {
    const s = this.sectionAt(time), idx = s ? s.idx : -1;
    if (idx !== this.lastSec) { this.lastSec = idx; this.deps.ui.set({ secIdx: idx, secName: s ? secLabelLocal(s.name) || '—' : '' }); }
    const key = this.toneKeyAt(tc);
    if (key !== this.lastTone) {
      const first = this.lastTone === undefined; this.lastTone = key;
      if (key) {
        // Смена тона
        const nm = this.state.tones.names[key] || { raw: key, real: '' };
        this.deps.tauri.GuitarHost.setToneSwitcherEffect(nm.descriptors?.at(0) || '');
        this.deps.ui.set({ tone: { label: nm.real || nm.raw, raw: nm.raw, descriptors: nm.descriptors, flash: true, first } });
        clearTimeout(this.flashTimer);
        this.flashTimer = window.setTimeout(() => { const t = this.deps.ui.get().tone; if (t) this.deps.ui.set({ tone: { ...t, flash: false } }); }, 3500);
      }
      else {
        this.deps.tauri.GuitarHost.setToneSwitcherEffect('Default');
        this.deps.ui.set({ tone: null });
      }
    }
  }
  sectionAt(t: number) {
    const state = this.state;
    const s = state.sections; if (!s.length) return null;
    const off = state.offMs / 1000; let idx = 0;
    for (let i = 0; i < s.length; i++) if (s[i].time + off <= t + 0.001) idx = i;
    return { idx, start: Math.max(0, s[idx].time + off), end: idx + 1 < s.length ? s[idx + 1].time + off : state.duration, name: s[idx].name };
  }
}

const secLabelLocal = (n: string) => String(n || '').replace(/[_-]+/g, ' ').trim();

/* Экземпляр чартового процессора создаётся в композиционном корне (core/app.ts):
 * session, frame и UI работают с одним и тем же чартом. */