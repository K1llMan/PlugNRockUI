import type { BatchMetadataResult, ExtractedMetadataItem, IFileProcessor, IFileSource } from './interfaces';

/** Хуки хода выполнения extractMetadataBatch (прогресс и промежуточные результаты). */
export interface ExtractBatchHooks<TMetadata> {
  /** Вызывается после обработки каждого элемента: готово / всего к обработке. */
  onProgress?: (done: number, total: number) => void;
  /** Вызывается сразу после извлечения метаданных каждой песни. */
  onItem?: (item: ExtractedMetadataItem<TMetadata>) => void;
}

export class UnsupportedEntryError extends Error {
  constructor(entryName: string) {
    super(`Supported file handler not found: "${entryName}"`);
    this.name = 'UnsupportedEntryError';
  }
}

/** Максимальное число файлов, обрабатываемых параллельно в extractMetadataBatch (размер пула воркеров). */
const METADATA_BATCH_SIZE = 20;

export class EntryProcessorManager<
  TOutput,
  TMetadata = Record<string, unknown>
> {
  private processors: IFileProcessor<TOutput, TMetadata>[] = [];

  constructor(initialProcessors: IFileProcessor<TOutput, TMetadata>[] = []) {
    this.processors = [...initialProcessors];
  }

  register(processor: IFileProcessor<TOutput, TMetadata>): this {
    this.processors.push(processor);
    return this;
  }

  async resolveProcessor(
    source: IFileSource
  ): Promise<IFileProcessor<TOutput, TMetadata> | null> {
    for (const processor of this.processors) {
      if (await processor.supports(source)) {
        return processor;
      }
    }
    return null;
  }

  private async collectProcessableSources(
    sources: IFileSource[]
  ): Promise<{
    matched: Array<{ source: IFileSource; processor: IFileProcessor<TOutput, TMetadata> }>;
    skipped: Array<{ source: IFileSource; reason: string }>;
  }> {
    const matched: Array<{
      source: IFileSource;
      processor: IFileProcessor<TOutput, TMetadata>;
      priority: number;
    }> = [];
    const skipped: Array<{ source: IFileSource; reason: string }> = [];

    const traverse = async (currentSources: IFileSource[]) => {
      for (const source of currentSources) {
        const processorIndex = await this.resolveProcessorIndex(source);

        if (processorIndex !== -1) {
          matched.push({
            source,
            processor: this.processors[processorIndex],
            priority: processorIndex,
          });
          continue;
        }

        if (source.isDirectory) {
          try {
            const children = await source.readDirectory();
            await traverse(children);
          } catch (err) {
            skipped.push({
              source,
              reason: err instanceof Error ? err.message : 'Directory reading error',
            });
          }
        } else {
          skipped.push({ source, reason: 'Unsupported file type' });
        }
      }
    };

    await traverse(sources);

    matched.sort((a, b) => a.priority - b.priority);

    return {
      matched: matched.map(({ source, processor }) => ({ source, processor })),
      skipped,
    };
  }

  private async resolveProcessorIndex(source: IFileSource): Promise<number> {
    for (let i = 0; i < this.processors.length; i++) {
      if (await this.processors[i].supports(source)) {
        return i;
      }
    }
    return -1;
  }

  async extractMetadataBatch(
    sources: IFileSource[],
    hooks: ExtractBatchHooks<TMetadata> = {}
  ): Promise<BatchMetadataResult<TMetadata>> {
    const { matched, skipped } = await this.collectProcessableSources(sources);
    const items: ExtractedMetadataItem<TMetadata>[] = [];
    const total = matched.length;
    let done = 0;

    // Сразу после сбора списка файлов сообщаем начальный статус (0 / total),
    // чтобы UI показал, что обработка началась, не дожидаясь первого результата.
    if (total > 0) hooks.onProgress?.(0, total);

    const extractOne = async ({
      source,
      processor,
    }: {
      source: IFileSource;
      processor: IFileProcessor<TOutput, TMetadata>;
    }) => {
      try {
        const metadata = await processor.extractMetadata(source);
        const item: ExtractedMetadataItem<TMetadata> = {
          fullPath: source.fullPath,
          name: source.name,
          isDirectory: source.isDirectory,
          source,
          metadata,
        };
        items.push(item);
        hooks.onItem?.(item);
      } catch (err) {
        skipped.push({
          source,
          reason: err instanceof Error ? err.message : 'Metadata extraction error',
        });
      } finally {
        done += 1;
        hooks.onProgress?.(done, total);
      }
    };

    // Обрабатываем файлы пулом не более METADATA_BATCH_SIZE одновременно работающих воркеров:
    // как только один файл завершён, воркер сразу берёт следующий из очереди, не дожидаясь
    // окончания остальных. В памяти одновременно находится не более METADATA_BATCH_SIZE файлов.
    let nextIndex = 0;
    const worker = async () => {
      while (nextIndex < total) {
        await extractOne(matched[nextIndex++]);
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(METADATA_BATCH_SIZE, total) }, () => worker())
    );

    return { items, skipped };
  }

  async process(source: IFileSource): Promise<TOutput> {
    const processor = await this.resolveProcessor(source);
    if (!processor) {
      throw new UnsupportedEntryError(source.name);
    }
    return processor.process(source);
  }

  /**
   * Загружает аудио-превью источника для воспроизведения при наведении.
   * Возвращает null, если источник не поддерживается или у процессора
   * нет превью.
   */
  async loadPreview(source: IFileSource): Promise<Blob | null> {
    const processor = await this.resolveProcessor(source);
    if (!processor?.loadPreview) {
      return null;
    }
    return processor.loadPreview(source);
  }

  async processBatch(sources: IFileSource[]): Promise<TOutput[]> {
    const { matched } = await this.collectProcessableSources(sources);
    return Promise.all(matched.map(({ source, processor }) => processor.process(source)));
  }
}
