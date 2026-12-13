import { convertWwiseRiffToOgg, getPackedCodebooks, type CodebooksVariant } from "ww2ogg-ts";

import { DdsDecoder } from "../formats/dds";

import type { IFileProcessor, IFileSource } from "../interfaces";
import type { Arrangement, LoadedSong, SearchMeta, SongMeta } from "../../../types";
import { GuitarTuning, TuningUtils } from "../../tuningUtils";
import type { InstrumentType } from "../../const";
import { resizeBlob, toDataUrl, type ImageSize } from "../utils";

const AUDIO_RX = /(ogg|mp3|wav|flac|m4a|aac|opus|webm|wem)$/i;
const IMAGE_RX = /(jpe?g|png|webp|gif|bmp|dds)$/i;

// Параметры обложки для метаданных поиска: WebP 128x128
// (в webp занимает мало места; используется для увеличения обложки при наведении)
const SEARCH_COVER_SIZE = 128;
const SEARCH_COVER_MIME = 'image/webp';

const COVER_RX = /^(cover|album|art|folder|front)/i;
const AUDIO_NAME_RX = /^(audio|song|guitar|original|mix|full|track|[\d]+)/i;

// Максимальная длительность выделенного превью (сек): файл длиннее считается
// основным аудио, а не превью (замерено: превью 17.7–30.0 с, песни 222+ с).
export const PREVIEW_MAX_DURATION_SEC = 35;

