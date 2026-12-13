import { load as loadYaml } from 'js-yaml';

import type { Arrangement, Beat, LoadedSong, LyricLine, Lyrics, SearchMeta, Section, SongMeta, SongPayload } from "../../../types";
import { BaseCDLCFormat } from "./BaseCDLCFormat";
import { isArrangementJsonObject, isLyricsTokensArray, lyricsFromTokens, JsonArrangement } from "./JsonArrangement";
import type { IFileSource } from '../interfaces';

const LYRIC_LINE_RE = /^\s*\[(\d+):(\d+(?:\.\d+)?)\]\s*(.*)$/;
const r3 = (v: number): number => Math.round(v * 1000) / 1000;

export function normPackagePath(p: string): string {
    return String(p).split(/[\\/]/).filter(Boolean).join("/");
}

export interface PackageScanResult {
    allFiles: IFileSource[];
    files: Map<string, IFileSource>;
    byBase: Map<string, IFileSource | null>;
    manifest: Record<string, any> | null;
}

export abstract class BaseFeedpakFormat extends BaseCDLCFormat {
    protected readonly jsonProcessor = new JsonArrangement();

    protected abstract collectPackageSources(entry: IFileSource): Promise<PackageScanResult>;

    protected async collectPreviewFiles(entry: IFileSource): Promise<IFileSource[]> {
        return (await this.collectPackageSources(entry)).allFiles;
    }

    async extractMetadata(entry: IFileSource): Promise<SearchMeta> {
        const { files, byBase, manifest } = await this.collectPackageSources(entry);
        const meta = await this.buildMetaFromSources(manifest, files, byBase, entry.fullPath);

        // Источники аранжировок: из манифеста (с переопределением имени/строя) или все JSON-файлы
        const sources: Array<{ file: IFileSource; name?: string; tuning?: number[] }> = [];
        if (manifest && Array.isArray(manifest.arrangements) && manifest.arrangements.length) {
            for (const item of manifest.arrangements) {
                if (!item || typeof item.file !== "string") continue;
                const fileSource = this.resolvePackageFile(item.file, files, byBase);
                if (!fileSource) continue;
                sources.push({
                    file: fileSource,
                    name: typeof item.name === "string" && item.name.trim() ? item.name.trim() : undefined,
                    tuning: Array.isArray(item.tuning) && item.tuning.length ? item.tuning.map(Number) : undefined,
                });
            }
        } else {
            for (const fileSource of files.values()) {
                if (this.isFile(fileSource, /^json$/i)) sources.push({ file: fileSource });
            }
        }

        const searchArrs: Arrangement[] = [];
        let lyrics: Lyrics | null = null;
        for (const src of sources) {
            const info = await this.readJsonArrangement(src.file);
            if (!info) continue;
            if (info.lyrics) {
                if (!lyrics) lyrics = info.lyrics;
                continue;
            }
            searchArrs.push(this.makeSearchArrangement(
                src.name || info.name,
                src.tuning && src.tuning.length ? src.tuning : info.tuning
            ));
        }

        // Лирика из манифеста (json или txt), если ещё не найдена
        if (!lyrics && typeof manifest?.lyrics === "string" && manifest.lyrics.trim()) {
            const lyricFile = this.resolvePackageFile(manifest.lyrics, files, byBase);
            if (lyricFile) {
                if (this.isFile(lyricFile, /^json$/i)) {
                    const info = await this.readJsonArrangement(lyricFile);
                    if (info?.lyrics) lyrics = info.lyrics;
                } else {
                    const lines = this.lyricsFromText(await lyricFile.readText());
                    if (lines.length) lyrics = { lines, source: "txt" };
                }
            }
        }

        let coverFile: IFileSource | null = null;
        if (typeof manifest?.cover === "string" && manifest.cover.trim()) {
            coverFile = this.resolvePackageFile(manifest.cover, files, byBase);
        } else {
            coverFile = await this.findCoverFile([...files.values()]);
        }

        const common = await this.fillCommonSearchMeta(entry, meta, coverFile);
        return { ...common, ...this.getSearchArrangements(searchArrs, Boolean(lyrics?.lines.length)) };
    }

