import {
  parseGuitarPro, buildTimeline, scheduleTrack, midiToPitchClass, noteFromPitchClass, TICKS_PER_QUARTER,
  type Song, type StringedTrack, type Timeline, type FrettedNote, type ScheduledNote, type Slide, type PitchClass,
} from "guitarpro-parser";

import { BaseCDLCFormat } from "./BaseCDLCFormat";
import type { IFileSource } from "../interfaces";
import type {
  Arrangement, Beat, ChordTemplate, LoadedSong, LyricLine, Lyrics,
  SearchMeta, Section, SongMeta, Tones, WireChord, WireNote,
} from "../../../types";

const GP_EXT_RX = /^(gp|gpx|gp5|gp4|gp3)$/i;

type StandardArrangementRole = "Lead" | "Rhythm" | "Bass";

/**
 * Стандартные MIDI-ноты открытых струн в порядке Guitar Pro
 * (индекс 0 = самая тонкая 1-я струна, последний = самая толстая):
 * - Бас (4 струны): G2 (43), D2 (38), A1 (33), E1 (28)
 * - 5-струнный бас: G2 (43), D2 (38), A1 (33), E1 (28), B0 (23)
 * - Гитара (6 струн): E4 (64), B3 (59), G3 (55), D3 (50), A2 (45), E2 (40)
 * - 7-струнная гитара: E4 (64), B3 (59), G3 (55), D3 (50), A2 (45), E2 (40), B1 (35)
 * - 8-струнная гитара: E4 (64), B3 (59), G3 (55), D3 (50), A2 (45), E2 (40), B1 (35), F#1 (30)
 */
const STANDARD_MIDI_HIGH_TO_LOW: Record<number, number[]> = {
  4: [43, 38, 33, 28],
  5: [43, 38, 33, 28, 23],
  6: [64, 59, 55, 50, 45, 40],
  7: [64, 59, 55, 50, 45, 40, 35],
  8: [64, 59, 55, 50, 45, 40, 35, 30],
};

/**
 * Словарь интервальных формул (полутоны от основного тона) для определения имени аккорда.
 */
const CHORD_PATTERNS: Array<{ intervals: number[]; suffix: string }> = [
  // Power chords & octaves
  { intervals: [0, 7], suffix: "5" },
  // Triads
  { intervals: [0, 4, 7], suffix: "" },
  { intervals: [0, 3, 7], suffix: "m" },
  { intervals: [0, 3, 6], suffix: "dim" },
  { intervals: [0, 4, 8], suffix: "aug" },
  { intervals: [0, 2, 7], suffix: "sus2" },
  { intervals: [0, 5, 7], suffix: "sus4" },
  // Sixths
  { intervals: [0, 4, 7, 9], suffix: "6" },
  { intervals: [0, 3, 7, 9], suffix: "m6" },
  // Sevenths
  { intervals: [0, 4, 7, 10], suffix: "7" },
  { intervals: [0, 4, 7, 11], suffix: "maj7" },
  { intervals: [0, 3, 7, 10], suffix: "m7" },
  { intervals: [0, 3, 7, 11], suffix: "m(maj7)" },
  { intervals: [0, 3, 6, 10], suffix: "m7b5" },
  { intervals: [0, 3, 6, 9], suffix: "dim7" },
  { intervals: [0, 5, 7, 10], suffix: "7sus4" },
  { intervals: [0, 2, 7, 10], suffix: "7sus2" },
  // Add9 / Ninths
  { intervals: [0, 2, 4, 7], suffix: "add9" },
  { intervals: [0, 2, 3, 7], suffix: "m(add9)" },
  { intervals: [0, 2, 4, 7, 10], suffix: "9" },
  { intervals: [0, 2, 4, 7, 11], suffix: "maj9" },
  { intervals: [0, 2, 3, 7, 10], suffix: "m9" },
  // Dominant / Major / Minor 7ths without 5th
  { intervals: [0, 4, 10], suffix: "7" },
  { intervals: [0, 4, 11], suffix: "maj7" },
  { intervals: [0, 3, 10], suffix: "m7" },
];

/**
 * Определяет название аккорда по массиву MIDI-высот звучащих нот.
 * Использует `midiToPitchClass` и `noteFromPitchClass` из `guitarpro-parser`.
 */
