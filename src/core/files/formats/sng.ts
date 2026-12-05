import { inflateZlib } from "./psarc.js";
import type { IFileSource } from "../interfaces.js";
import type {
  Arrangement,
  ChordTemplate,
  WireChord,
  WireNote,
} from "../../../types.js";

const PC_KEY = hex(
  "CB648DF3D12A16BF71701414E69619EC171CCA5D2A142E3E59DE7ADDA18A3A30",
);
const MAC_KEY = hex(
  "9821330E34B91F70D0A48CBD625993126970CEA09192C0E6CDA676CC9838289D",
);

function hex(s: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(s.substring(i * 2, i * 2 + 2), 16);
  }
  return out;
}

// NoteMask bits (Types/Masks.fs)
const M_CHORD = 0x00000002;
const M_OPEN = 0x00000004;
const M_FRETHANDMUTE = 0x00000008;
const M_TREMOLO = 0x00000010;
const M_HARMONIC = 0x00000020;
const M_PALMMUTE = 0x00000040;
const M_SLAP = 0x00000080;
const M_PLUCK = 0x00000100;
const M_HAMMERON = 0x00000200;
const M_PULLOFF = 0x00000400;
const M_SLIDE = 0x00000800;
const M_BEND = 0x00001000;
const M_SUSTAIN = 0x00002000;
const M_TAP = 0x00004000;
const M_PINCHHARMONIC = 0x00008000;
const M_VIBRATO = 0x00010000;
const M_MUTE = 0x00020000;
const M_IGNORE = 0x00040000;
const M_HIGHDENSITY = 0x00200000;
const M_UNPITCHEDSLIDE = 0x00400000;
const M_ACCENT = 0x04000000;
const M_CHORDNOTES = 0x01000000;
const M_PARENT = 0x08000000;
const M_ARPEGGIO = 0x20000000;
const M_CHORDPANEL = 0x80000000;

void (M_CHORD | M_OPEN | M_SLIDE | M_BEND | M_SUSTAIN | M_UNPITCHEDSLIDE | M_ARPEGGIO | M_CHORDPANEL);

const utf8 = new TextDecoder("utf-8", { fatal: false });
const latin1 = new TextDecoder("latin1");

export type SngPlatform = "pc" | "mac";

export interface SngBeat {
  Time: number;
  Measure: number;
  Beat: number;
  PhraseIteration: number;
  Mask: number;
}

export interface SngPhrase {
  Solo: number;
  Disparity: number;
  Ignore: number;
  MaxDifficulty: number;
  IterationCount: number;
  Name: string;
}

export interface SngChordTemplate {
  Mask: number;
  Frets: number[];
  Fingers: number[];
  Notes: number[];
  Name: string;
}

export interface SngBendValue {
  Time: number;
  Step: number;
}

export interface SngBendData32 {
  BendValues: SngBendValue[];
  UsedCount: number;
}

export interface SngChordNotes {
  Mask: number[];
  BendData: SngBendData32[];
  SlideTo: number[];
  SlideUnpitchTo: number[];
  Vibrato: number[];
}

export interface SngVocal {
  Time: number;
  Note: number;
  Length: number;
  Lyric: string;
}

export interface SngSymbolTexture {
  Font: string;
  FontPathLength: number;
  Width: number;
  Height: number;
}

export interface SngSymbolDef {
  Symbol: string;
  Outer: number[];
  Inner: number[];
}

export interface SngPhraseIteration {
  PhraseId: number;
  StartTime: number;
  EndTime: number;
  Difficulty: number[];
}

export interface SngPhraseExtra {
  PhraseId: number;
  Difficulty: number;
  Empty: number;
  LevelJump: number;
  Redundant: number;
}

export interface SngNewLinkedDifficulty {
  LevelBreak: number;
  NLDPhrases: number[];
}

export interface SngAction {
  Time: number;
  ActionName: string;
}

export interface SngEvent {
  Time: number;
  Name: string;
}