    // Лёгкое чтение имени/строя/лирики из JSON-файла аранжировки (без разбора нот)
    private async readJsonArrangement(fileSource: IFileSource): Promise<{
        name: string;
        tuning: number[] | undefined;
        lyrics: Lyrics | null;
    } | null> {
        let data: unknown;
        try {
            data = JSON.parse(await fileSource.readText());
        } catch {
            return null;
        }
        if (isLyricsTokensArray(data)) {
            const lines = lyricsFromTokens(data);
            if (!lines.length) return null;
            return { name: "", tuning: undefined, lyrics: { lines, source: "json" } };
        }
        if (isArrangementJsonObject(data)) {
            const stem = this.stemOf(fileSource.name);
            const pretty = stem.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
            const name = typeof data.name === "string" && data.name.trim() ? data.name.trim() : (pretty || "Arrangement");
            const tuning = Array.isArray(data.tuning) ? data.tuning.map(Number) : undefined;
            return { name, tuning, lyrics: null };
        }
        return null;
    }

    async process(entry: IFileSource): Promise<LoadedSong> {
        const { allFiles, files, byBase, manifest } = await this.collectPackageSources(entry);
        return this.assembleSongFromSources(allFiles, files, byBase, manifest, entry.fullPath);
    }

    protected indexEntries(
        relEntries: Array<{ rel: string; file: IFileSource }>,
        allFiles: IFileSource[]
    ): Promise<PackageScanResult> {
        const manifestEntry = relEntries.find((e) => /(^|\/)manifest\.ya?ml$/i.test(e.rel));
        let subRoot = "";
        if (manifestEntry) {
            const idx = manifestEntry.rel.lastIndexOf("/");
            subRoot = idx >= 0 ? manifestEntry.rel.slice(0, idx + 1) : "";
        } else {
            const dirs = relEntries.map((e) => (e.rel.includes("/") ? e.rel.split("/")[0] + "/" : ""));
            if (dirs.length && dirs.every((d) => d && d === dirs[0])) {
                subRoot = dirs[0];
            }
        }

        const files = new Map<string, IFileSource>();
        const byBase = new Map<string, IFileSource | null>();

        for (const { rel, file } of relEntries) {
            const normalizedRel = subRoot && rel.startsWith(subRoot) ? rel.slice(subRoot.length) : rel;
            files.set(normalizedRel, file);

            const base = file.name.toLowerCase();
            byBase.set(base, byBase.has(base) ? null : file);
        }

        return this.loadManifestFromMap(allFiles, files, byBase);
    }

    private async loadManifestFromMap(
        allFiles: IFileSource[],
        files: Map<string, IFileSource>,
        byBase: Map<string, IFileSource | null>
    ): Promise<PackageScanResult> {
        const manifestFile = files.get("manifest.yaml") ?? files.get("manifest.yml") ?? null;
        let manifest: Record<string, any> | null = null;
        if (manifestFile) {
            const text = await manifestFile.readText();
            manifest = (loadYaml(text.replace(/^\uFEFF/, "")) as Record<string, any>) || {};
        }

        return { allFiles, files, byBase, manifest };
    }

    protected resolvePackageFile(
        relPath: string,
        files: Map<string, IFileSource>,
        byBase: Map<string, IFileSource | null>
    ): IFileSource | null {
        const clean = normPackagePath(relPath);
        if (files.has(clean)) return files.get(clean)!;
        const base = clean.split("/").pop()?.toLowerCase() || "";
        return byBase.get(base) || null;
    }

