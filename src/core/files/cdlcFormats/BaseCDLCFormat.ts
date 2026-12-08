import { convertWwiseRiffToOgg, getPackedCodebooks, type CodebooksVariant } from "ww2ogg-ts";

import { DdsDecoder } from "../formats/dds";

import type { IFileProcessor, IFileSource } from "../interfaces";
import type { Arrangement, LoadedSong, Lyrics, SearchMeta, SongMeta } from "../../../types";

const AUDIO_RX = /(ogg|mp3|wav|flac|m4a|aac|opus|webm|wem)$/i;
const IMAGE_RX = /(jpe?g|png|webp|gif|bmp|dds)$/i;

const COVER_RX = /^(cover|album|art|folder|front)/i;
const AUDIO_NAME_RX = /^(audio|song|guitar|original|mix|full|track|[\d]+)/i;

function convertWem(bytes: Uint8Array) {
  for (const v of ['aoTuV_603', 'standard']) {
    try {
      return convertWwiseRiffToOgg(bytes, {
        codebooks: getPackedCodebooks(v as CodebooksVariant),
        sourceName: 'audio.wem'
      }).ogg;
    }
    catch (e) { if (v === 'standard') throw e; }
  }
  throw new Error('the audio could not be converted');
}

function getBlobType(audio: IFileSource) {
  return /\.mp3$/i.test(audio.name)
    ? "audio/mpeg"
    : /\.wav$/i.test(audio.name)
      ? "audio/wav"
      : /\.flac$/i.test(audio.name)
        ? "audio/flac"
        : "audio/ogg";
}

export abstract class BaseCDLCFormat implements IFileProcessor<LoadedSong, SearchMeta> {
  private processorType: string = '';

  constructor(type: string) {
    this.processorType = type;
  }

  async sortAsync<T, K>(
    array: T[],
    asyncKeyFn: (item: T) => Promise<K>,
    compareFn: (a: K, b: K) => number
  ): Promise<T[]> {
    // 1. Параллельно вычисляем ключи сортировки для каждого элемента
    const mapped = await Promise.all(
      array.map(async (item) => ({
        item,
        key: await asyncKeyFn(item),
      }))
    );

    // 2. Выполняем стандартную синхронную сортировку по полученным ключам
    mapped.sort((a, b) => compareFn(a.key, b.key));

    // 3. Возвращаем исходные элементы в новом порядке
    return mapped.map((entry) => entry.item);
  }

  protected async pickBest(list: IFileSource[], rx: RegExp, good: RegExp) {
    const c = list.filter((f) => rx.test(f.name) && !/preview/i.test(f.name) && good.test(f.name));

    const score = async (f: IFileSource) => {
      const b = f.name.replace(/\.[^.]+$/, '').toLowerCase();
      return - (b.startsWith('_') ? 2 : 0)
        + (await f.stat()).size / 1e12;
    };

    return await this.sortAsync(c, score, (a, b) => b - a)
      .then(s => s[0] || null);
  }

  protected stemOf(fileName: string): string {
    const base = fileName.slice(Math.max(fileName.lastIndexOf("/"), fileName.lastIndexOf("\\")) + 1);
    const dot = base.lastIndexOf(".");
    return (dot < 0 ? base : base.slice(0, dot)).toLowerCase();
  };

  protected checkExtensions(entry: IFileSource, regex: RegExp) {
    const extension = entry.name?.split('.').at(-1)?.toLowerCase() || '';

    return regex.test(extension);
  }

  protected async getCover(file: IFileSource) {
    if (this.checkExtensions(file, new RegExp('dds')))
      return await DdsDecoder.toDataUrl(file);

    return URL.createObjectURL(new Blob([await file.readBytes() as Uint8Array<ArrayBuffer>]))
  }

  protected async processAudio(audio: IFileSource) {
    const bytes = await audio.readBytes();
    return /\.wem/.test(audio.name)
      ? new Blob([convertWem(bytes)], { type: 'audio/ogg' })
      : new Blob([bytes as Uint8Array<ArrayBuffer>], { type: getBlobType(audio) });
  }

  // ── Поиск обложки и аудиофайлов ───────────────────────────────────────────

  protected findCoverFile(files: IFileSource[]): Promise<IFileSource | null> {
    return this.pickBest(files, IMAGE_RX, COVER_RX);
  }

  protected async loadAudioAssets(
    files: IFileSource[]
  ): Promise<{ audio: Blob | null; stems: Map<string, Blob> | null }> {
    const audioFiles = files.filter((f) => this.isFile(f, AUDIO_RX));
    if (!audioFiles.length) {
      return { audio: null, stems: null };
    }

    const stemFiles = audioFiles.filter((f) => /[/\\]stems[/\\]/i.test(f.fullPath));
    if (stemFiles.length > 0) {
      const stems = new Map<string, Blob>();
      for (const sf of stemFiles) {
        stems.set(this.stemOf(sf.name), await this.processAudio(sf));
      }
      const fullStem = stems.get("full") ?? null;
      return { audio: fullStem, stems };
    }

    const mainFile = await this.pickBest(
      audioFiles.filter((f) => !/preview/i.test(this.stemOf(f.name))),
      AUDIO_RX, AUDIO_NAME_RX) ?? audioFiles[0];
    return {
      audio: await this.processAudio(mainFile),
      stems: null,
    };
  }

  protected isFile(entry: IFileSource, extension: RegExp) {
    return entry.isFile
      && this.checkExtensions(entry, extension);
  }

  private async getSearchId(meta: SongMeta) {
    // 1. Собираем значимые поля и нормализуем их
    const rawParts = [
      meta.artist,
      meta.title,
      meta.album,
      meta.path,
      this.type,
    ].map(part => (part || '').trim().toLowerCase());

    // 2. Объединяем через разделитель, который редко встречается в названиях
    const dataString = rawParts.join('|');

    // 3. Вычисляем SHA-256 хеш
    const encoder = new TextEncoder();
    const data = encoder.encode(dataString);
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);

    // 4. Переводим в hex-строку (64 символа) или обрезаем до 16-32 символов
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    const hashHex = hashArray.map(b => b.toString(16).padStart(2, '0')).join('');

    return hashHex.slice(0, 24);
  }

  protected getSearchArrangements(arrs: Arrangement[], lyrics: Lyrics | null): { arrangements: string, tuning: string } {
    // Сборка аранжировок в строку из нулей и единиц в порядке Lead, Rhythm, Bass, Vocals
    return {
      arrangements: [

        Number(lyrics)
      ].join(),
      // Заглушка, должен браться из первой доступной аранжировки
      tuning: 'E Standard'
    }
  }

  protected async fillCommonSearchMeta(fileSource: IFileSource, meta: SongMeta, cover: IFileSource | null)
    : Promise<Omit<SearchMeta, "tuning" | "arrangements">> {
    return {
      ...meta,
      id: await this.getSearchId(meta),
      type: this.type,
      coverImage: meta.cover ? await this.getCover(cover!) : undefined,
      updated: new Date((await fileSource.stat()).lastModified || 0).toISOString()
    }
  }

  get type() {
    return this.processorType
  }

  supports(entry: IFileSource): boolean | Promise<boolean> {
    throw new Error("Method not implemented.");
  }
  extractMetadata(entry: IFileSource): Promise<SearchMeta> {
    throw new Error("Method not implemented.");
  }
  process(entry: IFileSource): Promise<LoadedSong> {
    throw new Error("Method not implemented.");
  }
}