export interface SngTone {
  Time: number;
  ToneId: number;
}

export interface SngDna {
  Time: number;
  DnaId: number;
}

export interface SngSection {
  Name: string;
  Number: number;
  StartTime: number;
  EndTime: number;
  StartPhraseIterationId: number;
  EndPhraseIterationId: number;
  StringMask: number[];
}

export interface SngAnchor {
  StartTime: number;
  EndTime: number;
  FirstNoteTime: number;
  LastNoteTime: number;
  FretId: number;
  Width: number;
  PhraseIterationId: number;
}

export interface SngAnchorExtension {
  BeatTime: number;
  FretId: number;
}

export interface SngFingerprint {
  ChordId: number;
  StartTime: number;
  EndTime: number;
  FirstNoteTime: number;
  LastNoteTime: number;
}

export interface SngNoteRecord {
  Mask: number;
  Flags: number;
  Hash: number;
  Time: number;
  StringIndex: number;
  Fret: number;
  AnchorFret: number;
  AnchorWidth: number;
  ChordId: number;
  ChordNotesId: number;
  PhraseId: number;
  PhraseIterationId: number;
  FingerPrintId: [number, number];
  NextIterNote: number;
  PrevIterNote: number;
  ParentPrevNote: number;
  SlideTo: number;
  SlideUnpitchTo: number;
  LeftHand: number;
  Tap: number;
  PickDirection: number;
  Slap: number;
  Pluck: number;
  Vibrato: number;
  Sustain: number;
  MaxBend: number;
  BendData: SngBendValue[];
}

export interface SngLevel {
  Difficulty: number;
  Anchors: SngAnchor[];
  AnchorExtensions: SngAnchorExtension[];
  HandShapes: SngFingerprint[];
  Arpeggios: SngFingerprint[];
  Notes: SngNoteRecord[];
  AvgNotesPerIter: number[];
  NotesInIterExclIgnored: number[];
  NotesInIterAll: number[];
}

export interface SngMetaData {
  MaxScore: number;
  MaxNotesAndChords: number;
  MaxNotesAndChordsReal: number;
  PointsPerNote: number;
  FirstBeatLength: number;
  StartTime: number;
  CapoFretId: number;
  LastConversionDateTime: string;
  Part: number;
  SongLength: number;
  Tuning: number[];
  FirstNoteTime: number;
  MaxDifficulty: number;
}

export interface SngData {
  Beats: SngBeat[];
  Phrases: SngPhrase[];
  Chords: SngChordTemplate[];
  ChordNotes: SngChordNotes[];
  Vocals: SngVocal[];
  SymbolsHeaders?: number[][];
  SymbolsTextures?: SngSymbolTexture[];
  SymbolDefinitions?: SngSymbolDef[];
  PhraseIterations: SngPhraseIteration[];
  PhraseExtraInfo: SngPhraseExtra[];
  NewLinkedDifficulties: SngNewLinkedDifficulty[];
  Actions: SngAction[];
  Events: SngEvent[];
  Tones: SngTone[];
  DNAs: SngDna[];
  Sections: SngSection[];
  Levels: SngLevel[];
  MetaData: SngMetaData;
}

export async function decryptSng(
  data: Uint8Array,
  platform: SngPlatform = "pc",
): Promise<Uint8Array> {
  if (data.length < 32) throw new Error("SNG file too small");
  const iv = data.slice(8, 24);
  const keyBytes = platform === "mac" ? MAC_KEY : PC_KEY;
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    "AES-CTR",
    false,
    ["decrypt"],
  );
  const dec = new Uint8Array(
    await crypto.subtle.decrypt(
      { name: "AES-CTR", counter: iv, length: 128 },
      key,
      data.slice(24),
    ),
  );
  const want =
    (dec[0] | (dec[1] << 8) | (dec[2] << 16) | (dec[3] << 24)) >>> 0;
  let out: Uint8Array;
  try {
    out = await inflateZlib(dec.slice(4), want);
  } catch {
    out = await inflateZlib(dec.slice(4, dec.length - 56), want);
  }
  if (want && out.length !== want) {
    throw new Error(
      `SNG size mismatch: header says ${want}, inflated ${out.length}`,
    );
  }
  return out;
}

