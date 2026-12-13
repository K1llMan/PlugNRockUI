import type { 
    Arrangement, Beat, ChordTemplate, LoadedSong, LyricLine, Lyrics,
    SearchMeta, Section, SongMeta, SongPayload, Tones, WireChord, WireNote
} from "../../../types";
import { BaseCDLCFormat } from "./BaseCDLCFormat";
import type { IFileSource } from '../interfaces';

const LYRIC_LINE_GAP = 10.0;
const DESCRIPTOR_RE = /^\$\[\d+\]\s*/;

const r3 = (v: number): number => Math.round(v * 1000) / 1000;

const isWide = (ch: string): boolean =>
    /[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6]/.test(ch);

function textWidth(s: string): number {
    let n = 0;
    for (const ch of s) n += isWide(ch) ? 2 : 1;
    return n;
}

export function isArrangementJsonObject(data: unknown): data is Record<string, any> {
    if (!data || typeof data !== "object" || Array.isArray(data)) return false;
    const obj = data as Record<string, any>;
    return Array.isArray(obj.notes) || Array.isArray(obj.chords);
}

export function isLyricsTokensArray(data: unknown): data is Array<{ t?: number; d?: number; w?: string }> {
    return Array.isArray(data) && data.length > 0 && typeof data[0] === "object" && data[0] !== null && "w" in data[0];
}

export function toneRealName(defn: Record<string, any>, title: string): string {
    const words: string[] = [];
    for (const d of defn.ToneDescriptors || []) {
        if (typeof d !== "string") continue;
        const w = d.replace(DESCRIPTOR_RE, "").trim();
        if (w) words.push(w.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()));
    }
    if (!words.length) return "";
    let sep = defn.NameSeparator;
    sep = typeof sep === "string" && sep.trim() ? sep : " - ";
    return title ? `${title}${sep}${words.join(" ")}` : words.join(" ");
}

export function tonesForPage(tones: unknown, title: string): Tones | null {
    const out: {
        base: string;
        changes: { t: number; name: string }[];
        names: Record<string, { raw: string; real: string }>;
    } = { base: "", changes: [], names: {} };

    if (!tones || typeof tones !== "object") return out;
    const tObj = tones as Record<string, any>;

    const defs = Array.isArray(tObj.definitions)
        ? tObj.definitions.filter((d: any) => d && typeof d === "object")
        : [];

    for (const d of defs) {
        const key = d.Key || d.Name || "";
        if (typeof key !== "string" || !key) continue;
        const entry = { raw: key, real: toneRealName(d, title) };
        out.names[key] = entry;
        if (typeof d.Name === "string" && d.Name && !(d.Name in out.names)) {
            out.names[d.Name] = entry;
        }
    }

    if (tObj.names && typeof tObj.names === "object") {
        for (const [k, v] of Object.entries(tObj.names)) {
            if (v && typeof v === "object" && !(k in out.names)) {
                const val = v as Record<string, any>;
                out.names[k] = {
                    raw: String(val.raw ?? k),
                    real: String(val.real ?? ""),
                };
            }
        }
    }

    if (typeof tObj.base === "string" && tObj.base.trim()) {
        out.base = tObj.base.trim();
    } else if (defs.length === 1) {
        out.base = defs[0].Key || "";
    }

    if (Array.isArray(tObj.changes)) {
        for (const c of tObj.changes) {
            if (!c || typeof c.name !== "string") continue;
            const tv = Number(c.t);
            if (!Number.isFinite(tv)) continue;
            out.changes.push({ t: r3(tv), name: c.name });
        }
    }
    out.changes.sort((a, b) => a.t - b.t);

    if (out.base && !(out.base in out.names)) {
        out.names[out.base] = { raw: out.base, real: "" };
    }
    for (const c of out.changes) {
        if (c.name && !(c.name in out.names)) {
            out.names[c.name] = { raw: c.name, real: "" };
        }
    }

    return out;
}

