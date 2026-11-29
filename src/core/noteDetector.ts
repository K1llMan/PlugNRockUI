import type { RNote } from "../types";
import { HARMONIC, OPEN_BASS, OPEN_GTR } from "./const";
import { clamp, lowerBound, sstep, sustained } from "./util";
import type { EngineState } from "./state";
import type { GuitarHostWsClient } from "./websocket/guitarHostWsClient";

interface Sounding { n: RNote; age: number; held: boolean; u: number };

export class NotesDetector {
  private state: EngineState;
  private guitarHost: GuitarHostWsClient;

  constructor(state: EngineState, guitarHost: GuitarHostWsClient) {
    this.state = state;
    this.guitarHost = guitarHost;
  }

  private openMidi(tuning: number[], bass = false): number[] {
    const base = bass ? OPEN_BASS : OPEN_GTR;
    return tuning.map((off, i) => (base[i] ?? 40) + off);
  }

  private noteMidi(n: RNote, open: number[], capo = 0, u = 0): number {
    const s = clamp(n.s, 0, open.length - 1);
    const base = open[s] + capo;                    // capo — см. п.5
    const f = Math.max(0, n.f);                     // f <= 0 = открытая
    let m = n.hm && f > 0 ? base + (HARMONIC[f] ?? f) : base + f;
    if (n.hp) m += 12;                              // pinch harmonic — приближённо
    if (n.sl > 0 && n.sus > 0) m = base + f + (n.sl - f) * clamp(u, 0, 1);
    if (n.bn) m += n.bn * sstep(u / 0.45);
    return m;                                       // дробное значение — это нормально
  }

  private chartNotes(): { note: RNote, midi: number }[] {
    const st = this.state;
    if (st.arrs.length < 1)
      return [];
    
    const arr = st.arrs[st.arrIdx];

    const open = this.openMidi(arr.tuning, /bass/i.test(arr.name));

    const t = st.time - st.offMs / 1000;
    const out: Sounding[] = [], seen = new Set<number>();
    for (let i = lowerBound(st.all, 't', t + 1e-6) - 1; i >= 0; i--) {
      const n = st.all[i], age = t - n.t;
      if (age > Math.max(1, st.maxSus + 0.1)) 
        break;
      const s = clamp(n.s, 0, st.nStr - 1);
      if (seen.has(s)) 
        continue;
      seen.add(s);
      const held = sustained(n) && age < n.sus;
      if (n.mt || (age > 1 && !held)) 
        continue;     // заглушена / погасла
      out.push({ n, age, held, u: held ? age / Math.max(n.sus, 1e-6) : 0 });
    }

    return out.map(s => ({
      note: s.n,
      midi: this.noteMidi(s.n, open, st.capo, s.u)
    }));
  }

  notes(): RNote[] {
    return this.guitarHost.isNotesPlaying(
      this.chartNotes()
    );
  }
}