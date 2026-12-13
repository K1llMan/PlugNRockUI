import type { Arrangement, Beat, LoadedSong, LyricLine, Lyrics, SearchMeta, Section, SongMeta, SongPayload, ToneDescription, Tones, } from "../../../types";
import { BaseCDLCFormat, PREVIEW_MAX_DURATION_SEC } from "./BaseCDLCFormat";
import { XmlArrangement } from "./XmlArrangement";
import { Psarc } from "../formats/psarc";
import { Sng, type SngData } from "../formats/sng";
import type { IFileSource } from "../interfaces";

const ARRANGEMENT_PRIORITY: Record<string, number> = {
  lead: 0,
  combo: 1,
  rhythm: 2,
  bass: 3,
};

const SKIP_SNG_STEMS = ["vocals", "jvocals", "showlights"];

const GAME_LYRIC_LEAD = 0.100;
const LYRIC_LINE_GAP = 10.0;

const r3 = (v: number): number => Math.round(v * 1000) / 1000;

interface ManifestAttributes {
  ArrangementName?: string;
  SongKey?: string;
  SongName?: string;
  ArtistName?: string;
  AlbumName?: string;
  SongYear?: string | number;
  SongLength?: string | number;
  Tuning?: Record<string, number> | number[];
  ToneBase?: string;
  ToneA?: string;
  ToneB?: string;
  ToneC?: string;
  ToneD?: string;
  Tones?: Array<{
    Time?: number | string;
    Name?: string;
    Id?: number | string;
    Key?: string;
    ToneDescriptors?: string[]
  }>;
  ArrangementProperties?: {
    pathLead?: number | boolean;
    pathRhythm?: number | boolean;
    pathBass?: number | boolean;
    bonusArr?: number | boolean;
    represent?: number | string;
  };
  [key: string]: unknown;
}

export class PsarcArrangement extends BaseCDLCFormat {
  private readonly xmlProcessor = new XmlArrangement();

  constructor() {
    super("psarc");
  }

  supports(entry: IFileSource): boolean {
    return this.isFile(entry, /^psarc$/i);
  }

  protected async collectPreviewFiles(entry: IFileSource): Promise<IFileSource[]> {
    const archive = await Psarc.fromFileSource(entry);
    return archive.getAllFileSources();
  }

  /**
   * В PSARC у превью-wem нет характерного имени (числовой id), поэтому
   * ищем его как самый маленький wem: если wem в архиве два и более,
   * наименьший с длительностью не более PREVIEW_MAX_DURATION_SEC — превью.
   * Так мы не читаем большой основной wem (до 13 МБ) без необходимости.
   */
  protected async findDedicatedPreview(files: IFileSource[]): Promise<IFileSource | null> {
    const wems = files.filter((f) => this.checkExtensions(f, /^wem$/i));
    if (wems.length < 2) {
      return null;
    }

    const sized: Array<{ file: IFileSource; size: number }> = [];
    for (const f of wems) {
      sized.push({ file: f, size: (await f.stat()).size });
    }
    sized.sort((a, b) => a.size - b.size);

    const smallest = sized[0].file;
    const duration = this.wemDuration(await smallest.readBytes());
    return duration > 0 && duration <= PREVIEW_MAX_DURATION_SEC ? smallest : null;
  }

