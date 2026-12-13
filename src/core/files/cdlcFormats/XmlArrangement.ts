import { XMLParser } from 'fast-xml-parser';

import type { 
    Arrangement, Beat, ChordTemplate, LoadedSong, LyricLine, 
    Lyrics, SearchMeta, Section, SongMeta, SongPayload, ToneDescription, 
    Tones, WireChord, WireNote
} from "../../../types";
import { BaseCDLCFormat } from "./BaseCDLCFormat";
import type { IFileSource } from '../interfaces';

const GAME_LYRIC_LEAD = 0.100;
const LYRIC_LINE_GAP = 10.0;
const FALSE_LITERALS = new Set(["", "0", "false", "False", "FALSE"]);
const NON_TONE_ARRANGEMENTS = new Set(["vocals", "showlights", "jvocals"]);

const r3 = (v: number): number => Math.round(v * 1000) / 1000;

const asArray = <T>(val: T | T[] | undefined | null): T[] => {
    if (val === undefined || val === null) return [];
    return Array.isArray(val) ? val : [val];
};

const num = (el: any, attr: string, dflt = 0.0): number => {
    if (!el || el[attr] === undefined || el[attr] === null) return dflt;
    const v = parseFloat(String(el[attr]));
    return Number.isNaN(v) ? dflt : v;
};

const int = (el: any, attr: string, dflt = 0): number => {
    if (!el || el[attr] === undefined || el[attr] === null) return dflt;
    const v = String(el[attr]);
    const n = parseInt(v, 10);
    return Number.isNaN(n) ? Math.trunc(parseFloat(v)) || dflt : n;
};

const intOpt = (el: any, attr: string, dflt = -1): number => {
    if (!el || el[attr] === undefined || el[attr] === null) return dflt;
    const v = String(el[attr]).trim();
    if (!v) return dflt;
    const n = parseInt(v, 10);
    return Number.isNaN(n) ? dflt : n;
};

const bool = (el: any, attr: string): boolean => {
    if (!el || el[attr] === undefined || el[attr] === null) return false;
    return !FALSE_LITERALS.has(String(el[attr]));
};

const textOf = (val: any): string => {
    if (val === undefined || val === null) return "";
    if (typeof val === "object" && "#text" in val) return String(val["#text"] ?? "").trim();
    return String(val).trim();
};

const stemOf = (fileName: string): string => {
    const base = fileName.slice(Math.max(fileName.lastIndexOf("/"), fileName.lastIndexOf("\\")) + 1);
    const dot = base.lastIndexOf(".");
    return (dot < 0 ? base : base.slice(0, dot)).toLowerCase();
};

const lowerBound = (arr: number[], v: number): number => {
    let lo = 0, hi = arr.length;
    while (lo < hi) {
        const m = (lo + hi) >> 1;
        if (arr[m] < v) lo = m + 1;
        else hi = m;
    }
    return lo;
};

const upperBound = (arr: number[], v: number): number => {
    let lo = 0, hi = arr.length;
    while (lo < hi) {
        const m = (lo + hi) >> 1;
        if (arr[m] <= v) lo = m + 1;
        else hi = m;
    }
    return lo;
};

const isWide = (ch: string): boolean =>
    /[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6]/.test(ch);

function textWidth(s: string): number {
    let n = 0;
    for (const ch of s) n += isWide(ch) ? 2 : 1;
    return n;
}

interface InternalNote {
    time: number;
    string: number;
    fret: number;
    sustain: number;
    slide_to: number;
    slide_unpitch_to: number;
    bend: number;
    hammer_on: boolean;
    pull_off: boolean;
    harmonic: boolean;
    harmonic_pinch: boolean;
    palm_mute: boolean;
    mute: boolean;
    vibrato: boolean;
    tremolo: boolean;
    accent: boolean;
    link_next: boolean;
    tap: boolean;
    fret_hand_mute: boolean;
    pluck: boolean;
    slap: boolean;
    right_hand: number;
    pick_direction: number;
    ignore: boolean;
}

interface InternalChord {
    time: number;
    chord_id: number;
    notes: InternalNote[];
    high_density: boolean;
}

interface InternalAnchor {
    time: number;
    fret: number;
    width: number;
}

