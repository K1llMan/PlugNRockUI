import type { 
    Arrangement, Beat, LoadedSong, Lyrics, SearchMeta, Section, SongMeta, SongPayload, ToneDescription, 
} from "../../../types";
import { BaseCDLCFormat } from "./BaseCDLCFormat";
import { XmlArrangement } from "./XmlArrangement";
import type { IFileSource } from "../interfaces";

const ARRANGEMENT_PRIORITY: Record<string, number> = {
    lead: 0,
    combo: 1,
    rhythm: 2,
    bass: 3,
};

export class XmlFolderArrangement extends BaseCDLCFormat {
    private readonly xmlProcessor = new XmlArrangement();

    constructor() {
        super("xml_folder");
    }

    private async collectFiles(root: IFileSource): Promise<IFileSource[]> {
        if (!root.isDirectory) return [];

        const result: IFileSource[] = [];
        const stack: IFileSource[] = [root];

        while (stack.length > 0) {
            const current = stack.pop()!;
            const children = await current.readDirectory();

            for (const child of children) {
                if (child.isFile) {
                    result.push(child);
                }
            }
        }

        return result.sort((a, b) => a.fullPath.localeCompare(b.fullPath));
    }

    protected async collectPreviewFiles(entry: IFileSource): Promise<IFileSource[]> {
        return this.collectFiles(entry);
    }

    async supports(entry: IFileSource): Promise<boolean> {
        if (!entry.isDirectory) return false;

        const files = await this.collectFiles(entry);
        for (const file of files) {
            if (!(await this.xmlProcessor.supports(file))) continue;

            try {
                const loaded = await this.xmlProcessor.process(file);
                if (loaded.payload.arrangements.length > 0) {
                    return true;
                }
            } catch {
                // Игнорируем невалидные XML при поиске подходящей аранжировки
            }
        }

        return false;
    }

    async extractMetadata(entry: IFileSource): Promise<SearchMeta> {
        if (!entry.isDirectory) {
            throw new Error("XmlFolderArrangement expects a directory entry");
        }

        const files = await this.collectFiles(entry);
        const xmlFiles: IFileSource[] = [];

        for (const file of files) {
            if (await this.xmlProcessor.supports(file)) {
                xmlFiles.push(file);
            }
        }

        if (!xmlFiles.length) {
            throw new Error("No XML files found in directory");
        }

        const metas: Array<{ file: IFileSource; meta: SearchMeta }> = [];
        for (const file of xmlFiles) {
            try {
                const meta = await this.xmlProcessor.extractMetadata(file);
                metas.push({ file, meta });
            } catch {
                // Пропускаем поврежденные XML
            }
        }

        const coverFile = await this.findCoverFile(files);
        const merged = this.mergeMetadata(metas, entry.fullPath, Boolean(coverFile));
        const { arrangements, tuning } = this.combineSearchParts(
            metas.map(({ meta }) => ({ arrangements: meta.arrangements, tuning: meta.tuning }))
        );
        const common = await this.fillCommonSearchMeta(entry, merged, coverFile);
        return { ...common, arrangements, tuning };
    }