function detectChordNameFromMidis(midis: number[]): string {
  const validMidis = midis.filter((m) => Number.isFinite(m) && m > 0);
  if (validMidis.length < 2) {
    return "";
  }

  const sortedMidis = [...validMidis].sort((a, b) => a - b);
  const bassPc = midiToPitchClass(sortedMidis[0]);

  const uniquePcs: PitchClass[] = [];
  for (const m of sortedMidis) {
    const pc = midiToPitchClass(m);
    if (!uniquePcs.includes(pc)) {
      uniquePcs.push(pc);
    }
  }

  if (uniquePcs.length === 1) {
    return "";
  }

  const candidateRoots: PitchClass[] = [
    bassPc,
    ...uniquePcs.filter((pc) => pc !== bassPc),
  ];

  let bestMatch: { root: PitchClass; suffix: string; score: number } | null = null;

  for (const root of candidateRoots) {
    const intervals = uniquePcs
      .map((pc) => (pc - root + 12) % 12)
      .sort((a, b) => a - b);

    for (const pattern of CHORD_PATTERNS) {
      if (
        pattern.intervals.length === intervals.length &&
        pattern.intervals.every((val, i) => val === intervals[i])
      ) {
        const score = root === bassPc ? 100 : 50;
        if (!bestMatch || score > bestMatch.score) {
          bestMatch = { root, suffix: pattern.suffix, score };
        }
      }
    }
  }

  if (!bestMatch) {
    return "";
  }

  const rootName = noteFromPitchClass(bestMatch.root, false).name;
  const chordLabel = `${rootName}${bestMatch.suffix}`;

  if (bestMatch.root !== bassPc) {
    const bassName = noteFromPitchClass(bassPc, false).name;
    return `${chordLabel}/${bassName}`;
  }

  return chordLabel;
}

/**
 * Преобразует `track.tuning` (в guitarpro-parser 2.0 индекс 0 = самая тонкая струна)
 * в массив смещений полутонов от самой толстой струны к самой тонкой (стандарт CDLC / Rocksmith).
 */
function convertGpTuningToOffsets(gpTuning: number[]): number[] {
  if (!gpTuning || gpTuning.length === 0) {
    return [0, 0, 0, 0, 0, 0];
  }
  const refHighToLow = STANDARD_MIDI_HIGH_TO_LOW[gpTuning.length];
  const offsetsHighToLow = refHighToLow
    ? gpTuning.map((midi, idx) => midi - (refHighToLow[idx] ?? midi))
    : gpTuning.map(() => 0);

  return offsetsHighToLow.reverse();
}

/**
 * Конвертирует номер струны из Guitar Pro (0 = самая тонкая)
 * в индекс струны от самой толстой (0 = самая толстая).
 */
function convertStringIndex(gpString: number, stringCount: number): number {
  const idx = stringCount - 1 - gpString;
  return idx >= 0 && idx < stringCount ? idx : gpString;
}

/**
 * Проверяет, содержит ли дорожка хотя бы одну ноту.
 */
function hasAnyNotes(track: StringedTrack): boolean {
  return track.bars.some((bar) =>
    bar.voices.some((voice) =>
      voice.beats.some((beat) => beat.notes.length > 0)
    )
  );
}

/**
 * Отбирает только непустые гитарные и басовые дорожки, исключая ударные, клавишные,
 * вокал и прочие струнные инструменты (укулеле, банджо, мандолина, скрипка и т.п.).
 */
function isNonEmptyGuitarOrBassTrack(
  track: Song["tracks"][number]
): track is StringedTrack {
  if (track.kind !== "stringed") {
    return false;
  }

  const stringCount = track.tuning.length;
  if (stringCount < 4 || stringCount > 8) {
    return false;
  }

  // General MIDI: 24..31 — гитары, 32..39 — басы
  if (track.program !== null && (track.program < 24 || track.program > 39)) {
    return false;
  }

  const lower = (track.name || "").trim().toLowerCase();
  if (/ukulele|banjo|mandolin|violin|viola|cello|contrabass|harp|sitar|shamisen|koto/.test(lower)) {
    return false;
  }

  return hasAnyNotes(track);
}

function mapSlide(slides: Slide[]): { sl?: number; slu?: number } {
  if (!slides.length) return {};
  const first = slides[0];
  switch (first) {
    case "shift":
    case "inFromBelow":
    case "outUp":
    case "pickSlideUp":
      return { sl: 1 };
    case "inFromAbove":
    case "outDown":
    case "pickSlideDown":
      return { sl: -1 };
    case "legato":
      return { slu: 1 };
    default:
      return {};
  }
}

