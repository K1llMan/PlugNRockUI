/**
 * Унифицированное представление файла или директории,
 * скрывающее различия между Web Drag&Drop (FileSystemEntry) и Tauri FS (путь к файлу).
 */
export interface IFileSource {
  /** Имя файла или папки (например, "report.csv") */
  readonly name: string;
  /** Полный виртуальный (Web) или реальный системный (Tauri) путь */
  readonly fullPath: string;
  readonly isFile: boolean;
  readonly isDirectory: boolean;

  /** Читает содержимое как бинарный буфер (для парсинга, чтения магических байтов и т.д.) */
  readBytes(): Promise<Uint8Array>;
  /** Читает содержимое как строку UTF-8 */
  readText(): Promise<string>;
  /** Возвращает базовые метаданные (размер и дату модификации) */
  stat(): Promise<{ size: number; lastModified?: number }>;
  /** Возвращает дочерние элементы, если isDirectory === true */
  readDirectory(): Promise<IFileSource[]>;
}

export interface IFileProcessor<
  TOutput,
  TMetadata = Record<string, unknown>
> {
  supports(source: IFileSource): boolean | Promise<boolean>;
  extractMetadata(source: IFileSource): Promise<TMetadata>;
  process(source: IFileSource): Promise<TOutput>;
  /**
   * Загружает короткое аудио-превью для воспроизведения при наведении.
   * Возвращает null, если в источнике нет аудио или превью загрузить не удалось.
   */
  loadPreview?(source: IFileSource): Promise<Blob | null>;
}

export interface ExtractedMetadataItem<TMetadata> {
  fullPath: string;
  name: string;
  isDirectory: boolean;
  source: IFileSource;
  metadata: TMetadata;
}

export interface BatchMetadataResult<TMetadata> {
  items: ExtractedMetadataItem<TMetadata>[];
  skipped: Array<{ source: IFileSource; reason: string }>;
}