    async process(entry: IFileSource): Promise<LoadedSong> {
        if (!entry.isDirectory) {
            throw new Error("XmlFolderArrangement expects a directory entry");
        }

        const files = await this.collectFiles(entry);
        const xmlFiles: IFileSource[] = [];

        for (const file of files) {
            if (await this.xmlProcessor.supports(file)) {
                xmlFiles.push(file);
            }
        }

        if (!xmlFiles.length) {
            throw new Error("No XML files found in directory");
        }

        const loadedItems: Array<{ file: IFileSource; song: LoadedSong }> = [];
        for (const file of xmlFiles) {
            try {
                const song = await this.xmlProcessor.process(file);
                loadedItems.push({ file, song });
            } catch {
                // Пропускаем невалидные XML
            }
        }

        const metaEntries = loadedItems.map(({ file, song }) => ({
            file,
            meta: song.payload.meta,
        }));

        const coverFile = await this.findCoverFile(files);
        const mergedMeta = this.mergeMetadata(metaEntries, entry.fullPath, Boolean(coverFile));

        let beats: Beat[] = [];
        let sections: Section[] = [];
        let lyrics: Lyrics = {
            lines: [],
            source: "",
        };

        const rawArrangements: Arrangement[] = [];

        for (const { song } of loadedItems) {
            const p = song.payload;

            if (!beats.length && p.beats.length) {
                beats = p.beats;
            }
            if (!sections.length && p.sections.length) {
                sections = p.sections;
            }
            if (!lyrics.lines.length && !lyrics.error && (p.lyrics.lines.length || p.lyrics.error)) {
                lyrics = p.lyrics;
            }

            for (const arr of p.arrangements) {
                rawArrangements.push(arr);
            }
        }

        if (!rawArrangements.length) {
            throw new Error("No playable arrangements found in directory XML files");
        }

        const arrangements = this.groupAndNormalizeArrangements(rawArrangements, mergedMeta.title);
        const { audio, stems } = await this.loadAudioAssets(files);
        const cover = coverFile ? await this.getCover(coverFile) : "";

        const payload: SongPayload = {
            meta: mergedMeta,
            arrangements,
            beats,
            sections,
            lyrics,
            stems: stems && stems.size > 0
                ? [...stems.keys()].map((id) => ({ id, file: `stems/${id}.wav` }))
                : [{ id: "full", file: "stems/full.wav" }],
        };

        return {
            payload,
            cover,
            audio,
            stems,
        };
    }

    // ── Объединение метаданных ────────────────────────────────────────────────

    private mergeMetadata(
        items: Array<{ file: IFileSource; meta: SongMeta }>,
        path: string,
        hasCover: boolean
    ): SongMeta {
        let title = "";
        let artist = "";
        let album = "";
        let year = 0;
        let duration = 0;
        let noteOffsetMs = 0.0;

        for (const { file, meta } of items) {
            const fileStem = this.stemOf(file.name);
            const isFallbackTitle = meta.title.toLowerCase() === fileStem;

            if (!title && meta.title && !isFallbackTitle) {
                title = meta.title;
            }
            if (!artist && meta.artist) {
                artist = meta.artist;
            }
            if (!album && meta.album) {
                album = meta.album;
            }
            if (!year && meta.year > 0) {
                year = meta.year;
            }
            if (meta.duration > duration) {
                duration = meta.duration;
            }
            if (!noteOffsetMs && meta.note_offset_ms) {
                noteOffsetMs = meta.note_offset_ms;
            }
        }

        if (!title) {
            const firstNonEmpty = items.find((i) => Boolean(i.meta.title))?.meta.title;
            title = firstNonEmpty || path;
        }

        return {
            title,
            artist,
            album,
            year,
            duration,
            path: path,
            cover: hasCover,
            note_offset_ms: noteOffsetMs,
        };
    }

    // ── Группировка и нормализация аранжировок ────────────────────────────────

    private groupAndNormalizeArrangements(
        arrangements: Arrangement[],
        songTitle: string
    ): Arrangement[] {
        const sorted = [...arrangements].sort(
            (a, b) =>
                (ARRANGEMENT_PRIORITY[a.name.toLowerCase()] ?? 99) -
                (ARRANGEMENT_PRIORITY[b.name.toLowerCase()] ?? 99)
        );

        const usedIds = new Set<string>();

        return sorted.map((arr) => {
            const baseId =
                arr.name
                    .toLowerCase()
                    .replace(/[^a-z0-9]+/g, "_")
                    .replace(/^_+|_+$/g, "") || "arr";

            let id = baseId;
            let suffix = 2;
            while (usedIds.has(id)) {
                id = `${baseId}${suffix++}`;
            }
            usedIds.add(id);

            let tones = arr.tones;
            if (tones?.names && songTitle) {
                const updatedNames: Record<string, ToneDescription> = {};
                for (const [k, v] of Object.entries(tones.names)) {
                    updatedNames[k] = {
                        raw: v.raw,
                        real: v.real || `${songTitle} - ${v.raw}`,
                        descriptors: v.descriptors
                    };
                }
                tones = { ...tones, names: updatedNames };
            }

            return {
                ...arr,
                id,
                tones,
            };
        });
    }
}
