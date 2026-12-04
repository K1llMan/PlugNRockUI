import type { BatchMetadataResult, ExtractedMetadataItem, IFileProcessor, IFileSource } from './interfaces';

export class UnsupportedEntryError extends Error {
  constructor(entryName: string) {
    super(`Supported file handler not found: "${entryName}"`);
    this.name = 'UnsupportedEntryError';
  }
}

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
    const matched: Array<{ source: IFileSource; processor: IFileProcessor<TOutput, TMetadata> }> = [];
    const skipped: Array<{ source: IFileSource; reason: string }> = [];

    const traverse = async (currentSources: IFileSource[]) => {
      for (const source of currentSources) {
        const processor = await this.resolveProcessor(source);

        if (processor) {
          matched.push({ source, processor });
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
    return { matched, skipped };
  }

  async extractMetadataBatch(
    sources: IFileSource[]
  ): Promise<BatchMetadataResult<TMetadata>> {
    const { matched, skipped } = await this.collectProcessableSources(sources);
    const items: ExtractedMetadataItem<TMetadata>[] = [];

    await Promise.all(
      matched.map(async ({ source, processor }) => {
        try {
          const metadata = await processor.extractMetadata(source);
          items.push({
            fullPath: source.fullPath,
            name: source.name,
            isDirectory: source.isDirectory,
            source,
            metadata,
          });
        } catch (err) {
          skipped.push({
            source,
            reason: err instanceof Error ? err.message : 'Metadata extraction error',
          });
        }
      })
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

  async processBatch(sources: IFileSource[]): Promise<TOutput[]> {
    const { matched } = await this.collectProcessableSources(sources);
    return Promise.all(matched.map(({ source, processor }) => processor.process(source)));
  }
}
