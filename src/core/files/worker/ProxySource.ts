import type { IFileSource } from '../interfaces';
import type { IoOp, IoResultMessage, NodeMeta } from './protocol';

/**
 * IO-мост из воркера в основной поток.
 *
 * Процессоры внутри воркера не имеют доступа к реальной файловой системе:
 * все запросы на чтение (readBytes/readText/stat/readDir) отправляются в
 * основной поток, где живут исходные IFileSource (TauriPathSource/WebEntrySource).
 */
export class MainIoBridge {
  private readonly jobId: number;
  private readonly post: (message: unknown) => void;
  private readonly pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  private seq = 0;

  constructor(jobId: number, post: (message: unknown) => void) {
    this.jobId = jobId;
    this.post = post;
  }

  request(op: IoOp, path: string): Promise<unknown> {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.post({ type: 'io', jobId: this.jobId, id, op, path });
    });
  }

  handleResult(msg: IoResultMessage): void {
    const job = this.pending.get(msg.id);
    if (!job) return;
    this.pending.delete(msg.id);

    if (!msg.ok) {
      job.reject(new Error(msg.error || `worker io failed: ${msg.op}`));
      return;
    }

    switch (msg.op) {
      case 'readBytes':
        job.resolve(msg.buffer ? new Uint8Array(msg.buffer) : new Uint8Array(0));
        break;
      case 'readText':
        job.resolve(msg.text ?? '');
        break;
      case 'stat':
        job.resolve(msg.stat ?? { size: 0 });
        break;
      case 'readDir':
        job.resolve(msg.children ?? []);
        break;
    }
  }
}

/**
 * "Прокси" для IFileSource внутри воркера: метаданные берутся из
 * сериализованного NodeMeta, а содержимое запрашивается в основном потоке по требованию.
 */
export class WorkerProxySource implements IFileSource {
  readonly name: string;
  readonly fullPath: string;
  readonly isFile: boolean;
  readonly isDirectory: boolean;
  private readonly io: MainIoBridge;

  constructor(meta: NodeMeta, io: MainIoBridge) {
    this.name = meta.name;
    this.fullPath = meta.fullPath;
    this.isFile = meta.isFile;
    this.isDirectory = meta.isDirectory;
    this.io = io;
  }

  async readBytes(): Promise<Uint8Array> {
    return (await this.io.request('readBytes', this.fullPath)) as Uint8Array;
  }

  async readText(): Promise<string> {
    return (await this.io.request('readText', this.fullPath)) as string;
  }

  async stat(): Promise<{ size: number; lastModified?: number }> {
    return (await this.io.request('stat', this.fullPath)) as { size: number; lastModified?: number };
  }

  async readDirectory(): Promise<IFileSource[]> {
    if (!this.isDirectory) return [];
    const children = (await this.io.request('readDir', this.fullPath)) as NodeMeta[];
    return children.map((child) => new WorkerProxySource(child, this.io));
  }
}