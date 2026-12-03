import { getCurrentWebview } from '@tauri-apps/api/webview';
import { stat, readDir, readFile } from '@tauri-apps/plugin-fs';

export interface TauriFile extends File {
  path: string;
}

const MIME_TYPES: Record<string, string> = {
  // Изображения
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
  // Документы и текст
  pdf: 'application/pdf',
  txt: 'text/plain',
  json: 'application/json',
  csv: 'text/csv',
  xml: 'application/xml',
  html: 'text/html',
  css: 'text/css',
  js: 'text/javascript',
  ts: 'text/typescript',
  md: 'text/markdown',
  // Архивы
  zip: 'application/zip',
  rar: 'application/vnd.rar',
  '7z': 'application/x-7z-compressed',
  tar: 'application/x-tar',
  gz: 'application/gzip',
  // Аудио / Видео
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
};

function getMimeType(fileName: string, isDirectory: boolean): string {
  if (isDirectory) return '';
  const ext = fileName.split('.').pop()?.toLowerCase() || '';
  return MIME_TYPES[ext] || 'application/octet-stream';
}

/**
 * Создаёт объект File с заполненными path, size, type и ленивым чтением содержимого с диска
 */
function createTauriFile(
  fullPath: string,
  size: number,
  isDirectory: boolean,
  lastModified = Date.now()
): TauriFile {
  const fileName = fullPath.split(/[/\\]/).pop() || 'unknown';
  const mimeType = getMimeType(fileName, isDirectory);

  const file = new File([], fileName, {
    type: mimeType,
    lastModified,
  }) as TauriFile;

  // Ленивая загрузка байтов: файл читается с диска только при реальном вызове методов чтения
  const loadBytes = async (): Promise<Uint8Array> => {
    if (isDirectory) return new Uint8Array(0);
    return await readFile(fullPath);
  };

  Object.defineProperties(file, {
    path: {
      value: fullPath,
      writable: false,
      enumerable: true,
    },
    size: {
      value: isDirectory ? 0 : size,
      writable: false,
      enumerable: true,
    },
    arrayBuffer: {
      value: async (): Promise<ArrayBuffer> => {
        const bytes = await loadBytes();
        return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      },
    },
    text: {
      value: async (): Promise<string> => {
        const bytes = await loadBytes();
        return new TextDecoder().decode(bytes);
      },
    },
    bytes: {
      value: async (): Promise<Uint8Array> => {
        return await loadBytes();
      },
    },
    stream: {
      value: (): ReadableStream<Uint8Array> => {
        return new ReadableStream({
          async start(controller) {
            try {
              const bytes = await loadBytes();
              controller.enqueue(bytes);
              controller.close();
            } catch (err) {
              controller.error(err);
            }
          },
        });
      },
    },
    slice: {
      value: (start?: number, end?: number, contentType?: string): Blob => {
        const emptyBlob = new Blob([], { type: contentType || mimeType });
        emptyBlob.arrayBuffer = async () => {
          const bytes = await loadBytes();
          const sliced = bytes.slice(start, end);
          return sliced.buffer.slice(sliced.byteOffset, sliced.byteOffset + sliced.byteLength);
        };
        emptyBlob.text = async () => {
          const bytes = await loadBytes();
          return new TextDecoder().decode(bytes.slice(start, end));
        };
        return emptyBlob;
      },
    },
  });

  return file;
}

/**
 * Эмуляция FileSystemFileEntry и FileSystemDirectoryEntry
 */
function createFileSystemEntry(
  fullPath: string,
  isDirectory: boolean,
  size = 0,
  lastModified = Date.now()
): FileSystemEntry {
  const name = fullPath.split(/[/\\]/).pop() || '';

  const baseEntry: Partial<FileSystemEntry> = {
    name,
    fullPath,
    isFile: !isDirectory,
    isDirectory,
    filesystem: null as unknown as FileSystem,
    getParent: (successCallback) => {
      const parentPath = fullPath.replace(/[/\\][^/\\]+$/, '') || '/';
      successCallback?.(createFileSystemEntry(parentPath, true));
    },
  };

  if (!isDirectory) {
    return {
      ...baseEntry,
      file: async (successCallback, errorCallback) => {
        try {
          let actualSize = size;
          let actualMtime = lastModified;

          if (actualSize === 0) {
            try {
              const info = await stat(fullPath);
              actualSize = info.size;
              actualMtime = info.mtime ? new Date(info.mtime).getTime() : Date.now();
            } catch {
              // Игнорируем ошибку stat, оставляем 0
            }
          }

          const file = createTauriFile(fullPath, actualSize, false, actualMtime);
          successCallback(file);
        } catch (err) {
          errorCallback?.(err as DOMException);
        }
      },
    } as FileSystemFileEntry;
  }

  return {
    ...baseEntry,
    createReader: (): FileSystemDirectoryReader => {
      let isRead = false;

      return {
        readEntries: async (successCallback, errorCallback) => {
          if (isRead) {
            successCallback([]);
            return;
          }
          isRead = true;

          try {
            const entries = await readDir(fullPath);
            const sep = fullPath.includes('\\') ? '\\' : '/';
            const cleanBase = fullPath.replace(/[/\\]+$/, '');

            const result: FileSystemEntry[] = entries.map((entry) => {
              const childPath = `${cleanBase}${sep}${entry.name}`;
              return createFileSystemEntry(childPath, entry.isDirectory);
            });

            successCallback(result);
          } catch (err) {
            errorCallback?.(err as DOMException);
          }
        },
      };
    },
  } as FileSystemDirectoryEntry;
}

