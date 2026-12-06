import type { RegisteredBlob } from './protocol';

/**
 * Реестр Blob-объектов, созданных внутри воркера.
 *
 * В контексте воркера URL.createObjectURL либо отсутствует, либо производит
 * URL, которые не гарантированно работают в основном потоке, поэтому
 * BaseCDLCFormat.getCover нельзя использовать как есть. installWorkerBlobRegistry()
 * подменяет глобальный URL.createObjectURL на регистрацию: процессор получает
 * placeholder-URL (cdlc-blob://worker/N), а основной поток после получения
 * результата заменяет placeholder на настоящий object URL по переданным Blob.
 */
const registry = new Map<string, Blob>();
let seq = 0;
let installed = false;

export function installWorkerBlobRegistry(): void {
  if (installed) return;
  installed = true;

  URL.createObjectURL = (blob: Blob): string => {
    const url = `cdlc-blob://worker/${seq++}`;
    registry.set(url, blob);
    return url;
  };
  URL.revokeObjectURL = (url: string): void => {
    registry.delete(url);
  };
}

export function collectRegisteredBlobs(): RegisteredBlob[] {
  const out: RegisteredBlob[] = [];
  for (const [url, blob] of registry) out.push({ url, blob });
  return out;
}

export function clearRegisteredBlobs(): void {
  registry.clear();
}