export async function sngIsSigned(
  data: Uint8Array,
  platform: SngPlatform = "pc",
): Promise<boolean> {
  if (data.length < 24 + 4 + 56 + 8) return false;
  const tail = data.subarray(data.length - 56);
  if (tail.every((b) => b === 0)) return false;
  const iv = data.slice(8, 24);
  const keyBytes = platform === "mac" ? MAC_KEY : PC_KEY;
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    "AES-CTR",
    false,
    ["decrypt"],
  );
  const dec = new Uint8Array(
    await crypto.subtle.decrypt(
      { name: "AES-CTR", counter: iv, length: 128 },
      key,
      data.slice(24),
    ),
  );
  const want =
    (dec[0] | (dec[1] << 8) | (dec[2] << 16) | (dec[3] << 24)) >>> 0;
  let out: Uint8Array;
  try {
    out = await inflateZlib(dec.slice(4, dec.length - 56), want);
  } catch {
    return false;
  }
  if (!want || out.length !== want) return false;
  let a = 1;
  let b = 0;
  for (let i = 0; i < out.length; i++) {
    a = (a + out[i]) % 65521;
    b = (b + a) % 65521;
  }
  const adler = ((b << 16) | a) >>> 0;
  const e = dec.length - 56;
  const stored =
    ((dec[e - 4] << 24) |
      (dec[e - 3] << 16) |
      (dec[e - 2] << 8) |
      dec[e - 1]) >>>
    0;
  return adler === stored;
}

class BinaryReader {
  private readonly b: Uint8Array;
  private readonly dv: DataView;
  public p = 0;