  async extractMetadata(entry: IFileSource): Promise<SearchMeta> {
    if (!this.supports(entry)) {
      throw new Error("PsarcArrangement expects a .psarc file");
    }

    const archive = await Psarc.fromFileSource(entry);
    const files = await archive.getAllFileSources();
    const coverFile = await this.findCoverFile(files);
    const fallbackTitle = this.stemOf(entry.name);

    // ── Быстрый путь метаданных: без чтения и разбора SNG/XML ──────────────
    // Всё нужное (партии, строй, длительность, теги песни) уже есть в
    // манифестах (.json / .hsan) и в именах файлов. Полное чтение SNG/XML
    // происходит только в process().
    const manifests = await this.buildManifestIndex(files);

    // 1. Аранжировки — по именам SNG-файлов (быстрый путь), строй и
    //    длительность берём из манифеста соответствующей аранжировки.
    const sngFiles = this.filterArrangementSngFiles(files);
    const searchArrs: Arrangement[] = [];
    const seenKeys = new Set<string>();
    for (const sngEntry of sngFiles) {
      const stem = this.stemOf(sngEntry.name);
      if (!this.isArrangementStem(stem)) continue;
      const arrName = this.nameFromStem(stem);
      // Сначала ищем манифест по stem файла, иначе — по имени партии (.hsan)
      let attrs = this.getArrangementManifest(manifests, sngEntry.name);
      if (!attrs.ArrangementName) {
        attrs = this.findManifestByArrangement(manifests, arrName);
      }
      const tuning = this.manifestTuning(attrs) ?? [0, 0, 0, 0, 0, 0];
      const arr = this.makeSearchArrangement(attrs.ArrangementName || arrName, tuning);
      const key = this.arrangementDedupeKey(arr.name, arr.tuning);
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      searchArrs.push(arr);
    }

    // 2. Лирика — по наличию vocals-файла (SNG или манифест Vocals)
    const hasVocals = this.hasVocalsTrack(files);

    // 3. Мета песне — из манифеста первой подходящей аранжировки
    //    в порядке Lead → Rhythm → Bass
    const metaAttrs = this.pickPrimaryManifestAttrs(manifests);
    const meta = this.buildMetaFromManifest(
      metaAttrs,
      0,
      fallbackTitle,
      entry.fullPath,
      Boolean(coverFile)
    );

    const commonSearchMeta = await this.fillCommonSearchMeta(entry, meta, coverFile);

    // Маску партий и строй объединяем из аранжировок; бит вокала —
    // по наличию vocals-дорожки (быстрый путь без парсинга лирики)
    const { arrangements, tuning } = this.getSearchArrangements(searchArrs, hasVocals);

    return {
      ...commonSearchMeta,
      arrangements,
      tuning,
    };
  }

  async process(entry: IFileSource): Promise<LoadedSong> {
    if (!this.supports(entry)) {
      throw new Error("PsarcArrangement expects a .psarc file");
    }

    const archive = await Psarc.fromFileSource(entry);
    const files = await archive.getAllFileSources();
    const fallbackTitle = this.stemOf(entry.name);

    const coverFile = await this.findCoverFile(files);
    const manifests = await this.buildManifestIndex(files);

    let mergedMeta: SongMeta | null = null;
    let beats: Beat[] = [];
    let sections: Section[] = [];
    let lyrics: Lyrics = {
      lines: [],
      source: "",
    };

    const rawArrangements: Arrangement[] = [];
    const seenKeys = new Set<string>();

    // ── 1. В первую очередь ищем и парсим XML-аранжировки ───────────────
    const xmlFiles = files.filter((f) => this.checkExtensions(f, /^xml$/i));
    if (xmlFiles.length > 0) {
      const loadedXmlItems: Array<{ file: IFileSource; song: LoadedSong }> = [];

      for (const file of xmlFiles) {
        try {
          const song = await this.xmlProcessor.process(file);
          const attrs = this.getArrangementManifest(manifests, file.name);

          this.updateToneDescriptors(attrs, song.payload.arrangements[0]);

          loadedXmlItems.push({ file, song });
        } catch {
          // Пропускаем повреждённые или неподдерживаемые XML
        }
      }

      if (loadedXmlItems.length > 0) {
        mergedMeta = this.mergeXmlMetadata(
          loadedXmlItems.map(({ file, song }) => ({
            file,
            meta: song.payload.meta,
          })),
          fallbackTitle,
          Boolean(coverFile)
        );

        for (const { song } of loadedXmlItems) {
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
            seenKeys.add(this.arrangementDedupeKey(arr.name, arr.tuning));
          }
        }
      }
    }

    // ── 2. Затем ищем и парсим SNG-аранжировки ────────────────────────────
    const sngFiles = this.filterArrangementSngFiles(files);
    const sngRecords = new Map<Arrangement, SngData>();
    let sngMetaAttrs: ManifestAttributes | null = null;
    const failedSng: string[] = [];

    for (const sngEntry of sngFiles) {
      const stem = this.stemOf(sngEntry.name);
      const attrs = this.getArrangementManifest(manifests, sngEntry.name);
      const arrName = attrs.ArrangementName || this.nameFromStem(stem);

      if (!sngMetaAttrs && attrs.SongName) {
        sngMetaAttrs = attrs;
      }

      try {
        const sng = new Sng(sngEntry);
        const rec = await sng.read();
        const arr = await sng.getArrangement(arrName);

        const dedupeKey = this.arrangementDedupeKey(arr.name, arr.tuning);
        if (seenKeys.has(dedupeKey)) {
          continue;
        }

        const tones = this.extractTonesFromManifest(attrs, rec);
        if (tones && !arr.tones) {
          arr.tones = tones;
        }

        this.updateToneDescriptors(attrs, arr);

        rawArrangements.push(arr);
        sngRecords.set(arr, rec);
        seenKeys.add(dedupeKey);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        failedSng.push(`${sngEntry.name} (${msg})`);
      }
    }