    protected async buildMetaFromSources(
        manifest: Record<string, any> | null,
        files: Map<string, IFileSource>,
        byBase: Map<string, IFileSource | null>,
        path: string
    ): Promise<SongMeta> {
        const fallbackTitle = path.replace(/\.[^.]+$/, "");
        const m = manifest || {};

        let duration = r3(Number(m.duration) || 0);
        if (!duration) {
            for (const f of files.values()) {
                if (await this.jsonProcessor.supports(f)) {
                    const subMeta = await this.jsonProcessor.extractMetadata(f);
                    if (subMeta.duration > duration) duration = subMeta.duration;
                }
            }
        }

        const hasCover = typeof m.cover === "string" && m.cover.trim()
            ? Boolean(this.resolvePackageFile(m.cover, files, byBase))
            : Boolean(await this.findCoverFile([...files.values()]));

        return {
            title: typeof m.title === "string" && m.title.trim() ? m.title.trim() : fallbackTitle,
            artist: typeof m.artist === "string" ? m.artist.trim() : "",
            album: typeof m.album === "string" ? m.album.trim() : "",
            year: Number(m.year) || 0,
            duration,
            path: path,
            cover: hasCover,
            note_offset_ms: Number(m.note_offset_ms) || 0,
        };
    }

    protected async assembleSongFromSources(
        allFiles: IFileSource[],
        files: Map<string, IFileSource>,
        byBase: Map<string, IFileSource | null>,
        manifest: Record<string, any> | null,
        path: string
    ): Promise<LoadedSong> {
        const meta = await this.buildMetaFromSources(manifest, files, byBase, path);

        const arrangements: Arrangement[] = [];
        let beats: Beat[] = [];
        let sections: Section[] = [];
        let lyrics: Lyrics = {
            lines: [],
            source: typeof manifest?.lyrics_source === "string" ? manifest.lyrics_source : "",
        };

        const usedIds = new Set<string>();
        const usedNames = new Set<string>();

        if (manifest && Array.isArray(manifest.arrangements) && manifest.arrangements.length) {
            for (const item of manifest.arrangements) {
                if (!item || typeof item.file !== "string") continue;
                const fileSource = this.resolvePackageFile(item.file, files, byBase);
                if (!fileSource || !(await this.jsonProcessor.supports(fileSource))) continue;

                const loaded = await this.jsonProcessor.process(fileSource);
                if (!beats.length && loaded.payload.beats.length) beats = loaded.payload.beats;
                if (!sections.length && loaded.payload.sections.length) sections = loaded.payload.sections;

                for (const arr of loaded.payload.arrangements) {
                    const name = typeof item.name === "string" && item.name.trim()
                        ? item.name.trim()
                        : arr.name;
                    const id = this.makeUniqueId(
                        typeof item.id === "string" && item.id.trim() ? item.id.trim() : arr.id,
                        usedIds
                    );
                    usedNames.add(name.toLowerCase());

                    arrangements.push({
                        ...arr,
                        id,
                        name,
                        tuning: Array.isArray(item.tuning) && item.tuning.length ? item.tuning : arr.tuning,
                        capo: typeof item.capo === "number" ? item.capo : arr.capo,
                    });
                }
            }
        } else {
            for (const fileSource of files.values()) {
                if (!(await this.jsonProcessor.supports(fileSource))) continue;
                const loaded = await this.jsonProcessor.process(fileSource);

                if (!beats.length && loaded.payload.beats.length) beats = loaded.payload.beats;
                if (!sections.length && loaded.payload.sections.length) sections = loaded.payload.sections;

                if (loaded.payload.lyrics.lines.length || loaded.payload.lyrics.error) {
                    lyrics = loaded.payload.lyrics;
                }

                for (const arr of loaded.payload.arrangements) {
                    const fallbackName = this.stemOf(fileSource.name)
                        .replace(/[_-]+/g, " ")
                        .replace(/\b\w/g, (c) => c.toUpperCase());
                    const name = arr.name && !usedNames.has(arr.name.toLowerCase())
                        ? arr.name
                        : fallbackName || arr.name;
                    usedNames.add(name.toLowerCase());

                    const id = this.makeUniqueId(arr.id, usedIds);
                    arrangements.push({ ...arr, id, name });
                }
            }
            this.sortArrangementsByPriority(arrangements);
        }

        if (!arrangements.length) {
            throw new Error(`No playable arrangements found in ${path}`);
        }

        if (typeof manifest?.lyrics === "string" && manifest.lyrics.trim()) {
            const lyricFile = this.resolvePackageFile(manifest.lyrics, files, byBase);
            if (lyricFile) {
                if (await this.jsonProcessor.supports(lyricFile)) {
                    const loadedLyrics = await this.jsonProcessor.process(lyricFile);
                    lyrics = {
                        ...loadedLyrics.payload.lyrics,
                        source: lyrics.source || loadedLyrics.payload.lyrics.source,
                    };
                } else {
                    const txt = await lyricFile.readText();
                    const lines = this.lyricsFromText(txt);
                    lyrics = { lines, source: lyrics.source || "txt" };
                }
            }
        }

        let coverUrl = "";
        let coverFile: IFileSource | null = null;
        if (typeof manifest?.cover === "string" && manifest.cover.trim()) {
            coverFile = this.resolvePackageFile(manifest.cover, files, byBase);
        }
        if (!coverFile) {
            coverFile = await this.findCoverFile(allFiles);
        }
        if (coverFile) {
            coverUrl = await this.getCover(coverFile);
            meta.cover = true;
        }

        const { audio, stems } = await this.resolvePackageAudio(manifest, files, byBase, allFiles);
        const payloadStems = stems && stems.size > 0
            ? [...stems.keys()].map((id) => ({ id, file: `stems/${id}.ogg` }))
            : [{ id: "full", file: "stems/full.wav" }];

        const payload: SongPayload = {
            meta,
            arrangements,
            beats,
            sections,
            lyrics,
            stems: payloadStems,
        };

        return {
            payload,
            cover: coverUrl,
            audio,
            stems,
        };
    }