export function lyricsFromTokens(tokens: Array<{ t?: number; d?: number; w?: string }>): LyricLine[] {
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

export function lyricsProblem(lines: LyricLine[]): string {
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

export class JsonArrangement extends BaseCDLCFormat {
    constructor() {
        super('json');
    }

    private async parseJson(entry: IFileSource): Promise<unknown> {
        const text = await entry.readText();
        return JSON.parse(text);
    }

    private makeArrangementId(name: string): string {
        return name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "arr";
    }

    private estimateDuration(data: unknown): number {
        let maxT = 0;
        if (isArrangementJsonObject(data)) {
            for (const n of asArray<WireNote>(data.notes)) {
                maxT = Math.max(maxT, Number(n?.t || 0) + Number(n?.sus || 0));
            }
            for (const c of asArray<WireChord>(data.chords)) {
                maxT = Math.max(maxT, Number(c?.t || 0));
            }
            for (const p of asArray<{ end_time?: number }>(data.phrases)) {
                maxT = Math.max(maxT, Number(p?.end_time || 0));
            }
            for (const b of asArray<Beat>(data.beats)) {
                maxT = Math.max(maxT, Number(b?.time || 0));
            }
        } else if (isLyricsTokensArray(data)) {
            for (const tok of data) {
                maxT = Math.max(maxT, Number(tok?.t || 0) + Number(tok?.d || 0));
            }
        }
        return r3(maxT);
    }

    private buildMeta(data: unknown, path: string): SongMeta {
        const stem = this.stemOf(path);
        const prettyStem = stem.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

        let title = prettyStem || path;
        let artist = "";
        let album = "";
        let year = 0;

        if (isArrangementJsonObject(data)) {
            const meta = data.meta && typeof data.meta === "object" ? data.meta : {};
            if (typeof meta.title === "string" && meta.title.trim()) title = meta.title.trim();
            else if (typeof data.title === "string" && data.title.trim()) title = data.title.trim();

            if (typeof meta.artist === "string") artist = meta.artist.trim();
            if (typeof meta.album === "string") album = meta.album.trim();
            if (typeof meta.year === "number") year = meta.year;
        }

        return {
            title,
            artist,
            album,
            year,
            duration: this.estimateDuration(data),
            path: path,
            cover: false,
            note_offset_ms: 0.0,
        };
    }

    async supports(entry: IFileSource): Promise<boolean> {
        if (!this.isFile(entry, /^json$/i)) return false;
        try {
            const data = await this.parseJson(entry);
            return isArrangementJsonObject(data) || isLyricsTokensArray(data);
        } catch (e) {
            return false;
        }
    }

    async extractMetadata(entry: IFileSource): Promise<SearchMeta> {
        const data = await this.parseJson(entry);
        const meta = this.buildMeta(data, entry.fullPath);

        // Аранжировка и лирика для кэша поиска
        const arrs: Arrangement[] = [];
        let lyrics: Lyrics | null = null;

        if (isLyricsTokensArray(data)) {
            const lines = lyricsFromTokens(data);
            if (lines.length) lyrics = { lines, source: "json" };
        } else if (isArrangementJsonObject(data)) {
            const stem = this.stemOf(entry.name);
            const fromFile = stem.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
            const arrName = (typeof data.name === "string" && data.name.trim())
                ? data.name.trim()
                : (fromFile || "Arrangement");
            const tuning = Array.isArray(data.tuning) ? data.tuning.map(Number) : undefined;
            arrs.push(this.makeSearchArrangement(arrName, tuning));
        }

        const common = await this.fillCommonSearchMeta(entry, meta, null);
        return { ...common, ...this.getSearchArrangements(arrs, Boolean(lyrics?.lines.length)) };
    }

    async process(entry: IFileSource): Promise<LoadedSong> {
        const data = await this.parseJson(entry);
        const meta = this.buildMeta(data, entry.fullPath);

        // Ветка файла токенов вокала (массив [{ t, d, w }])
        if (isLyricsTokensArray(data)) {
            const lines = lyricsFromTokens(data);
            const problem = lines.length ? lyricsProblem(lines) : "";
            const lyrics = problem
                ? { lines: [], source: "json", error: problem }
                : { lines, source: "json" };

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

        if (!isArrangementJsonObject(data)) {
            throw new Error("Invalid arrangement JSON: expected wire object with notes/chords or lyrics tokens");
        }

        const stem = this.stemOf(entry.name);
        const fromFile = stem.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
        const arrName = (typeof data.name === "string" && data.name.trim())
            ? data.name.trim()
            : (fromFile || "Arrangement");

        const arrangement: Arrangement = {
            id: typeof data.id === "string" && data.id.trim()
                ? data.id.trim()
                : this.makeArrangementId(arrName),
            name: arrName,
            tuning: Array.isArray(data.tuning) ? data.tuning.map(Number) : [0, 0, 0, 0, 0, 0],
            capo: Number(data.capo) || 0,
            notes: Array.isArray(data.notes) ? (data.notes as WireNote[]) : [],
            chords: Array.isArray(data.chords) ? (data.chords as WireChord[]) : [],
            templates: Array.isArray(data.templates) ? (data.templates as ChordTemplate[]) : [],
            anchors: Array.isArray(data.anchors) ? data.anchors : [],
            handshapes: Array.isArray(data.handshapes) ? data.handshapes : [],
            phrases: Array.isArray(data.phrases)
                ? data.phrases.map((p: any) => ({
                    start_time: Number(p?.start_time || 0),
                    end_time: Number(p?.end_time || 0),
                    max_difficulty: Number(p?.max_difficulty || 0),
                }))
                : [],
            tones: tonesForPage(data.tones, meta.title),
        };

        const beats: Beat[] = Array.isArray(data.beats)
            ? data.beats.map((b: any) => ({
                time: r3(Number(b?.time || 0)),
                measure: Number(b?.measure ?? -1),
            }))
            : [];

        const sections: Section[] = Array.isArray(data.sections)
            ? data.sections.map((s: any) => ({
                name: String(s?.name ?? ""),
                number: Number(s?.number ?? 0),
                time: r3(Number(s?.time || 0)),
            }))
            : [];

        const payload: SongPayload = {
            meta,
            arrangements: [arrangement],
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
}

function asArray<T>(val: unknown): T[] {
    return Array.isArray(val) ? (val as T[]) : [];
}