export function convertWem(bytes: Uint8Array) {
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

  /**
   * Формирует обложку в виде Data URL.
   * Если передан size — изображение масштабируется до указанного размера
   * и кодируется в WebP, иначе возвращается изображение в оригинальном размере.
   */
  protected async getCover(file: IFileSource, size?: ImageSize) {
    if (this.checkExtensions(file, new RegExp('dds')))
      return await DdsDecoder.toDataUrl(file, size ? SEARCH_COVER_MIME : 'image/png', 0.88, size);

    const blob = new Blob([await file.readBytes() as Uint8Array<ArrayBuffer>]);
    if (!size)
      return toDataUrl(blob);

    return toDataUrl(await resizeBlob(blob, size, SEARCH_COVER_MIME), SEARCH_COVER_MIME);
  }

  protected async processAudio(audio: IFileSource) {
    const bytes = await audio.readBytes();
    return /\.wem/.test(audio.name)
      ? new Blob([convertWem(bytes)], { type: 'audio/ogg' })
      : new Blob([bytes as Uint8Array<ArrayBuffer>], { type: getBlobType(audio) });
  }

  // ── Превью для воспроизведения при наведении ─────────────────────────────

  /**
   * Собирает файлы источника для поиска аудио-превью.
   * Форматы, содержимое которых лежит внутри архива/пакета (psarc, feedpak),
   * переопределяют этот хук; по умолчанию источник сам является папкой.
   */
  protected async collectPreviewFiles(entry: IFileSource): Promise<IFileSource[]> {
    return entry.isDirectory ? entry.readDirectory() : [];
  }

  /**
   * Ищет выделенный файл превью среди аудиофайлов.
   * Общая эвристика: файл со словом "preview" в имени (но не .bnk —
   * это банк звуков Wwise, а не аудио).
   */
  protected async findDedicatedPreview(files: IFileSource[]): Promise<IFileSource | null> {
    return files.find((f) => /preview/i.test(f.name) && !/\.bnk$/i.test(f.name)) ?? null;
  }

  /**
   * Загружает аудио-превью для воспроизведения при наведении:
   * 1) выделенный файл превью (findDedicatedPreview);
   * 2) иначе — начало исходного аудио (плеер жёстко останавливает его
   *    через PREVIEW_MAX_PLAY_SEC).
   * Возвращает null, если аудио в источнике нет вообще.
   */
  async loadPreview(entry: IFileSource): Promise<Blob | null> {
    const files = await this.collectPreviewFiles(entry);
    const audioFiles = files.filter(
      (f) => this.isFile(f, AUDIO_RX) && !/[/\\]stems[/\\]/i.test(f.fullPath)
    );
    if (!audioFiles.length) {
      return null;
    }

    const preview = await this.findDedicatedPreview(audioFiles);
    if (preview) {
      return this.processAudio(preview);
    }

    const main = await this.pickBest(audioFiles, AUDIO_RX, AUDIO_NAME_RX) ?? audioFiles[0];
    return this.processAudio(main);
  }

  /**
   * Извлекает длительность WEM-файла из RIFF-заголовка: обход чанков от
   * смещения 12; byteRate — в чанке fmt (смещение 28 от начала файла при
   * fmt сразу после RIFF), dataSize — из чанка data.
   * Возвращает 0, если заголовок не распознан.
   */
  protected wemDuration(bytes: Uint8Array): number {
    if (bytes.length < 28) return 0;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const tag = (off: number) =>
      String.fromCharCode(bytes[off], bytes[off + 1], bytes[off + 2], bytes[off + 3]);

    let byteRate = 0;
    let dataSize = 0;
    let off = 12;
    while (off + 8 <= bytes.length) {
      const size = view.getUint32(off + 4, true);
      const name = tag(off);
      // nAvgBytesPerSec в WAVEFORMATEX — по смещению +8 от данных fmt-чанка
      if (name === 'fmt ' && off + 20 <= bytes.length) {
        byteRate = view.getUint32(off + 16, true);
      } else if (name === 'data') {
        dataSize = size;
      }
      off += 8 + size + (size & 1);
    }
    return byteRate > 0 && dataSize > 0 ? dataSize / byteRate : 0;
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
      meta.year.toString()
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

  protected getSearchArrangements(arrs: Arrangement[], hasVocals: boolean): { arrangements: string, tuning: string } {
    // Партии определяем по названию (и id) аранжировки: Lead (включая Combo), Rhythm, Bass
    const findPart = (rx: RegExp) => arrs.find((a) => rx.test(a.name) || rx.test(a.id));

    const lead = findPart(/lead|combo/i);
    const rhythm = findPart(/rhythm/i);
    const bass = findPart(/bass/i);

    // Сборка аранжировок в строку из нулей и единиц в порядке Lead, Rhythm, Bass, Vocals
    const arrangements = [lead, rhythm, bass, hasVocals]
      .map((part) => (part ? '1' : '0'))
      .join('');

    // Название строя берём из первой аранжировки в указанном порядке (Lead → Rhythm → Bass)
    const first = lead ?? rhythm ?? bass;

    let tuning = '';
    if (first) {
      // Четыре струны соответствуют басу, иначе — гитаре (та же логика, что в GuitarTuning)
      const type: InstrumentType = first.tuning.length === 4 ? 'bass' : 'guitar';
      const match = TuningUtils.tunings(type)
        .find((t) => t.tuning.join(',') === first.tuning.join(','));
      // Если строй не встречается в готовом списке, называем его по логике GuitarTuning
      tuning = match?.name ?? new GuitarTuning(first.tuning).name;
    }

    return { arrangements, tuning };
  }

  // Упрощённая аранжировка для кэша поиска: нужны только имя, id и строй
  protected makeSearchArrangement(name: string, tuning: number[] | undefined): Arrangement {
    const id = name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "arr";
    return {
      id,
      name,
      tuning: tuning && tuning.length ? [...tuning] : [0, 0, 0, 0, 0, 0],
      capo: 0,
      notes: [],
      chords: [],
      templates: [],
      anchors: [],
      handshapes: [],
      phrases: [],
      tones: null,
    };
  }

  // Объединяет результаты кэша поиска по частям: маска партий (OR) и строй
  // от партии с высшим приоритетом (Lead → Rhythm → Bass)
  protected combineSearchParts(parts: Array<{ arrangements: string; tuning: string }>): { arrangements: string; tuning: string } {
    const mask = ['0', '0', '0', '0'];
    let tuning = '';
    let prio = 99;
    for (const p of parts) {
      for (let i = 0; i < 4; i++) {
        if (p.arrangements[i] === '1') mask[i] = '1';
      }
      const partPrio = p.arrangements[0] === '1' ? 0
        : p.arrangements[1] === '1' ? 1
        : p.arrangements[2] === '1' ? 2
        : 3;
      if (p.tuning && partPrio < prio) {
        prio = partPrio;
        tuning = p.tuning;
      }
    }
    return { arrangements: mask.join(''), tuning };
  }

  protected async fillCommonSearchMeta(fileSource: IFileSource, meta: SongMeta, cover: IFileSource | null)
    : Promise<Omit<SearchMeta, "tuning" | "arrangements">> {
    return {
      ...meta,
      id: await this.getSearchId(meta),
      type: this.type,
      // Для поиска достаточно уменьшенной обложки (размер ячейки в таблице)
      coverImage: meta.cover
        ? await this.getCover(cover!, { width: SEARCH_COVER_SIZE, height: SEARCH_COVER_SIZE })
        : undefined,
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