/**
 * Создаёт проксированный DataTransfer с поддержкой items[i], [...items], dropEffect и webkitGetAsEntry()
 */
async function createDataTransfer(paths: string[]): Promise<DataTransfer> {
  const dt = new DataTransfer();

  const itemsMeta = await Promise.all(
    paths.map(async (fullPath) => {
      try {
        const info = await stat(fullPath);
        const mtime = info.mtime ? new Date(info.mtime).getTime() : Date.now();
        return { fullPath, isDirectory: info.isDirectory, size: info.size, mtime };
      } catch {
        return { fullPath, isDirectory: false, size: 0, mtime: Date.now() };
      }
    })
  );

  const entries: FileSystemEntry[] = [];

  itemsMeta.forEach(({ fullPath, isDirectory, size, mtime }) => {
    const file = createTauriFile(fullPath, size, isDirectory, mtime);
    dt.items.add(file);
    entries.push(createFileSystemEntry(fullPath, isDirectory, size, mtime));
  });

  const wrapItem = (item: DataTransferItem, index: number): DataTransferItem => {
    return new Proxy(item, {
      get(itemTarget, itemProp) {
        if (itemProp === 'webkitGetAsEntry') {
          return () => entries[index] || null;
        }
        const val = Reflect.get(itemTarget, itemProp, itemTarget);
        return typeof val === 'function' ? val.bind(itemTarget) : val;
      },
      set(itemTarget, itemProp, value) {
        return Reflect.set(itemTarget, itemProp, value, itemTarget);
      },
    });
  };

  const proxiedItems = new Proxy(dt.items, {
    get(target, prop) {
      if (prop === Symbol.iterator) {
        return function* () {
          for (let i = 0; i < target.length; i++) {
            yield wrapItem(target[i], i);
          }
        };
      }

      if (typeof prop === 'string' && /^\d+$/.test(prop)) {
        const index = Number(prop);
        const item = target[index];
        return item ? wrapItem(item, index) : undefined;
      }

      const val = Reflect.get(target, prop, target);
      return typeof val === 'function' ? val.bind(target) : val;
    },
    set(target, prop, value) {
      return Reflect.set(target, prop, value, target);
    },
  });

  return new Proxy(dt, {
    get(target, prop) {
      if (prop === 'items') {
        return proxiedItems;
      }
      const val = Reflect.get(target, prop, target);
      return typeof val === 'function' ? val.bind(target) : val;
    },
    set(target, prop, value) {
      return Reflect.set(target, prop, value, target);
    },
  });
}

/**
 * Инициализирует глобальный мост между нативным Drag-and-Drop Tauri v2 и DOM-событиями
 * Возвращает функцию отписки (UnlistenFn)
 */
export async function initTauriDragBridge() {
  let currentTarget: Element | null = null;
  let cachedDataTransfer: DataTransfer | null = null;
  let lastPathsKey = '';

  const dispatchDragEvent = (
    target: Element | null,
    type: 'dragenter' | 'dragover' | 'dragleave' | 'drop',
    x: number,
    y: number,
    dataTransfer: DataTransfer | null
  ) => {
    if (!target) return;

    const event = new DragEvent(type, {
      bubbles: true,
      cancelable: true,
      clientX: x,
      clientY: y,
      dataTransfer: new DataTransfer(),
    });

    if (dataTransfer) {
      Object.defineProperty(event, 'dataTransfer', {
        value: dataTransfer,
        configurable: true,
      });
    }

    target.dispatchEvent(event);
  };

  return await getCurrentWebview().onDragDropEvent(async (event) => {
    const payload = event.payload;

    if (payload.type === 'leave') {
      if (currentTarget) {
        dispatchDragEvent(currentTarget, 'dragleave', 0, 0, cachedDataTransfer);
        currentTarget = null;
      }
      cachedDataTransfer = null;
      lastPathsKey = '';
      return;
    }

    const scale = window.devicePixelRatio || 1;
    const x = payload.position.x / scale;
    const y = payload.position.y / scale;

    if ('paths' in payload) {
      const pathsKey = payload.paths.join('|');
      if (pathsKey !== lastPathsKey || !cachedDataTransfer) {
        lastPathsKey = pathsKey;
        cachedDataTransfer = await createDataTransfer(payload.paths);
      }
    }

    const nextTarget = document.elementFromPoint(x, y);

    if (nextTarget !== currentTarget) {
      if (currentTarget) {
        dispatchDragEvent(currentTarget, 'dragleave', x, y, cachedDataTransfer);
      }
      if (nextTarget) {
        dispatchDragEvent(nextTarget, 'dragenter', x, y, cachedDataTransfer);
      }
      currentTarget = nextTarget;
    }

    if (payload.type === 'over' || payload.type === 'enter') {
      dispatchDragEvent(currentTarget, 'dragover', x, y, cachedDataTransfer);
    }

    if (payload.type === 'drop') {
      dispatchDragEvent(currentTarget, 'drop', x, y, cachedDataTransfer);
      currentTarget = null;
      cachedDataTransfer = null;
      lastPathsKey = '';
    }
  });
}