export class GuitarProArrangement extends BaseCDLCFormat {
  constructor() {
    super("guitarpro");
  }

  supports(entry: IFileSource): boolean {
    return this.isFile(entry, GP_EXT_RX);
  }

  async extractMetadata(entry: IFileSource): Promise<SearchMeta> {
    const bytes = await entry.readBytes();
    const song = parseGuitarPro(bytes);
    const timeline = buildTimeline(song);

    const meta = this.buildSongMeta(entry, song, timeline);
    const searchArrangements = this.buildSearchArrangements(song.tracks);
    // Передаём null в lyrics, чтобы бит вокала в маске arrangements оставался 0
    const { arrangements, tuning } = this.getSearchArrangements(searchArrangements, null);
    const common = await this.fillCommonSearchMeta(entry, meta, null);

    return {
      ...common,
      arrangements,
      tuning,
    };
  }

  async process(entry: IFileSource): Promise<LoadedSong> {
    const bytes = await entry.readBytes();
    const song = parseGuitarPro(bytes);
    const timeline = buildTimeline(song);

    const meta = this.buildSongMeta(entry, song, timeline);
    const { beats, sections } = this.extractTimelineData(song, timeline);
    const arrangements = this.extractArrangements(song, timeline);
    const lyrics = this.extractLyrics(song, timeline);

    return {
      payload: {
        meta,
        arrangements,
        beats,
        sections,
        lyrics,
        stems: [],
      },
      cover: "",
      audio: null,
      stems: null,
    };
  }

  private buildSongMeta(entry: IFileSource, song: Song, timeline: Timeline): SongMeta {
    const fallbackTitle = this.stemOf(entry.name) || "Untitled";
    const durationSec = Number((timeline.durationMs / 1000).toFixed(3));

    return {
      title: (song.info.title || "").trim() || fallbackTitle,
      artist: (song.info.artist || "").trim() || "Unknown Artist",
      album: (song.info.album || "").trim() || "",
      year: 0,
      duration: durationSec,
      path: entry.fullPath,
      cover: false,
      note_offset_ms: 0,
    };
  }

  private isBassTrack(track: StringedTrack): boolean {
    const lower = (track.name || "").trim().toLowerCase();
    const stringCount = track.tuning.length;
    const isMidiBass = track.program !== null && track.program >= 32 && track.program <= 39;

    return stringCount <= 5 || isMidiBass || /bass|бас/.test(lower);
  }