  constructor(bytes: Uint8Array) {
    this.b = bytes;
    this.dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  i8(): number {
    return this.dv.getInt8(this.p++);
  }

  u8(): number {
    return this.dv.getUint8(this.p++);
  }

  i16(): number {
    const v = this.dv.getInt16(this.p, true);
    this.p += 2;
    return v;
  }

  u16(): number {
    const v = this.dv.getUint16(this.p, true);
    this.p += 2;
    return v;
  }

  i32(): number {
    const v = this.dv.getInt32(this.p, true);
    this.p += 4;
    return v;
  }

  u32(): number {
    const v = this.dv.getUint32(this.p, true);
    this.p += 4;
    return v;
  }

  f32(): number {
    const v = this.dv.getFloat32(this.p, true);
    this.p += 4;
    return v;
  }

  f64(): number {
    const v = this.dv.getFloat64(this.p, true);
    this.p += 8;
    return v;
  }

  skip(n: number): void {
    this.p += n;
  }

  s(n: number): string {
    const raw = this.b.subarray(this.p, this.p + n);
    this.p += n;
    const z = raw.indexOf(0);
    const cut = z >= 0 ? raw.subarray(0, z) : raw;
    try {
      return utf8.decode(cut);
    } catch {
      return latin1.decode(cut);
    }
  }

  arr<T>(fn: (r: BinaryReader) => T): T[] {
    const n = this.i32();
    const out: T[] = [];
    for (let i = 0; i < n; i++) out.push(fn(this));
    return out;
  }
}

const beat = (r: BinaryReader): SngBeat => ({
  Time: r.f32(),
  Measure: r.i16(),
  Beat: r.i16(),
  PhraseIteration: r.i32(),
  Mask: r.i32(),
});

const phrase = (r: BinaryReader): SngPhrase => {
  const Solo = r.i8();
  const Disparity = r.i8();
  const Ignore = r.i8();
  r.skip(1);
  return {
    Solo,
    Disparity,
    Ignore,
    MaxDifficulty: r.i32(),
    IterationCount: r.i32(),
    Name: r.s(32),
  };
};

const chordTemplate = (r: BinaryReader): SngChordTemplate => ({
  Mask: r.u32(),
  Frets: [r.i8(), r.i8(), r.i8(), r.i8(), r.i8(), r.i8()],
  Fingers: [r.i8(), r.i8(), r.i8(), r.i8(), r.i8(), r.i8()],
  Notes: [r.i32(), r.i32(), r.i32(), r.i32(), r.i32(), r.i32()],
  Name: r.s(32),
});

const bendValue = (r: BinaryReader): SngBendValue => {
  const Time = r.f32();
  const Step = r.f32();
  r.skip(4);
  return { Time, Step };
};

const bendData32 = (r: BinaryReader): SngBendData32 => ({
  BendValues: Array.from({ length: 32 }, () => bendValue(r)),
  UsedCount: r.i32(),
});

const chordNotes = (r: BinaryReader): SngChordNotes => ({
  Mask: [r.u32(), r.u32(), r.u32(), r.u32(), r.u32(), r.u32()],
  BendData: Array.from({ length: 6 }, () => bendData32(r)),
  SlideTo: [r.i8(), r.i8(), r.i8(), r.i8(), r.i8(), r.i8()],
  SlideUnpitchTo: [r.i8(), r.i8(), r.i8(), r.i8(), r.i8(), r.i8()],
  Vibrato: [r.i16(), r.i16(), r.i16(), r.i16(), r.i16(), r.i16()],
});

const vocal = (r: BinaryReader): SngVocal => ({
  Time: r.f32(),
  Note: r.i32(),
  Length: r.f32(),
  Lyric: r.s(48),
});

const symHeader = (r: BinaryReader): number[] =>
  Array.from({ length: 8 }, () => r.i32());

const symTexture = (r: BinaryReader): SngSymbolTexture => {
  const Font = r.s(128);
  const FontPathLength = r.i32();
  r.skip(4);
  return { Font, FontPathLength, Width: r.i32(), Height: r.i32() };
};

const rect = (r: BinaryReader): number[] => [
  r.f32(),
  r.f32(),
  r.f32(),
  r.f32(),
];

const symDef = (r: BinaryReader): SngSymbolDef => ({
  Symbol: r.s(12),
  Outer: rect(r),
  Inner: rect(r),
});

const phraseIter = (r: BinaryReader): SngPhraseIteration => ({
  PhraseId: r.i32(),
  StartTime: r.f32(),
  EndTime: r.f32(),
  Difficulty: [r.i32(), r.i32(), r.i32()],
});

const phraseExtra = (r: BinaryReader): SngPhraseExtra => {
  const d: SngPhraseExtra = {
    PhraseId: r.i32(),
    Difficulty: r.i32(),
    Empty: r.i32(),
    LevelJump: r.i8(),
    Redundant: r.i16(),
  };
  r.skip(1);
  return d;
};

const nld = (r: BinaryReader): SngNewLinkedDifficulty => ({
  LevelBreak: r.i32(),
  NLDPhrases: r.arr((x) => x.i32()),
});

const action = (r: BinaryReader): SngAction => ({
  Time: r.f32(),
  ActionName: r.s(256),
});

const event = (r: BinaryReader): SngEvent => ({
  Time: r.f32(),
  Name: r.s(256),
});

const tone = (r: BinaryReader): SngTone => ({
  Time: r.f32(),
  ToneId: r.i32(),
});

const dna = (r: BinaryReader): SngDna => ({
  Time: r.f32(),
  DnaId: r.i32(),
});

const section = (r: BinaryReader): SngSection => ({
  Name: r.s(32),
  Number: r.i32(),
  StartTime: r.f32(),
  EndTime: r.f32(),
  StartPhraseIterationId: r.i32(),
  EndPhraseIterationId: r.i32(),
  StringMask: Array.from({ length: 36 }, () => r.i8()),
});

const anchor = (r: BinaryReader): SngAnchor => {
  const StartTime = r.f32();
  const EndTime = r.f32();
  const FirstNoteTime = r.f32();
  const LastNoteTime = r.f32();
  const FretId = r.i8();
  r.skip(3);
  return {
    StartTime,
    EndTime,
    FirstNoteTime,
    LastNoteTime,
    FretId,
    Width: r.i32(),
    PhraseIterationId: r.i32(),
  };
};

const anchorExt = (r: BinaryReader): SngAnchorExtension => {
  const BeatTime = r.f32();
  const FretId = r.i8();
  r.skip(7);
  return { BeatTime, FretId };
};

const fingerprint = (r: BinaryReader): SngFingerprint => ({
  ChordId: r.i32(),
  StartTime: r.f32(),
  EndTime: r.f32(),
  FirstNoteTime: r.f32(),
  LastNoteTime: r.f32(),
});

const note = (r: BinaryReader): SngNoteRecord => ({
  Mask: r.u32(),
  Flags: r.u32(),
  Hash: r.u32(),
  Time: r.f32(),
  StringIndex: r.i8(),
  Fret: r.i8(),
  AnchorFret: r.i8(),
  AnchorWidth: r.i8(),
  ChordId: r.i32(),
  ChordNotesId: r.i32(),
  PhraseId: r.i32(),
  PhraseIterationId: r.i32(),
  FingerPrintId: [r.i16(), r.i16()],
  NextIterNote: r.i16(),
  PrevIterNote: r.i16(),
  ParentPrevNote: r.i16(),
  SlideTo: r.i8(),
  SlideUnpitchTo: r.i8(),
  LeftHand: r.i8(),
  Tap: r.i8(),
  PickDirection: r.i8(),
  Slap: r.i8(),
  Pluck: r.i8(),
  Vibrato: r.i16(),
  Sustain: r.f32(),
  MaxBend: r.f32(),
  BendData: r.arr(bendValue),
});

const level = (r: BinaryReader): SngLevel => ({
  Difficulty: r.i32(),
  Anchors: r.arr(anchor),
  AnchorExtensions: r.arr(anchorExt),
  HandShapes: r.arr(fingerprint),
  Arpeggios: r.arr(fingerprint),
  Notes: r.arr(note),
  AvgNotesPerIter: r.arr((x) => x.f32()),
  NotesInIterExclIgnored: r.arr((x) => x.i32()),
  NotesInIterAll: r.arr((x) => x.i32()),
});

const metadata = (r: BinaryReader): SngMetaData => {
  const MaxScore = r.f64();
  const MaxNotesAndChords = r.f64();
  const MaxNotesAndChordsReal = r.f64();
  const PointsPerNote = r.f64();
  const FirstBeatLength = r.f32();
  const StartTime = r.f32();
  const CapoFretId = r.i8();
  const LastConversionDateTime = r.s(32);
  const Part = r.i16();
  const SongLength = r.f32();
  const Tuning = r.arr((x) => x.i16());
  r.f32();
  const FirstNoteTime = r.f32();
  const MaxDifficulty = r.i32();
  return {
    MaxScore,
    MaxNotesAndChords,
    MaxNotesAndChordsReal,
    PointsPerNote,
    FirstBeatLength,
    StartTime,
    CapoFretId,
    LastConversionDateTime,
    Part,
    SongLength,
    Tuning,
    FirstNoteTime,
    MaxDifficulty,
  };
};

export async function readSng(
  bytes: Uint8Array,
  platform: SngPlatform = "pc",
): Promise<SngData> {
  const body = await decryptSng(bytes, platform);
  const r = new BinaryReader(body);

  const Beats = r.arr(beat);
  const Phrases = r.arr(phrase);
  const Chords = r.arr(chordTemplate);
  const ChordNotes = r.arr(chordNotes);
  const Vocals = r.arr(vocal);

  let SymbolsHeaders: number[][] | undefined;
  let SymbolsTextures: SngSymbolTexture[] | undefined;
  let SymbolDefinitions: SngSymbolDef[] | undefined;

  if (Vocals.length) {
    SymbolsHeaders = r.arr(symHeader);
    SymbolsTextures = r.arr(symTexture);
    SymbolDefinitions = r.arr(symDef);
  }

  const PhraseIterations = r.arr(phraseIter);
  const PhraseExtraInfo = r.arr(phraseExtra);
  const NewLinkedDifficulties = r.arr(nld);
  const Actions = r.arr(action);
  const Events = r.arr(event);
  const Tones = r.arr(tone);
  const DNAs = r.arr(dna);
  const Sections = r.arr(section);
  const Levels = r.arr(level);
  const MetaData = metadata(r);

  if (r.p !== body.length) {
    throw new Error(`SNG parse desync: consumed ${r.p} of ${body.length} bytes`);
  }

  return {
    Beats,
    Phrases,
    Chords,
    ChordNotes,
    Vocals,
    ...(SymbolsHeaders !== undefined ? { SymbolsHeaders } : {}),
    ...(SymbolsTextures !== undefined ? { SymbolsTextures } : {}),
    ...(SymbolDefinitions !== undefined ? { SymbolDefinitions } : {}),
    PhraseIterations,
    PhraseExtraInfo,
    NewLinkedDifficulties,
    Actions,
    Events,
    Tones,
    DNAs,
    Sections,
    Levels,
    MetaData,
  };
}

// ── SNG record -> Arrangement ────────────────────────────────────────────────
const slide = (v: number | null | undefined): number =>
  v !== null && v !== undefined && v >= 0 ? v : -1;

function sngNote(n: SngNoteRecord): WireNote {
  const m = n.Mask;
  const noteOut: WireNote = {
    t: n.Time,
    s: n.StringIndex,
    f: n.Fret,
    sus: n.Sustain > 0 ? n.Sustain : 0.0,
  };

  const sl = slide(n.SlideTo);
  if (sl >= 0) noteOut.sl = sl;

  const slu = slide(n.SlideUnpitchTo);
  if (slu >= 0) noteOut.slu = slu;

  if (n.MaxBend) noteOut.bn = n.MaxBend;
  if (m & M_HAMMERON) noteOut.ho = true;
  if (m & M_PULLOFF) noteOut.po = true;
  if (m & M_HARMONIC) noteOut.hm = true;
  if (m & M_PINCHHARMONIC) noteOut.hp = true;
  if (m & M_PALMMUTE) noteOut.pm = true;
  if (m & M_MUTE) noteOut.mt = true;
  if (n.Vibrato) noteOut.vb = true;
  if (m & M_TREMOLO) noteOut.tr = true;
  if (m & M_ACCENT) noteOut.ac = true;
  if (n.Tap > 0) noteOut.tp = true;
  if (m & M_PARENT) noteOut.ln = true;

  return noteOut;
}

function sngChord(n: SngNoteRecord, sng: SngData): WireChord {
  const m = n.Mask;
  const cid = n.ChordId;
  const tmpl = cid >= 0 && cid < sng.Chords.length ? sng.Chords[cid] : null;
  const cnId = n.ChordNotesId;
  const cn =
    m & M_CHORDNOTES && cnId >= 0 && cnId < sng.ChordNotes.length
      ? sng.ChordNotes[cnId]
      : null;
  const pPm = !!(m & M_PALMMUTE);
  const pFhm = !!(m & M_FRETHANDMUTE);
  const pAcc = !!(m & M_ACCENT);
  const notes: WireNote[] = [];

  if (tmpl) {
    for (let s = 0; s < 6; s++) {
      const fret = tmpl.Frets[s];
      if (fret === null || fret === undefined || fret < 0) continue;

      if (cn) {
        const sm = cn.Mask[s];
        const bd = cn.BendData[s];
        let bend = 0.0;
        for (let i = 0; i < bd.UsedCount; i++) {
          bend = Math.max(bend, bd.BendValues[i].Step);
        }

        const wire: WireNote = {
          t: n.Time,
          s,
          f: fret,
          sus: n.Sustain > 0 ? n.Sustain : 0.0,
        };

        const sl = slide(cn.SlideTo[s]);
        if (sl >= 0) wire.sl = sl;

        const slu = slide(cn.SlideUnpitchTo[s]);
        if (slu >= 0) wire.slu = slu;

        if (bend > 0) wire.bn = bend;
        if (sm & M_HAMMERON) wire.ho = true;
        if (sm & M_PULLOFF) wire.po = true;
        if (sm & M_HARMONIC) wire.hm = true;
        if (sm & M_PINCHHARMONIC) wire.hp = true;
        if (sm & M_PALMMUTE || pPm) wire.pm = true;
        if (sm & M_MUTE) wire.mt = true;
        if (pFhm) wire.fhm = true;
        if (sm & M_VIBRATO || cn.Vibrato[s]) wire.vb = true;
        if (sm & M_TREMOLO) wire.tr = true;
        if (sm & M_ACCENT || pAcc) wire.ac = true;
        if (sm & M_PARENT) wire.ln = true;

        notes.push(wire);
      } else {
        const wire: WireNote = {
          t: n.Time,
          s,
          f: fret,
          sus: n.Sustain > 0 ? n.Sustain : 0.0,
        };
        if (pPm) wire.pm = true;
        if (pFhm) wire.fhm = true;
        if (pAcc) wire.ac = true;
        notes.push(wire);
      }
    }
  }

  const chordOut: WireChord = {
    t: n.Time,
    id: cid,
    notes,
  };
  if (m & M_HIGHDENSITY) chordOut.hd = true;
  return chordOut;
}

interface PreparedLevel {
  notes: WireNote[];
  nt: number[];
  chords: WireChord[];
  ct: number[];
  anchors: { time: number; fret: number; width: number }[];
  at: number[];
  hs: { chord_id: number; start_time: number; end_time: number; arp?: boolean }[];
  ht: number[];
}

function prepLevel(sng: SngData, lv: SngLevel): PreparedLevel {
  const notes: WireNote[] = [];
  const chords: WireChord[] = [];

  for (const n of lv.Notes) {
    if (n.ChordId !== -1) chords.push(sngChord(n, sng));
    else notes.push(sngNote(n));
  }

  notes.sort((a, b) => a.t - b.t);
  chords.sort((a, b) => a.t - b.t);

  const anchors = lv.Anchors.map((a) => ({
    time: a.StartTime,
    fret: a.FretId,
    width: a.Width,
  })).sort((a, b) => a.time - b.time);

  const hs = [
    ...lv.HandShapes.map((h) => ({
      chord_id: h.ChordId,
      start_time: h.StartTime,
      end_time: h.EndTime,
      arp: false,
    })),
    ...lv.Arpeggios.map((h) => ({
      chord_id: h.ChordId,
      start_time: h.StartTime,
      end_time: h.EndTime,
      arp: true,
    })),
  ].sort((a, b) => a.start_time - b.start_time);

  return {
    notes,
    nt: notes.map((x) => x.t),
    chords,
    ct: chords.map((x) => x.t),
    anchors,
    at: anchors.map((x) => x.time),
    hs,
    ht: hs.map((x) => x.start_time),
  };
}

function lowerBound(arr: number[], v: number): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function sliceRange<T>(items: T[], times: number[], t0: number, t1: number): T[] {
  return items.slice(lowerBound(times, t0), lowerBound(times, t1));
}

function detectPlatform(source: IFileSource): SngPlatform {
  const lower = `${source.fullPath}/${source.name}`.toLowerCase();
  if (lower.includes("_m.psarc") || lower.includes("/mac/") || lower.includes("_mac.")) {
    return "mac";
  }
  return "pc";
}

function deriveArrangementName(source: IFileSource): string {
  const baseName = source.name.replace(/\.sng$/i, "");
  const parts = baseName.split("_");
  return parts.length > 1 ? parts[parts.length - 1] : baseName;
}

export class Sng {
  private readonly source: IFileSource;
  private readonly platform: SngPlatform;
  private sngCache: SngData | null = null;

