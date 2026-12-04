import { readFile, readTextFile, readDir, stat } from '@tauri-apps/plugin-fs';
import { basename, join } from '@tauri-apps/api/path';

import type { IFileSource } from './interfaces';

// Type Guards для удобной работы внутри конкретных реализаций IEntryProcessor
function isFileEntry(entry: FileSystemEntry): entry is FileSystemFileEntry {
  return entry.isFile;
}

function isDirectoryEntry(entry: FileSystemEntry): entry is FileSystemDirectoryEntry {
  return entry.isDirectory;
}

/**
 * Полностью вычитывает все дочерние элементы директории.
 */
async function readAllDirectoryEntries(
  dirEntry: FileSystemDirectoryEntry
): Promise<FileSystemEntry[]> {
  const reader = dirEntry.createReader();
  const allEntries: FileSystemEntry[] = [];

  const readBatch = (): Promise<FileSystemEntry[]> =>
    new Promise((resolve, reject) => reader.readEntries(resolve, reject));

  let batch: FileSystemEntry[];
  do {
    batch = await readBatch();
    allEntries.push(...batch);
  } while (batch.length > 0);

  return allEntries;
}

/**
 * Адаптер для браузерного Drag & Drop (FileSystemEntry)
 */
export class WebEntrySource implements IFileSource {
  private readonly entry: FileSystemEntry;

  constructor(entry: FileSystemEntry) {
    this.entry = entry;
  }

  get name(): string {
    return this.entry.name;
  }

  get fullPath(): string {
    return this.entry.fullPath;
  }

  get isFile(): boolean {
    return isFileEntry(this.entry);
  }

  get isDirectory(): boolean {
    return isDirectoryEntry(this.entry);
  }

  private getFile(): Promise<File> {
    if (!isFileEntry(this.entry)) {
      return Promise.reject(new Error(`"${this.name}" не является файлом`));
    }
    return new Promise((resolve, reject) => (this.entry as FileSystemFileEntry).file(resolve, reject));
  }

  async readBytes(): Promise<Uint8Array> {
    const file = await this.getFile();
    const buffer = await file.arrayBuffer();
    return new Uint8Array(buffer);
  }

  async readText(): Promise<string> {
    const file = await this.getFile();
    return file.text();
  }

  async stat(): Promise<{ size: number; lastModified?: number }> {
    if (isFileEntry(this.entry)) {
      const file = await this.getFile();
      return { size: file.size, lastModified: file.lastModified };
    }
    return { size: 0 };
  }

  async readDirectory(): Promise<IFileSource[]> {
    if (!isDirectoryEntry(this.entry)) return [];
    const entries = await readAllDirectoryEntries(this.entry);
    return entries.map((e) => new WebEntrySource(e));
  }
}

/**
 * Адаптер для путей из диалогов Tauri 2 (@tauri-apps/plugin-dialog)
 */
export class TauriPathSource implements IFileSource {
  public readonly fullPath: string;
  public readonly name: string;
  public readonly isFile: boolean;
  public readonly isDirectory: boolean;

  private constructor(
    fullPath: string,
    name: string,
    isFile: boolean,
    isDirectory: boolean
  ) { 
    this.fullPath = fullPath;
    this.name = name;
    this.isFile = isFile;
    this.isDirectory = isDirectory;
  }

  /**
   * Фабричный метод для инициализации по пути из Tauri dialog.open()
   */
  static async fromPath(path: string): Promise<TauriPathSource> {
    const info = await stat(path);
    const name = await basename(path);
    return new TauriPathSource(path, name, info.isFile, info.isDirectory);
  }

  async readBytes(): Promise<Uint8Array> {
    if (!this.isFile) throw new Error(`"${this.name}" не является файлом`);
    return readFile(this.fullPath);
  }

  async readText(): Promise<string> {
    if (!this.isFile) throw new Error(`"${this.name}" не является файлом`);
    return readTextFile(this.fullPath);
  }

  async stat(): Promise<{ size: number; lastModified?: number }> {
    const info = await stat(this.fullPath);
    return {
      size: info.size,
      lastModified: info.mtime ? new Date(info.mtime).getTime() : undefined,
    };
  }

  async readDirectory(): Promise<IFileSource[]> {
    if (!this.isDirectory) return [];
    const entries = await readDir(this.fullPath);
    const sources: IFileSource[] = [];

    for (const entry of entries) {
      // В Tauri 2 readDir возвращает объекты с именем и флагами isFile/isDirectory
      if (!entry.name) continue;
      const childPath = await join(this.fullPath, entry.name);
      sources.push(
        new TauriPathSource(childPath, entry.name, entry.isFile, entry.isDirectory)
      );
    }

    return sources;
  }
}

export const FileAdapters = {
  fromWebEntry: (entry: FileSystemEntry): IFileSource => new WebEntrySource(entry),
  fromTauriPath: async (path: string): Promise<IFileSource> => await TauriPathSource.fromPath(path),
}