  /**
   * Формирует базовый тон (`Tones`) на основе General MIDI-программы дорожки и её роли.
   */
  private buildBaseTone(track: StringedTrack): Tones {
    const isBass = this.isBassTrack(track);
    const program = track.program;

    let baseKey = isBass ? "Bass" : "Clean";
    let realName = isBass ? "Bass" : "Clean Guitar";
    let descriptors: string[] = isBass ? ["Bass"] : ["Clean"];

    if (program !== null) {
      switch (program) {
        case 24:
          baseKey = "Acoustic";
          realName = "Acoustic Guitar (Nylon)";
          descriptors = ["Acoustic", "Nylon"];
          break;
        case 25:
          baseKey = "Acoustic";
          realName = "Acoustic Guitar (Steel)";
          descriptors = ["Acoustic", "Steel"];
          break;
        case 26:
          baseKey = "JazzClean";
          realName = "Electric Guitar (Jazz)";
          descriptors = ["Clean", "Jazz"];
          break;
        case 27:
          baseKey = "Clean";
          realName = "Electric Guitar (Clean)";
          descriptors = ["Clean"];
          break;
        case 28:
          baseKey = "Muted";
          realName = "Electric Guitar (Muted)";
          descriptors = ["Clean", "Muted"];
          break;
        case 29:
          baseKey = "Overdrive";
          realName = "Overdriven Guitar";
          descriptors = ["Overdrive", "Crunch"];
          break;
        case 30:
          baseKey = "Distortion";
          realName = "Distortion Guitar";
          descriptors = ["Distortion", "High Gain"];
          break;
        case 31:
          baseKey = "Harmonics";
          realName = "Guitar Harmonics";
          descriptors = ["Distortion", "Lead"];
          break;
        case 32:
          baseKey = "AcousticBass";
          realName = "Acoustic Bass";
          descriptors = ["Bass", "Acoustic"];
          break;
        case 33:
        case 34:
          baseKey = "Bass";
          realName = program === 34 ? "Electric Bass (Pick)" : "Electric Bass (Finger)";
          descriptors = ["Bass", "Clean"];
          break;
        case 35:
          baseKey = "FretlessBass";
          realName = "Fretless Bass";
          descriptors = ["Bass", "Fretless"];
          break;
        case 36:
        case 37:
          baseKey = "SlapBass";
          realName = "Slap Bass";
          descriptors = ["Bass", "Slap"];
          break;
        case 38:
        case 39:
          baseKey = "SynthBass";
          realName = "Synth Bass";
          descriptors = ["Bass", "Synth"];
          break;
        default:
          break;
      }
    } else {
      // Уточняем по названию дорожки, если MIDI-программа не задана
      const lower = (track.name || "").toLowerCase();
      if (!isBass) {
        if (/dist|heavy|metal|lead|solo|перегруз/.test(lower)) {
          baseKey = "Distortion";
          realName = "Distortion Guitar";
          descriptors = ["Distortion"];
        } else if (/overdrive|crunch|drive|овердрайв/.test(lower)) {
          baseKey = "Overdrive";
          realName = "Overdriven Guitar";
          descriptors = ["Overdrive"];
        } else if (/acoustic|акуст/.test(lower)) {
          baseKey = "Acoustic";
          realName = "Acoustic Guitar";
          descriptors = ["Acoustic"];
        }
      }
    }

    return {
      base: baseKey,
      changes: [],
      names: {
        [baseKey]: {
          raw: baseKey,
          real: realName,
          descriptors,
        },
      },
    };
  }

  /**
   * Назначает каждой непустой гитарной или басовой дорожке стандартное имя ("Lead", "Rhythm", "Bass").
   * Если дорожек с одной ролью больше одной, добавляет порядковый номер после названия
   * (например: "Lead 1", "Lead 2", "Rhythm 1", "Rhythm 2", "Bass 1", "Bass 2").
   */
  private assignStandardNames(
    tracks: StringedTrack[]
  ): Array<{ track: StringedTrack; name: string }> {
    const guitarTracks = tracks.filter((t) => !this.isBassTrack(t));

    const roles: StandardArrangementRole[] = tracks.map((track) => {
      if (this.isBassTrack(track)) {
        return "Bass";
      }

      const lower = (track.name || "").trim().toLowerCase();
      if (/lead|solo|melody|соло/.test(lower)) {
        return "Lead";
      }
      if (/rhythm|riff|chord|аккомпанемент|ритм/.test(lower)) {
        return "Rhythm";
      }

      const guitarPos = guitarTracks.indexOf(track);
      return guitarPos === 0 ? "Lead" : "Rhythm";
    });

    const totals: Record<StandardArrangementRole, number> = {
      Lead: 0,
      Rhythm: 0,
      Bass: 0,
    };
    for (const role of roles) {
      totals[role]++;
    }

    const counters: Record<StandardArrangementRole, number> = {
      Lead: 0,
      Rhythm: 0,
      Bass: 0,
    };

    return tracks.map((track, idx) => {
      const role = roles[idx];
      counters[role]++;
      const name = totals[role] > 1 ? `${role} ${counters[role]}` : role;
      return { track, name };
    });
  }

  private buildSearchArrangements(tracks: Song["tracks"]): Arrangement[] {
    const validTracks = tracks.filter(isNonEmptyGuitarOrBassTrack);
    const namedTracks = this.assignStandardNames(validTracks);

    return namedTracks.map(({ track, name }) => {
      const tuning = convertGpTuningToOffsets(track.tuning);
      return this.makeSearchArrangement(name, tuning);
    });
  }