    if (!rawArrangements.length) {
      const reason = failedSng.length ? ` (${failedSng.join(", ")})` : "";
      throw new Error(`No playable arrangements found in PSARC archive${reason}`);
    }

    // ── 3. Дополняем метаданные, биты и секции из SNG, если XML их не дал ─
    if (!mergedMeta) {
      const firstSngRec = sngRecords.values().next().value;
      const mdDuration = firstSngRec?.MetaData.SongLength || 0;
      const primaryAttrs = sngMetaAttrs ?? this.pickPrimaryManifestAttrs(manifests);

      mergedMeta = this.buildMetaFromManifest(
        primaryAttrs,
        mdDuration,
        fallbackTitle,
        entry.fullPath,
        Boolean(coverFile)
      );
    }

    const sortedArrangements = this.groupAndNormalizeArrangements(
      rawArrangements,
      mergedMeta.title
    );

    // Выбираем таймлайн (биты и секции) из приоритетной SNG-аранжировки, если их не было в XML
    if ((!beats.length || !sections.length) && sngRecords.size > 0) {
      let timelineRec: SngData | undefined;
      for (const arr of sortedArrangements) {
        const rec = sngRecords.get(arr);
        if (rec) {
          timelineRec = rec;
          break;
        }
      }
      if (!timelineRec) {
        timelineRec = sngRecords.values().next().value;
      }

      if (timelineRec) {
        if (!beats.length) {
          beats = timelineRec.Beats.map((b) => ({
            time: r3(b.Time),
            measure: b.Mask & 1 ? b.Measure : -1,
          }));
        }
        if (!sections.length) {
          sections = timelineRec.Sections.map((sec) => ({
            name: sec.Name,
            number: sec.Number,
            time: r3(sec.StartTime),
          }));
        }
      }
    }

    // Если лирика не найдена в XML, пробуем извлечь её из vocals.sng
    if (!lyrics.lines.length && !lyrics.error) {
      const vocalLyrics = await this.extractLyricsFromVocalSng(files);
      if (vocalLyrics) {
        lyrics = vocalLyrics;
      }
    }

    // ── 4. Загружаем аудио (WEM/OGG/WAV...) и обложку (DDS/PNG/JPG...) ────
    const { audio, stems } = await this.loadAudioAssets(files);
    const cover = coverFile ? await this.getCover(coverFile) : "";

    const payload: SongPayload = {
      meta: mergedMeta,
      arrangements: sortedArrangements,
      beats,
      sections,
      lyrics,
      stems:
        stems && stems.size > 0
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

  // ── Работа с манифестами (.json / .hsan) ─────────────────────────────────
  private getArrangementManifest(manifests: Map<string, ManifestAttributes>, name: string) {
    const stem = this.stemOf(name);
    return manifests.get(stem) ?? {};
  }

  private toTitleCase(str: string): string {
    return str
      .toLowerCase()
      .replace(/(^|[\s-])(\S)/g, (match, separator, char) => {
        return separator + char.toUpperCase();
      });
  }

  private updateToneDescriptors(attrs: ManifestAttributes, arrangement: Arrangement | undefined) {
    if (!arrangement)
      return;

    const tones = arrangement.tones;

    if (!tones)
      return;

    const attrsTones = attrs.Tones;
    attrsTones?.forEach(t => {
      t.ToneDescriptors = t.ToneDescriptors
        ?.map(d => this.toTitleCase(/(?<=]).+/.exec(d)?.[0] || ''));
    }
    );

    Object.entries(tones.names ?? {}).forEach(([k, v]) =>
      v.descriptors = attrsTones
        ?.find(t => t.Key == v.raw)
        ?.ToneDescriptors
    );
  }

  private normalizeKeys<T>(input: unknown): T {
    if (Array.isArray(input)) {
      return input.map((item) => this.normalizeKeys(item)) as unknown as T;
    }

    if (input !== null && typeof input === "object") {
      const result: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(input)) {
        const cleanKey = key.replace(/_/g, "");
        result[cleanKey] = this.normalizeKeys(value);
      }
      return result as T;
    }