interface InternalHandShape {
    chord_id: number;
    start_time: number;
    end_time: number;
    arpeggio: boolean;
}

interface ParsedLevel {
    notes: InternalNote[];
    note_times: number[];
    chords: InternalChord[];
    chord_times: number[];
    anchors: InternalAnchor[];
    anchor_times: number[];
    hand_shapes: InternalHandShape[];
    hs_times: number[];
}

export class XmlArrangement extends BaseCDLCFormat {
    constructor() {
        super('xml');
    }

    private async parse(entry: IFileSource): Promise<any> {
        const bytes = await entry.readBytes();
        const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);

        const parser = new XMLParser({
            ignoreAttributes: false,
            attributeNamePrefix: '',
            textNodeName: '#text',
            parseAttributeValue: false,
            trimValues: false,
            isArray: (name) => [
                'ebeat',
                'section',
                'phrase',
                'phraseIteration',
                'chordTemplate',
                'level',
                'note',
                'chord',
                'chordNote',
                'anchor',
                'handShape',
                'tone',
                'vocal'
            ].includes(name)
        });

        return parser.parse(text);
    }

    supports(entry: IFileSource): boolean | Promise<boolean> {
        return this.isFile(entry, /^xml$/i);
    }

    async extractMetadata(entry: IFileSource): Promise<SearchMeta> {
        const xml = await this.parse(entry);
        const meta = this.buildMeta(xml, entry.fullPath);

        // Аранжировка и лирика для кэша поиска: без разбора нот и аккордов
        const arrs: Arrangement[] = [];
        let lyrics: Lyrics | null = null;
        const song = xml?.song;
        if (song) {
            const rawArrName = textOf(song.arrangement);
            if (!NON_TONE_ARRANGEMENTS.has(rawArrName.toLowerCase())) {
                arrs.push(this.makeSearchArrangement(
                    this.resolveArrangementName(rawArrName, entry.name),
                    this.parseTuning(song)
                ));
            }
        } else if (xml?.vocals) {
            lyrics = this.parseVocals(xml.vocals);
        }

        const common = await this.fillCommonSearchMeta(entry, meta, null);
        return { ...common, ...this.getSearchArrangements(arrs, Boolean(lyrics?.lines.length)) };
    }

    async process(entry: IFileSource): Promise<LoadedSong> {
        const xml = await this.parse(entry);
        const meta = this.buildMeta(xml, entry.fullPath);

        if (xml?.vocals && !xml?.song) {
            const lyrics = this.parseVocals(xml.vocals);
            const payload: SongPayload = {
                meta,
                arrangements: [],
                beats: [],
                sections: [],
                lyrics,
                stems: [{ id: "full", file: "stems/full.wav" }],
            };

            return {
                payload,
                cover: "",
                audio: null,
                stems: null,
            };
        }

        const song = xml?.song;
        if (!song) {
            throw new Error("Invalid XML: missing <song> or <vocals> root element");
        }

        const beats = this.parseBeats(song);
        const sections = this.parseSections(song);
        const arrangements: Arrangement[] = [];

        const rawArrName = textOf(song.arrangement);
        if (!NON_TONE_ARRANGEMENTS.has(rawArrName.toLowerCase())) {
            const arrangement = this.parseArrangement(song, entry.name, meta.title, true);
            arrangements.push(arrangement);
        }

        const payload: SongPayload = {
            meta,
            arrangements,
            beats,
            sections,
            lyrics: { lines: [], source: "" },
            stems: [{ id: "full", file: "stems/full.wav" }],
        };

        return {
            payload,
            cover: "",
            audio: null,
            stems: null,
        };
    }

    // ── Метаданные (loadSong) ─────────────────────────────────────────────────

    private buildMeta(jObj: any, path: string): SongMeta {
        const song = jObj?.song || {};
        const fallbackTitle = path.replace(/\.[^.]+$/, "");

        const title = textOf(song.title) || fallbackTitle;
        const artist = textOf(song.artistName);
        const album = textOf(song.albumName);
        const yearRaw = parseInt(textOf(song.albumYear), 10);
        const year = Number.isNaN(yearRaw) ? 0 : yearRaw;
        const lenRaw = parseFloat(textOf(song.songLength));
        const duration = Number.isFinite(lenRaw) ? r3(lenRaw) : 0;

        return {
            title,
            artist,
            album,
            year,
            duration,
            path: path,
            cover: false,
            note_offset_ms: 0.0,
        };
    }

    private parseBeats(song: any): Beat[] {
        return asArray(song.ebeats?.ebeat).map((eb: any) => ({
            time: r3(num(eb, "time")),
            measure: int(eb, "measure", -1),
        }));
    }

    private parseSections(song: any): Section[] {
        return asArray(song.sections?.section).map((s: any) => ({
            name: String(s.name ?? ""),
            number: int(s, "number"),
            time: r3(num(s, "startTime")),
        }));
    }

    // ── Аранжировка (parseArrangement + arrangementToWire) ────────────────────

    private resolveArrangementName(rawName: string, fileName: string): string {
        const map: Record<string, string> = {
            "part real_guitar": "Lead",
            "part real_guitar_22": "Rhythm",
            "part real_bass": "Bass",
            "part real_guitar_bonus": "Bonus Lead",
            "part real_bass_22": "Bass 2",
        };
        const low = rawName.toLowerCase().trim();
        if (low in map) return map[low];
        if (!rawName || low.startsWith("part ")) {
            const fname = stemOf(fileName);
            if (fname.includes("lead")) return "Lead";
            if (fname.includes("rhythm")) return "Rhythm";
            if (fname.includes("bass")) return "Bass";
            if (fname.includes("combo")) return "Combo";
            return fname || "arr";
        }
        return rawName;
    }

    private makeArrangementId(name: string): string {
        return name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "arr";
    }

    private parseTuning(song: any): number[] {
        const tuning = [0, 0, 0, 0, 0, 0];
        const tunEl = song.tuning;
        if (tunEl && typeof tunEl === "object") {
            for (let i = 0; i < 6; i++) tuning[i] = int(tunEl, `string${i}`);
            let i = 6;
            while (tunEl[`string${i}`] !== undefined) {
                tuning.push(int(tunEl, `string${i}`));
                i++;
            }
        }
        return tuning;
    }

    private parseArrangement(song: any, fileName: string, songTitle: string, topOnly = true): Arrangement {
        const rawArrName = textOf(song.arrangement);
        const arrName = this.resolveArrangementName(rawArrName, fileName);
        const id = this.makeArrangementId(arrName);

        // Tuning
        const tuning = this.parseTuning(song);

        // Capo
        let capo = 0;
        const capoText = textOf(song.capo);
        if (capoText) {
            const c = parseInt(capoText, 10);
            if (!Number.isNaN(c)) capo = c;
        }

        // Chord templates
        const chordTemplates: ChordTemplate[] = [];
        for (const ct of asArray(song.chordTemplates?.chordTemplate)) {
            const name = String(ct.chordName ?? "");
            const display = String(ct.displayName ?? "").trim() || name;
            let width = 6;
            while (ct[`fret${width}`] !== undefined || ct[`finger${width}`] !== undefined) {
                width++;
            }
            const dnLow = String(ct.displayName ?? "").toLowerCase();
            const isArp = ["arpeggio", "Arpeggio", "arp", "Arp"].some((a) => bool(ct, a))
                || dnLow.includes("-arp")
                || dnLow.includes("arpeggio");

            chordTemplates.push({
                name,
                displayName: display,
                arp: isArp,
                fingers: Array.from({ length: width }, (_, i) => int(ct, `finger${i}`, -1)),
                frets: Array.from({ length: width }, (_, i) => int(ct, `fret${i}`, -1)),
            });
        }

        // Levels
        const allLevels = new Map<number, any>();
        for (const lv of asArray(song.levels?.level)) {
            allLevels.set(int(lv, "difficulty"), lv);
        }
        const nAuthored = allLevels.size;

        const phraseList = asArray(song.phrases?.phrase);
        const iterations = asArray(song.phraseIterations?.phraseIteration);

        if (topOnly && nAuthored > 1 && phraseList.length && iterations.length) {
            const keys = [...allLevels.keys()].sort((a, b) => a - b);
            const need = new Set<number>();
            for (const it of iterations) {
                const pid = int(it, "phraseId");
                if (pid >= phraseList.length) continue;
                const i = upperBound(keys, int(phraseList[pid], "maxDifficulty"));
                if (i) need.add(keys[i - 1]);
            }
            if (need.size) {
                for (const k of [...allLevels.keys()]) {
                    if (!need.has(k)) allLevels.delete(k);
                }
            }
        }

        const parsed = new Map<number, ParsedLevel>();
        for (const [d, el] of allLevels) {
            parsed.set(d, this.parseLevelFully(el, chordTemplates));
        }

        const sliceOf = (p: ParsedLevel, t0: number, t1: number) => {
            const s = <T>(items: T[], times: number[]) =>
                items.slice(lowerBound(times, t0), lowerBound(times, t1));
            return [
                s(p.notes, p.note_times),
                s(p.chords, p.chord_times),
                s(p.anchors, p.anchor_times),
                s(p.hand_shapes, p.hs_times),
            ] as const;
        };

        let notes: InternalNote[] = [];
        let chords: InternalChord[] = [];
        let anchors: InternalAnchor[] = [];
        let handShapes: InternalHandShape[] = [];

        const collect = (p: ParsedLevel, t0: number, t1: number) => {
            const [a, b, c, d] = sliceOf(p, t0, t1);
            notes = notes.concat(a);
            chords = chords.concat(b);
            anchors = anchors.concat(c);
            handShapes = handShapes.concat(d);
        };

        const bestLevelFallback = () => {
            let best: ParsedLevel | null = null;
            let bestN = -1;
            for (const p of parsed.values()) {
                const n = p.notes.length + p.chords.length;
                if (n > bestN) {
                    bestN = n;
                    best = p;
                }
            }
            if (best) collect(best, 0, Infinity);
        };

        let phrases: { start_time: number; end_time: number; max_difficulty: number }[] = [];

        if (nAuthored === 1 && parsed.size) {
            collect(parsed.values().next().value!, 0, Infinity);
        } else if (phraseList.length && iterations.length && parsed.size) {
            let lastEvent = 0;
            for (const p of parsed.values()) {
                for (const n of p.notes) lastEvent = Math.max(lastEvent, n.time + (n.sustain || 0));
                if (p.chord_times.length) lastEvent = Math.max(lastEvent, p.chord_times[p.chord_times.length - 1]);
                if (p.anchor_times.length) lastEvent = Math.max(lastEvent, p.anchor_times[p.anchor_times.length - 1]);
                for (const h of p.hand_shapes) lastEvent = Math.max(lastEvent, h.end_time);
            }
            for (const it of iterations) lastEvent = Math.max(lastEvent, num(it, "time"));
            const songEnd = lastEvent + 1.0;

            for (let i = 0; i < iterations.length; i++) {
                const it = iterations[i];
                const pid = int(it, "phraseId");
                if (pid >= phraseList.length) continue;
                const maxDiff = int(phraseList[pid], "maxDifficulty");
                const tStart = num(it, "time");
                const tEnd = i + 1 < iterations.length ? num(iterations[i + 1], "time") : songEnd;

                const slices = new Map<number, ReturnType<typeof sliceOf>>();
                for (const diff of [...parsed.keys()].sort((a, b) => a - b)) {
                    if (diff > maxDiff) continue;
                    slices.set(diff, sliceOf(parsed.get(diff)!, tStart, tEnd));
                }
                if (!slices.size) continue;

                phrases.push({
                    start_time: r3(tStart),
                    end_time: r3(tEnd),
                    max_difficulty: maxDiff,
                });

                const flatDiff = slices.has(maxDiff) ? maxDiff : Math.max(...slices.keys());
                const [a, b, c, d] = slices.get(flatDiff)!;
                notes = notes.concat(a);
                chords = chords.concat(b);
                anchors = anchors.concat(c);
                handShapes = handShapes.concat(d);
            }

            if (!phrases.length) {
                phrases = [];
                bestLevelFallback();
            }
        } else if (parsed.size) {
            bestLevelFallback();
        }

        notes.sort((a, b) => a.time - b.time);
        chords.sort((a, b) => a.time - b.time);
        anchors.sort((a, b) => a.time - b.time);
        handShapes.sort((a, b) => a.start_time - b.start_time);

        const tones = this.extractTones(song, arrName, songTitle);

        return {
            id,
            name: arrName,
            tuning,
            capo,
            notes: notes.map((n) => this.noteToWire(n)),
            chords: chords.map((c) => this.chordToWire(c)),
            templates: chordTemplates,
            anchors: anchors.map((a) => ({ time: a.time, fret: a.fret, width: a.width })),
            handshapes: handShapes.map((h) => ({
                chord_id: h.chord_id,
                start_time: h.start_time,
                end_time: h.end_time,
                arp: h.arpeggio,
            })),
            phrases,
            tones,
        };
    }

    private parseNoteEl(n: any): InternalNote {
        return {
            time: num(n, "time"),
            string: int(n, "string"),
            fret: int(n, "fret"),
            sustain: num(n, "sustain"),
            slide_to: int(n, "slideTo", -1),
            slide_unpitch_to: int(n, "slideUnpitchTo", -1),
            bend: num(n, "bend"),
            hammer_on: bool(n, "hammerOn"),
            pull_off: bool(n, "pullOff"),
            harmonic: bool(n, "harmonic"),
            harmonic_pinch: bool(n, "harmonicPinch"),
            palm_mute: bool(n, "palmMute"),
            mute: bool(n, "mute"),
            vibrato: bool(n, "vibrato"),
            tremolo: bool(n, "tremolo"),
            accent: bool(n, "accent"),
            link_next: bool(n, "linkNext"),
            tap: bool(n, "tap"),
            fret_hand_mute: bool(n, "fretHandMute"),
            pluck: bool(n, "pluck"),
            slap: bool(n, "slap"),
            right_hand: intOpt(n, "rightHand", -1),
            pick_direction: intOpt(n, "pickDirection", -1),
            ignore: bool(n, "ignore"),
        };
    }

    private createSyntheticNote(
        time: number,
        string: number,
        fret: number,
        flags: { palm_mute: boolean; mute: boolean; fret_hand_mute: boolean; accent: boolean }
    ): InternalNote {
        return {
            time,
            string,
            fret,
            sustain: 0,
            slide_to: -1,
            slide_unpitch_to: -1,
            bend: 0,
            hammer_on: false,
            pull_off: false,
            harmonic: false,
            harmonic_pinch: false,
            palm_mute: flags.palm_mute,
            mute: flags.mute,
            vibrato: false,
            tremolo: false,
            accent: flags.accent,
            link_next: false,
            tap: false,
            fret_hand_mute: flags.fret_hand_mute,
            pluck: false,
            slap: false,
            right_hand: -1,
            pick_direction: -1,
            ignore: false,
        };
    }

    private parseLevelFully(levelEl: any, chordTemplates: ChordTemplate[]): ParsedLevel {
        const lvNotes = asArray(levelEl?.notes?.note)
            .map((n) => this.parseNoteEl(n))
            .sort((a, b) => a.time - b.time);

        const lvChords: InternalChord[] = [];
        for (const c of asArray(levelEl?.chords?.chord)) {
            const t = num(c, "time");
            const cnElems = asArray(c.chordNote);
            const chordNotes: InternalNote[] = cnElems.map((cn) => this.parseNoteEl(cn));
            const cid = int(c, "chordId");
            const chPm = bool(c, "palmMute");
            const chMt = bool(c, "mute");
            const chFhm = bool(c, "fretHandMute");
            const chAcc = bool(c, "accent");

            if (cid >= 0 && cid < chordTemplates.length) {
                const ct = chordTemplates[cid];
                const fretted: [number, number][] = [];
                for (let s = 0; s < ct.frets.length; s++) {
                    if (ct.frets[s] >= 0) fretted.push([s, ct.frets[s]]);
                }
                if (!chordNotes.length) {
                    for (const [s, f] of fretted) {
                        chordNotes.push(this.createSyntheticNote(t, s, f, {
                            palm_mute: chPm,
                            mute: chMt,
                            fret_hand_mute: chFhm,
                            accent: chAcc,
                        }));
                    }
                } else if (chordNotes.length < fretted.length) {
                    const have = new Set(chordNotes.map((n) => n.string));
                    for (const [s, f] of fretted) {
                        if (!have.has(s)) {
                            chordNotes.push(this.createSyntheticNote(t, s, f, {
                                palm_mute: chPm,
                                mute: chMt,
                                fret_hand_mute: chFhm,
                                accent: chAcc,
                            }));
                        }
                    }
                }
            }

            if (chordNotes.length && (chPm || chMt || chFhm || chAcc)) {
                for (let i = 0; i < chordNotes.length && i < cnElems.length; i++) {
                    const cn = chordNotes[i];
                    const el = cnElems[i];
                    if (chPm && el.palmMute === undefined) cn.palm_mute = true;
                    if (chMt && el.mute === undefined) cn.mute = true;
                    if (chFhm && el.fretHandMute === undefined) cn.fret_hand_mute = true;
                    if (chAcc && el.accent === undefined) cn.accent = true;
                }
            }

            chordNotes.sort((a, b) => a.string - b.string);
            const hd = ["highDensity", "highdensity", "HighDensity"].some((a) => bool(c, a));
            lvChords.push({ time: t, chord_id: cid, notes: chordNotes, high_density: hd });
        }
        lvChords.sort((a, b) => a.time - b.time);

        const lvAnchors: InternalAnchor[] = asArray(levelEl?.anchors?.anchor)
            .map((a) => ({
                time: num(a, "time"),
                fret: int(a, "fret"),
                width: int(a, "width", 4),
            }))
            .sort((a, b) => a.time - b.time);

        const lvHs: InternalHandShape[] = asArray(levelEl?.handShapes?.handShape)
            .map((hs) => ({
                chord_id: int(hs, "chordId"),
                start_time: num(hs, "startTime"),
                end_time: num(hs, "endTime"),
                arpeggio: ["arpeggio", "Arpeggio", "arp", "Arp"].some((a) => bool(hs, a)),
            }))
            .sort((a, b) => a.start_time - b.start_time);

        return {
            notes: lvNotes,
            note_times: lvNotes.map((n) => n.time),
            chords: lvChords,
            chord_times: lvChords.map((c) => c.time),
            anchors: lvAnchors,
            anchor_times: lvAnchors.map((a) => a.time),
            hand_shapes: lvHs,
            hs_times: lvHs.map((h) => h.start_time),
        };
    }

    private noteToWire(n: InternalNote): WireNote {
        const out: WireNote & Record<string, any> = {
            t: r3(n.time ?? 0),
            s: n.string ?? 0,
            f: n.fret ?? 0,
            sus: r3(n.sustain ?? 0),
            sl: n.slide_to ?? -1,
            slu: n.slide_unpitch_to ?? -1,
            bn: n.bend ? Math.round(n.bend * 10) / 10 : 0,
            ho: !!n.hammer_on,
            po: !!n.pull_off,
            hm: !!n.harmonic,
            hp: !!n.harmonic_pinch,
            pm: !!n.palm_mute,
            mt: !!n.mute,
            vb: !!n.vibrato,
            tr: !!n.tremolo,
            ac: !!n.accent,
            tp: !!n.tap,
        };
        if (n.link_next) out.ln = true;
        if (n.fret_hand_mute) out.fhm = true;
        if (n.pluck) out.plk = true;
        if (n.slap) out.slp = true;
        if (n.right_hand !== undefined && n.right_hand !== -1) out.rh = n.right_hand;
        if (n.pick_direction !== undefined && n.pick_direction !== -1) out.pkd = n.pick_direction;
        if (n.ignore) out.ig = true;
        return out;
    }

    private chordNoteToWire(cn: InternalNote): WireNote {
        const d = this.noteToWire(cn) as any;
        delete d.t;
        return d;
    }

    private chordToWire(c: InternalChord): WireChord {
        return {
            t: r3(c.time),
            id: c.chord_id,
            hd: c.high_density,
            notes: c.notes.map((cn) => this.chordNoteToWire(cn)),
        };
    }

    // ── Тоны из одиночного XML (tones.js + tonesForPage) ──────────────────────

    private extractTones(song: any, arrName: string, songTitle: string): Tones | null {
        if (NON_TONE_ARRANGEMENTS.has(arrName.trim().toLowerCase())) return null;

        const idName = new Map<number, string>();
        (["tonea", "toneb", "tonec", "toned"] as const).forEach((tag, i) => {
            const val = textOf(song[tag]);
            if (val) idName.set(i, val);
        });

        let base = textOf(song.tonebase);
        const changes: { t: number; name: string }[] = [];

        for (const t of asArray(song.tones?.tone)) {
            const time = t.time;
            let name = String(t.name ?? "");
            const id = String(t.id ?? "");
            if ((!name || name === "N/A") && id) {
                const n = parseInt(id, 10);
                if (!Number.isNaN(n)) name = idName.get(n) ?? `Tone ${id}`;
            }
            if (time !== undefined && name) {
                const tv = parseFloat(String(time));
                if (Number.isFinite(tv)) {
                    changes.push({ t: r3(tv), name });
                }
            }
        }

        if (!base && idName.has(0)) base = idName.get(0)!;
        if (!base && !changes.length) return null;

        changes.sort((a, b) => a.t - b.t);

        const names: Record<string, ToneDescription> = {};
        const registerName = (key: string) => {
            if (key && !names[key]) {
                names[key] = { raw: key, real: "", descriptors: [] };
            }
        };

        registerName(base);
        for (const c of changes) registerName(c.name);

        return { base, changes, names };
    }

    // ── Вокал / лирика (<vocals> XML) ─────────────────────────────────────────

    private parseVocals(vocalsEl: any): Lyrics {
        const rawVocals = asArray(vocalsEl?.vocal);
        if (!rawVocals.length) return { lines: [], source: "" };

        const tokens = rawVocals.map((v: any) => ({
            t: r3(Math.max(0, r3(num(v, "time")) - GAME_LYRIC_LEAD)),
            d: r3(num(v, "length")),
            w: String(v.lyric ?? ""),
        }));

        const lines = this.lyricsFromTokens(tokens);
        if (lines.length) {
            const problem = this.lyricsProblem(lines);
            if (problem) {
                return { lines: [], source: "xml", error: problem };
            }
        }
        return { lines, source: "xml" };
    }

    private lyricsFromTokens(tokens: { t: number; d: number; w: string }[]): LyricLine[] {
        const lines: LyricLine[] = [];
        let cur: [string, boolean][] = [];
        let syl: [number, number, string][] = [];
        let start: number | null = null;
        let last = 0;
        let prevT: number | null = null;

        const flush = () => {
            if (cur.length && start !== null) {
                let text = "";
                let prevSyl = false;
                for (const [w, isSyl] of cur) {
                    if (!text) text = w;
                    else if (prevSyl) text += w;
                    else text += " " + w;
                    prevSyl = isSyl;
                }
                lines.push({ t: r3(start), end: r3(last), text, syl });
            }
            cur = [];
            syl = [];
            start = null;
            last = 0;
        };

        for (const tok of tokens) {
            if (!tok || typeof tok !== "object") continue;
            let w = String(tok.w ?? "");
            const t = Number(tok.t || 0);
            const d = Number(tok.d || 0);
            const eol = w.endsWith("+");
            if (eol) w = w.slice(0, -1);
            const cont = w.endsWith("-");
            if (cont) w = w.slice(0, -1);

            if (w.trim()) {
                if (cur.length && prevT !== null && t - prevT > LYRIC_LINE_GAP) flush();
                if (start === null) start = t;
                const glue = !cur.length || cur[cur.length - 1][1] ? "" : " ";
                cur.push([w, cont]);
                syl.push([r3(t), r3(d), glue + w]);
                last = Math.max(last, d > 0 ? t + d : t + 0.3);
                prevT = t;
            }
            if (eol) flush();
        }
        flush();
        return lines;
    }

    private lyricsProblem(lines: LyricLine[]): string {
        for (const ln of lines) {
            const n = (ln.syl || []).length;
            if (n > 45) {
                return lines.length === 1
                    ? `the lyrics have no line breaks (${n} words in one line)`
                    : `one lyric line holds ${n} words`;
            }
            const w = textWidth(ln.text || "");
            if (w > 110) return `one lyric line is ${w} characters wide`;
            if (n > 1 && (ln.end || 0) - (ln.t || 0) > 45) {
                return `one lyric line lasts ${Math.trunc(ln.end - ln.t)} seconds`;
            }
        }
        return "";
    }
}