  /**
   * Извлекает лирику из дорожек файла (`track.lyrics`), привязывая строки к реальному
   * времени воспроизведения на `Timeline` (с учётом реприз и переходов).
   */
  private extractLyrics(song: Song, timeline: Timeline): Lyrics {
    let bestLyrics: Song["tracks"][number]["lyrics"] = [];
    for (const track of song.tracks) {
      const nonEmpty = (track.lyrics ?? []).filter((l) => l.text.trim().length > 0);
      if (nonEmpty.length > bestLyrics.length) {
        bestLyrics = nonEmpty;
      }
    }

    if (!bestLyrics.length || !timeline.bars.length) {
      return { lines: [] };
    }

    const masterBarTimes = new Map<number, number[]>();
    for (const tBar of timeline.bars) {
      const startSec = Number((tBar.startMs / 1000).toFixed(4));
      const list = masterBarTimes.get(tBar.masterBar);
      if (list) {
        list.push(startSec);
      } else {
        masterBarTimes.set(tBar.masterBar, [startSec]);
      }
    }

    const rawEntries: Array<{ t: number; text: string }> = [];
    for (const item of bestLyrics) {
      const text = item.text.trim();
      if (!text) continue;

      const occurrences = masterBarTimes.get(item.masterBar);
      if (occurrences && occurrences.length > 0) {
        for (const t of occurrences) {
          rawEntries.push({ t, text });
        }
      }
    }

    rawEntries.sort((a, b) => a.t - b.t);

    const totalDurationSec = Number((timeline.durationMs / 1000).toFixed(4));
    const lines: LyricLine[] = rawEntries.map((entry, idx) => {
      const next = rawEntries[idx + 1];
      const end = next ? Math.max(entry.t, next.t) : Math.max(entry.t, totalDurationSec);
      return {
        t: entry.t,
        end,
        text: entry.text,
        syl: [[entry.t, Number((end - entry.t).toFixed(4)), entry.text]],
      };
    });

    return {
      lines,
      source: "guitarpro",
    };
  }

  /**
   * Строит сетку долей (`beats`) и секций (`sections`) на основе `Timeline` и `MasterBar`.
   */
  private extractTimelineData(
    song: Song,
    timeline: Timeline
  ): { beats: Beat[]; sections: Section[] } {
    const beats: Beat[] = [];
    const sections: Section[] = [];

    timeline.bars.forEach((tBar, playedBarIdx) => {
      const masterBar = song.masterBars[tBar.masterBar];
      if (!masterBar) return;

      const measureNumber = playedBarIdx + 1;

      if (masterBar.section || playedBarIdx === 0) {
        const label = masterBar.section
          ? [masterBar.section.letter, masterBar.section.text].filter(Boolean).join(" ")
          : "Intro";
        sections.push({
          name: label || `Part ${sections.length + 1}`,
          number: sections.length + 1,
          time: Number((tBar.startMs / 1000).toFixed(4)),
        });
      }

      const { numerator, denominator } = masterBar.timeSignature;
      const ticksPerBeat = (TICKS_PER_QUARTER * 4) / (denominator || 4);
      const count = numerator || 4;

      for (let b = 0; b < count; b++) {
        const tickOffset = b * ticksPerBeat;
        if (tickOffset >= tBar.durationTicks) break;

        const beatMs = timeline.msAt(playedBarIdx, tickOffset);
        beats.push({
          time: Number((beatMs / 1000).toFixed(4)),
          measure: measureNumber,
        });
      }
    });

    return { beats, sections };
  }