    return input as T;
  }

  private async buildManifestIndex(files: IFileSource[]): Promise<Map<string, ManifestAttributes>> {
    const idx = new Map<string, ManifestAttributes>();
    const manifestFiles = files.filter((f) => this.checkExtensions(f, /^(json|hsan)$/i));

    for (const file of manifestFiles) {
      let data: unknown;
      try {
        data = JSON.parse(await file.readText());
      } catch {
        continue;
      }

      if (!data || typeof data !== "object" || Array.isArray(data)) continue;
      const entries = (data as { Entries?: Record<string, unknown> }).Entries;
      if (!entries || typeof entries !== "object" || Array.isArray(entries)) continue;

      const entryValues = Object.values(entries);
      for (const v of entryValues) {
        if (!v || typeof v !== "object") continue;

        const rawAttrs = (v as { Attributes?: unknown }).Attributes;
        if (!rawAttrs || typeof rawAttrs !== "object") continue;

        // Очищаем ключи от символов "_"
        const attrs = this.normalizeKeys<ManifestAttributes>(rawAttrs);

        const rawName = attrs.ArrangementName;
        const arrName = typeof rawName === "string" ? rawName : "";
        if (!arrName || ["Vocals", "JVocals", "ShowLights"].includes(arrName)) {
          continue;
        }

        const keys = new Set<string>();
        const songKey = typeof attrs.SongKey === "string" ? attrs.SongKey : "";
        if (songKey) {
          keys.add(`${songKey}_${arrName}`.toLowerCase());
        }
        if (entryValues.length === 1) {
          keys.add(this.stemOf(file.name));
        }

        for (const k of keys) {
          const prev = idx.get(k);
          if (!prev || Object.keys(attrs).length >= Object.keys(prev).length) {
            idx.set(k, attrs);
          }
        }
      }
    }

    return idx;
  }

  private pickPrimaryManifestAttrs(manifests: Map<string, ManifestAttributes>): ManifestAttributes {
    // Приоритет: первая подходящая аранжировка в порядке Lead → Rhythm → Bass
    for (const wanted of ["Lead", "Rhythm", "Bass"]) {
      for (const attrs of manifests.values()) {
        if (attrs.ArrangementName === wanted && attrs.SongName) {
          return attrs;
        }
      }
    }
    // Fallback: первый манифест с заполненным SongName
    for (const attrs of manifests.values()) {
      if (attrs.SongName) {
        return attrs;
      }
    }
    return {};
  }

  // Извлекает массив строя из манифеста аранжировки:
  // Tuning может быть объектом {string0..string5} или массивом чисел
  private manifestTuning(attrs: ManifestAttributes): number[] | null {
    const t = attrs.Tuning;
    if (!t) return null;
    if (Array.isArray(t)) {
      return t.length ? [...t] : null;
    }
    const strings = Object.keys(t)
      .filter((k) => /^string\d+$/i.test(k))
      .sort((a, b) => parseInt(a.slice(6), 10) - parseInt(b.slice(6), 10))
      .map((k) => Number(t[k]));
    return strings.length ? strings : null;
  }

  // Fallback-поиск манифеста аранжировки по имени партии (для .hsan,
  // где ключ индекса — songKey_arrangementName, а не stem файла)
  private findManifestByArrangement(
    manifests: Map<string, ManifestAttributes>,
    arrName: string
  ): ManifestAttributes {
    for (const attrs of manifests.values()) {
      if (attrs.ArrangementName === arrName) return attrs;
    }
    return {};
  }

  // Считает stem аранжировки (Lead/Rhythm/Bass/Combo), исключая вокал и шоулайты
  private isArrangementStem(stem: string): boolean {
    if (SKIP_SNG_STEMS.some((skip) => stem.includes(skip))) return false;
    return /lead|rhythm|bass|combo/.test(stem);
  }

  // Наличие вокальной дорожки: по SNG-файлу или манифесту Vocals
  private hasVocalsTrack(files: IFileSource[]): boolean {
    const hasVocalSng = files.some((f) => {
      if (!this.checkExtensions(f, /^sng$/i)) return false;
      const stem = this.stemOf(f.name);
      return stem.includes("vocals") || stem.includes("jvocals");
    });
    if (hasVocalSng) return true;
    // buildManifestIndex пропускает Vocals, поэтому проверяем по именам файлов манифестов
    return files.some((f) => {
      if (!this.checkExtensions(f, /^(json|hsan)$/i)) return false;
      const stem = this.stemOf(f.name);
      return stem.includes("vocals") || stem.includes("jvocals");
    });
  }

  private buildMetaFromManifest(
    attrs: ManifestAttributes,
    fallbackDuration: number,
    fallbackTitle: string,
    path: string,
    hasCover: boolean
  ): SongMeta {
    const title = String(attrs.SongName ?? "").trim() || fallbackTitle;
    const artist = String(attrs.ArtistName ?? "").trim();
    const album = String(attrs.AlbumName ?? "").trim();
    const yearNum = parseInt(String(attrs.SongYear ?? 0), 10);
    const year = Number.isNaN(yearNum) ? 0 : yearNum;
    const lenNum = parseFloat(String(attrs.SongLength ?? fallbackDuration ?? 0));
    const duration = Number.isFinite(lenNum) ? r3(lenNum) : 0;

    return {
      title,
      artist,
      album,
      year,
      duration,
      path: path,
      cover: hasCover,
      note_offset_ms: 0.0,
    };
  }

  private extractTonesFromManifest(attrs: ManifestAttributes, sng: SngData): Tones | null {
    const idName = new Map<number, string>();
    (["ToneA", "ToneB", "ToneC", "ToneD"] as const).forEach((key, i) => {
      const val = attrs[key];
      if (typeof val === "string" && val.trim()) {
        idName.set(i, val.trim());
      }
    });

    let base = typeof attrs.ToneBase === "string" ? attrs.ToneBase.trim() : "";
    const changes: { t: number; name: string }[] = [];

    for (const toneChange of sng.Tones) {
      if (!toneChange || typeof toneChange !== "object") continue;
      const timeVal = parseFloat(String(toneChange.Time ?? ""));
      if (!Number.isFinite(timeVal)) continue;

      let name = '';
      if (toneChange.ToneId !== undefined) {
        const idNum = parseInt(String(toneChange.ToneId), 10);
        if (!Number.isNaN(idNum)) {
          name = idName.get(idNum) ?? `Tone ${idNum}`;
        }
      }
      if (name) {
        changes.push({ t: r3(timeVal), name });
      }
    }

    if (!base && idName.has(0)) {
      base = idName.get(0)!;
    }
    if (!base && !changes.length) {
      return null;
    }

    changes.sort((a, b) => a.t - b.t);

    const names: Record<string, ToneDescription> = {};
    const registerName = (key: string) => {
      if (key && !names[key]) {
        names[key] = { raw: key, real: "", descriptors: [] };
      }
    };

    registerName(base);
    for (const c of changes) {
      registerName(c.name);
    }

    return { base, changes, names };
  }

  // ── Вспомогательные методы для SNG ───────────────────────────────────────

  private filterArrangementSngFiles(files: IFileSource[]): IFileSource[] {
    return files
      .filter((f) => this.checkExtensions(f, /^sng$/i))
      .filter((f) => {
        const stem = this.stemOf(f.name);
        return !SKIP_SNG_STEMS.some((skip) => stem.includes(skip));
      })
      .sort((a, b) => a.fullPath.localeCompare(b.fullPath));
  }

  private nameFromStem(stem: string): string {
    const low = stem.toLowerCase();
    for (const [key, disp] of [
      ["lead", "Lead"],
      ["rhythm", "Rhythm"],
      ["bass", "Bass"],
      ["combo", "Combo"],
    ] as const) {
      if (low.includes(key)) return disp;
    }
    return stem;
  }

  private arrangementDedupeKey(name: string, tuning: number[]): string {
    return `${name.trim().toLowerCase()}|${tuning.join(",")}`;
  }

  private async extractLyricsFromVocalSng(
    files: IFileSource[]
  ): Promise<Lyrics | null> {
    const vocalSng = files.find((f) => {
      if (!this.checkExtensions(f, /^sng$/i)) return false;
      const stem = this.stemOf(f.name);
      return stem.includes("vocals") || stem.includes("jvocals");
    });

    if (!vocalSng) return null;

    try {
      const sng = new Sng(vocalSng);
      const rec = await sng.read();
      if (!rec.Vocals.length) return null;

      const tokens = rec.Vocals.map((v) => ({
        t: r3(Math.max(0, r3(v.Time) - GAME_LYRIC_LEAD)),
        d: r3(v.Length),
        w: v.Lyric ?? "",
      }));

      const lines = this.lyricsFromTokens(tokens);
      return { lines, source: "sng" };
    } catch {
      return null;
    }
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

  // ── Объединение метаданных и нормализация аранжировок ─────────────────────

  private mergeXmlMetadata(
    items: Array<{ file: IFileSource; meta: SongMeta }>,
    archiveFallbackTitle: string,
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
      title = firstNonEmpty || archiveFallbackTitle;
    }

    return {
      title,
      artist,
      album,
      year,
      duration,
      path: archiveFallbackTitle,
      cover: hasCover,
      note_offset_ms: noteOffsetMs,
    };
  }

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
