import { unzip } from 'fflate';

import { BaseFeedpakFormat, normPackagePath, type PackageScanResult } from "./BaseFeedpakFormat";
import type { IFileSource } from '../interfaces';

const utf8 = new TextDecoder("utf-8", { fatal: false });

function unzipAsync(bytes: Uint8Array): Promise<Record<string, Uint8Array>> {
    return new Promise((resolve, reject) => {
        unzip(bytes, (err, data) => {
            if (err) reject(err);
            else resolve(data);
        });
    });
}

function createMemoryFileSource(fullPath: string, bytes: Uint8Array): IFileSource {
    const normalized = normPackagePath(fullPath);
    const name = normalized.split("/").pop() || normalized;

    return {
        name,
        fullPath: normalized,
        isFile: true,
        isDirectory: false,
        async readBytes(): Promise<Uint8Array> {
            return bytes;
        },
        async readText(): Promise<string> {
            return utf8.decode(bytes);
        },
        async stat(): Promise<{ size: number; lastModified?: number }> {
            return { size: bytes.byteLength };
        },
        async readDirectory(): Promise<IFileSource[]> {
            return [];
        },
    };
}

export class FeedpakArrangement extends BaseFeedpakFormat {
    constructor() {
        super('feedpak');
    }

    supports(entry: IFileSource): boolean | Promise<boolean> {
        return this.isFile(entry, /^(feedpak|sloppak)$/i);
    }

    protected async collectPackageSources(entry: IFileSource): Promise<PackageScanResult> {
        const rawBytes = await entry.readBytes();
        const unzipped = await unzipAsync(rawBytes);

        const allFiles: IFileSource[] = [];
        const relEntries: Array<{ rel: string; file: IFileSource }> = [];

        for (const [rawName, data] of Object.entries(unzipped)) {
            if (rawName.endsWith("/")) continue;
            const path = normPackagePath(rawName);
            if (!path) continue;

            const file = createMemoryFileSource(path, data);
            allFiles.push(file);
            relEntries.push({ rel: path, file });
        }

        return this.indexEntries(relEntries, allFiles);
    }
}