  /**
   * Конвертирует непустые гитарные и басовые дорожки в `Arrangement[]`,
   * формируя `templates`, `handshapes`, `anchors` и базовый тон (`tones`).
   */
  private extractArrangements(song: Song, timeline: Timeline): Arrangement[] {
    const validTracks = song.tracks.filter(isNonEmptyGuitarOrBassTrack);
    const namedTracks = this.assignStandardNames(validTracks);
    const endSec = Number((timeline.durationMs / 1000).toFixed(3));

    return namedTracks.map(({ track, name }, trackIdx) => {
      const id =
        name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "_")
          .replace(/^_+|_+$/g, "") || `track_${trackIdx + 1}`;

      const stringCount = track.tuning.length;
      const tuning = convertGpTuningToOffsets(track.tuning);
      const scheduled = scheduleTrack(song, track, timeline);

      // Группируем ноты, начинающиеся одновременно (с точностью до 0.5 мс), в аккорды или одиночные ноты
      const groupedByTime = new Map<number, ScheduledNote<FrettedNote>[]>();
      for (const item of scheduled) {
        const timeKey = Math.round(item.startMs * 2) / 2;
        const bucket = groupedByTime.get(timeKey);
        if (bucket) {
          bucket.push(item);
        } else {
          groupedByTime.set(timeKey, [item]);
        }
      }

      const notes: WireNote[] = [];
      const chords: WireChord[] = [];
      const templates: ChordTemplate[] = [];
      const handshapes: Arrangement["handshapes"] = [];
      const templateMap = new Map<string, number>();

      const sortedKeys = Array.from(groupedByTime.keys()).sort((a, b) => a - b);

      for (const key of sortedKeys) {
        const group = groupedByTime.get(key)!;
        const mappedNotes = group.map((sn) => this.mapScheduledNote(sn, stringCount));

        const explicitChordName =
          group.map((sn) => sn.beat.chord).find((c): c is string => Boolean(c && c.trim()))?.trim() ??
          "";

        const soundingMidis = group
          .filter((sn) => !sn.note.dead)
          .map((sn) => sn.note.midi);

        const resolvedChordName =
          explicitChordName ||
          (mappedNotes.length > 1 ? detectChordNameFromMidis(soundingMidis) : "");

        if (mappedNotes.length === 1 && !explicitChordName) {
          notes.push(mappedNotes[0]);
        } else if (mappedNotes.length > 1 || explicitChordName) {
          const chordId = this.getOrCreateChordTemplate(
            mappedNotes,
            resolvedChordName,
            stringCount,
            templates,
            templateMap
          );

          const startTime = mappedNotes[0].t;
          const maxSus = mappedNotes.reduce((max, n) => Math.max(max, n.sus), 0);
          const endTime = Number((startTime + Math.max(0.05, maxSus)).toFixed(4));
          const isArp = group.some((sn) => sn.beat.stroke?.type === "arpeggio");

          if (mappedNotes.length > 1) {
            chords.push({
              t: startTime,
              id: chordId,
              notes: mappedNotes,
            });
          } else {
            notes.push(mappedNotes[0]);
          }

          handshapes.push({
            chord_id: chordId,
            start_time: startTime,
            end_time: endTime,
            ...(isArp ? { arp: true } : {}),
          });
        }
      }

      const anchors = this.buildAnchors(notes, chords);
      const tones = this.buildBaseTone(track);

      return {
        id,
        name,
        tuning,
        capo: track.capo,
        notes,
        chords,
        templates,
        anchors,
        handshapes,
        phrases: [
          {
            start_time: 0,
            end_time: endSec,
            max_difficulty: 0,
          },
        ],
        tones,
      };
    });
  }

  /**
   * Возвращает индекс существующего шаблона аккорда или регистрирует новый `ChordTemplate`.
   */
  private getOrCreateChordTemplate(
    chordNotes: WireNote[],
    chordName: string,
    stringCount: number,
    templates: ChordTemplate[],
    templateMap: Map<string, number>
  ): number {
    const frets = new Array<number>(stringCount).fill(-1);
    for (const n of chordNotes) {
      if (n.s >= 0 && n.s < stringCount) {
        frets[n.s] = n.mt ? -1 : n.f;
      }
    }

    const signature = `${chordName}|${frets.join(",")}`;
    const existingId = templateMap.get(signature);
    if (existingId !== undefined) {
      return existingId;
    }

    const fingers = this.estimateFingers(frets);
    const chordId = templates.length;

    templates.push({
      name: chordName,
      displayName: chordName,
      frets,
      fingers,
    });

    templateMap.set(signature, chordId);
    return chordId;
  }

  /**
   * Эвристически определяет аппликатуру пальцев (1..4) по зажатым ладам для отображения в шаблоне аккорда.
   */
  private estimateFingers(frets: number[]): number[] {
    const fingers = new Array<number>(frets.length).fill(-1);
    const frettedPositions = frets
      .map((fret, stringIdx) => ({ fret, stringIdx }))
      .filter((item) => item.fret > 0);

    if (!frettedPositions.length) {
      return fingers;
    }

    const minFret = Math.min(...frettedPositions.map((p) => p.fret));
    const stringsAtMinFret = frettedPositions.filter((p) => p.fret === minFret);
    const hasBarre = stringsAtMinFret.length >= 2;

    for (const { fret, stringIdx } of frettedPositions) {
      if (hasBarre && fret === minFret) {
        fingers[stringIdx] = 1;
      } else {
        const offset = fret - minFret + 1;
        fingers[stringIdx] = Math.min(4, Math.max(1, offset));
      }
    }

    return fingers;
  }

  /**
   * Вычисляет позиции левой руки (`anchors`) шириной 4 лада вдоль всей партии.
   */
  private buildAnchors(
    notes: WireNote[],
    chords: WireChord[]
  ): Arrangement["anchors"] {
    type TimedFrets = { t: number; frets: number[] };
    const events: TimedFrets[] = [];

    for (const n of notes) {
      if (n.f > 0 && !n.mt) {
        events.push({ t: n.t, frets: [n.f] });
      }
    }
    for (const ch of chords) {
      const activeFrets = ch.notes.filter((n) => n.f > 0 && !n.mt).map((n) => n.f);
      if (activeFrets.length > 0) {
        events.push({ t: ch.t, frets: activeFrets });
      }
    }

    if (!events.length) {
      return [{ time: 0, fret: 1, width: 4 }];
    }

    events.sort((a, b) => a.t - b.t);

    const anchors: Arrangement["anchors"] = [];
    const DEFAULT_WIDTH = 4;
    let currentAnchorFret = -1;
    let currentWidth = DEFAULT_WIDTH;

    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      const evMin = Math.min(...ev.frets);
      const evMax = Math.max(...ev.frets);
      const requiredWidth = Math.max(DEFAULT_WIDTH, evMax - evMin + 1);

      const fitsCurrent =
        currentAnchorFret > 0 &&
        evMin >= currentAnchorFret &&
        evMax < currentAnchorFret + currentWidth;

      if (!fitsCurrent) {
        let windowMin = evMin;
        let windowMax = evMax;
        for (let j = i + 1; j < Math.min(events.length, i + 6); j++) {
          const nextMin = Math.min(...events[j].frets);
          const nextMax = Math.max(...events[j].frets);
          if (Math.max(windowMax, nextMax) - Math.min(windowMin, nextMin) < DEFAULT_WIDTH) {
            windowMin = Math.min(windowMin, nextMin);
            windowMax = Math.max(windowMax, nextMax);
          } else {
            break;
          }
        }

        const newFret = Math.max(1, windowMin);
        const newWidth = Math.max(DEFAULT_WIDTH, requiredWidth);

        if (newFret !== currentAnchorFret || newWidth !== currentWidth) {
          currentAnchorFret = newFret;
          currentWidth = newWidth;
          anchors.push({
            time: anchors.length === 0 ? 0 : ev.t,
            fret: currentAnchorFret,
            width: currentWidth,
          });
        }
      }
    }

    return anchors.length ? anchors : [{ time: 0, fret: 1, width: 4 }];
  }

  private mapScheduledNote(
    sn: ScheduledNote<FrettedNote>,
    stringCount: number
  ): WireNote {
    const { note, beat, startMs, endMs } = sn;
    const t = Number((startMs / 1000).toFixed(4));
    const sus = Number((Math.max(0, endMs - startMs) / 1000).toFixed(4));

    const wire: WireNote = {
      t,
      s: convertStringIndex(note.string, stringCount),
      f: note.fret,
      sus,
    };

    if (note.hopoToNext === "hammerOn") wire.ho = true;
    if (note.hopoToNext === "pullOff") wire.po = true;
    if (note.palmMute) wire.pm = true;
    if (note.dead) wire.mt = true;
    if (note.letRing) wire.ln = true;
    if (note.tapped || note.leftHandTapped) wire.tp = true;
    if (note.vibrato) wire.vb = true;
    if (note.accent) wire.ac = true;

    if (note.harmonic) {
      if (note.harmonic.type === "pinch" || note.harmonic.type === "artificial") {
        wire.hp = true;
      } else {
        wire.hm = true;
      }
    }

    const bendCurve = note.bend ?? beat.whammy;
    if (bendCurve && bendCurve.length > 0) {
      const peak = bendCurve.reduce(
        (max, pt) => (Math.abs(pt.semitones) > Math.abs(max) ? pt.semitones : max),
        0
      );
      if (peak !== 0) {
        wire.bn = Number(peak.toFixed(2));
      }
    }

    const slideFlags = mapSlide(note.slides);
    if (slideFlags.sl !== undefined) wire.sl = slideFlags.sl;
    if (slideFlags.slu !== undefined) wire.slu = slideFlags.slu;

    return wire;
  }
}