  constructor(source: IFileSource, platform?: SngPlatform) {
    this.source = source;
    this.platform = platform ?? detectPlatform(source);
  }

  async read(): Promise<SngData> {
    if (!this.sngCache) {
      const bytes = await this.source.readBytes();
      this.sngCache = await readSng(bytes, this.platform);
    }
    return this.sngCache;
  }

  async getArrangement(name?: string, id?: string): Promise<Arrangement> {
    const sng = await this.read();
    const arrName = name ?? deriveArrangementName(this.source);
    const arrId = id ?? this.source.name.replace(/\.sng$/i, "");

    const levels = sng.Levels;
    let notes: WireNote[] = [];
    let chords: WireChord[] = [];
    let anchors: { time: number; fret: number; width: number }[] = [];
    let handShapes: {
      chord_id: number;
      start_time: number;
      end_time: number;
      arp?: boolean;
    }[] = [];

    if (levels.length) {
      const prepared = new Map<number, PreparedLevel>();
      const by = new Map<number, SngLevel>(levels.map((lv) => [lv.Difficulty, lv]));

      const tier = (diff: number): PreparedLevel | null => {
        if (!by.has(diff)) {
          const below = [...by.keys()].filter((d) => d <= diff);
          if (!below.length) return null;
          diff = Math.max(...below);
        }
        if (!prepared.has(diff)) {
          const lv = by.get(diff);
          if (!lv) return null;
          prepared.set(diff, prepLevel(sng, lv));
        }
        return prepared.get(diff) ?? null;
      };

      const phrases = sng.Phrases;
      const iters = sng.PhraseIterations;
      let usedMerge = false;

      for (const it of iters) {
        const pid = it.PhraseId;
        if (!(pid >= 0 && pid < phrases.length)) continue;
        const t = tier(phrases[pid].MaxDifficulty);
        if (!t) continue;
        const t0 = it.StartTime;
        const t1 = it.EndTime;
        if (t1 <= t0) continue;

        notes = notes.concat(sliceRange(t.notes, t.nt, t0, t1));
        chords = chords.concat(sliceRange(t.chords, t.ct, t0, t1));
        anchors = anchors.concat(sliceRange(t.anchors, t.at, t0, t1));
        handShapes = handShapes.concat(sliceRange(t.hs, t.ht, t0, t1));
        usedMerge = true;
      }

      if (!usedMerge) {
        const bestLevel = levels.reduce((a, b) =>
          b.Notes.length > a.Notes.length ? b : a,
        );
        const best = prepLevel(sng, bestLevel);
        notes = best.notes;
        chords = best.chords;
        anchors = best.anchors;
        handShapes = best.hs;
      }
    }

    notes.sort((a, b) => a.t - b.t);
    chords.sort((a, b) => a.t - b.t);
    anchors.sort((a, b) => a.time - b.time);
    handShapes.sort((a, b) => a.start_time - b.start_time);

    const templates: ChordTemplate[] = sng.Chords.map((c) => ({
      name: c.Name,
      displayName: c.Name,
      display_name: c.Name,
      arp: !!(c.Mask & 0x1),
      fingers: [...c.Fingers],
      frets: [...c.Frets],
    }));

    const md = sng.MetaData;
    return {
      id: arrId,
      name: arrName,
      tuning: md.Tuning && md.Tuning.length ? [...md.Tuning] : [0, 0, 0, 0, 0, 0],
      capo: md.CapoFretId && md.CapoFretId > 0 ? md.CapoFretId : 0,
      notes,
      chords,
      templates,
      anchors,
      handshapes: handShapes,
      phrases: [],
      tones: null,
    };
  }
}