    private async resolvePackageAudio(
        manifest: Record<string, any> | null,
        files: Map<string, IFileSource>,
        byBase: Map<string, IFileSource | null>,
        allFiles: IFileSource[]
    ): Promise<{ audio: Blob | null; stems: Map<string, Blob> | null }> {
        if (manifest && Array.isArray(manifest.stems) && manifest.stems.length) {
            const stems = new Map<string, Blob>();
            for (const s of manifest.stems) {
                if (!s || typeof s.file !== "string") continue;
                const sf = this.resolvePackageFile(s.file, files, byBase);
                if (!sf) continue;
                const id = typeof s.id === "string" && s.id.trim() ? s.id.trim() : this.stemOf(sf.name);
                stems.set(id, await this.processAudio(sf));
            }
            if (stems.size > 0) {
                const audio = stems.get("full") ?? stems.values().next().value ?? null;
                return { audio, stems };
            }
        }

        return this.loadAudioAssets(allFiles);
    }

    private makeUniqueId(baseId: string, used: Set<string>): string {
        const clean = baseId.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "arr";
        let candidate = clean;
        let i = 2;
        while (used.has(candidate)) {
            candidate = `${clean}${i++}`;
        }
        used.add(candidate);
        return candidate;
    }

    private sortArrangementsByPriority(arrangements: Arrangement[]): void {
        const order = (name: string): number => {
            if (/lead/i.test(name)) return 0;
            if (/combo/i.test(name)) return 1;
            if (/rhythm/i.test(name)) return 2;
            if (/bass/i.test(name)) return 3;
            return 99;
        };
        arrangements.sort((a, b) => order(a.name) - order(b.name));
    }

    private lyricsFromText(text: string): LyricLine[] {
        const out: LyricLine[] = [];
        for (const ln of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
            const m = LYRIC_LINE_RE.exec(ln);
            if (!m) continue;
            const txt = m[3].trim();
            if (txt) {
                out.push({
                    t: r3(parseInt(m[1], 10) * 60 + parseFloat(m[2])),
                    end: 0,
                    text: txt,
                    syl: [],
                });
            }
        }
        for (let i = 0; i < out.length; i++) {
            const next = i + 1 < out.length ? out[i + 1].t : out[i].t + 4;
            out[i].end = r3(Math.min(next, out[i].t + 8));
        }
        return out;
    }
}
