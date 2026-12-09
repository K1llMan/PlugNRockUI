import { BaseFeedpakFormat, normPackagePath, type PackageScanResult } from "./BaseFeedpakFormat";
import type { IFileSource } from '../interfaces';

export class JsonFolderArrangement extends BaseFeedpakFormat {
    constructor() {
        super('json_folder');
    }

    async supports(entry: IFileSource): Promise<boolean> {
        if (!entry.isDirectory) return false;

        const files = await this.collectFiles(entry);
        // Обязательно должна быть директория с аранжировками
        if (!files.find(f => f.isDirectory && f.name.includes('arrangements')))
            return false;

        for (const file of files) {
            if (!this.isFile(file, /^json$/i)) continue;
            try {
                if (await this.jsonProcessor.supports(file)) {
                    const loaded = await this.jsonProcessor.process(file);
                    if (loaded.payload.arrangements.length > 0) {
                        return true;
                    }
                }
            } catch {
                // Игнорируем невалидные JSON-файлы при проверке директории
            }
        }

        return false;
    }

    protected async collectPackageSources(entry: IFileSource): Promise<PackageScanResult> {
        if (!entry.isDirectory) {
            throw new Error(`Expected directory for JsonFolderArrangement, got file: ${entry.name}`);
        }

        const allFiles = await this.collectFiles(entry);
        const rootPrefix = normPackagePath(entry.fullPath);

        const relEntries = allFiles.map((file) => {
            const full = normPackagePath(file.fullPath);
            const rel = full.startsWith(rootPrefix + "/")
                ? full.slice(rootPrefix.length + 1)
                : file.name;
            return { rel: normPackagePath(rel), file };
        });

        return this.indexEntries(relEntries, allFiles);
    }

    private async collectFiles(dir: IFileSource): Promise<IFileSource[]> {
        const result: IFileSource[] = [];
        const entries = await dir.readDirectory();
        for (const item of entries) {
            if (item.isFile) {
                result.push(item);
            } else if (item.isDirectory) {
                if (/(arrangements|stems)/.test(item.name)) {
                    result.push(item);

                    const nested = await this.collectFiles(item);
                    result.push(...nested);
                }
            }
        }
        return result;
    }
}
