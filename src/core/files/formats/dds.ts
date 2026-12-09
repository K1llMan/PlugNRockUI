import type { IFileSource } from "../interfaces";
import { toDataUrl, type ImageSize } from "../utils";

export interface DecodedDds {
  width: number;
  height: number;
  rgba: Uint8Array;
}

/**
 * Кодирует RGBA-буфер в Blob.
 * Использует OffscreenCanvas, если он доступен (контекст Web Worker),
 * иначе — HTMLCanvasElement в основном потоке.
 */
async function rgbaToBlob(
  width: number,
  height: number,
  rgba: Uint8Array,
  mime: string,
  quality: number
): Promise<Blob> {
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Failed to acquire 2D canvas context');
    }

    const imgData = ctx.createImageData(width, height);
    imgData.data.set(rgba);
    ctx.putImageData(imgData, 0, 0);

    return canvas.convertToBlob({ type: mime, quality });
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to acquire 2D canvas context');
  }

  const imgData = ctx.createImageData(width, height);
  imgData.data.set(rgba);
  ctx.putImageData(imgData, 0, 0);

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) {
          resolve(blob);
        } else {
          reject(new Error('Failed to create Blob from canvas'));
        }
      },
      mime,
      quality
    );
  });
}

/** Кодирует Blob в Data URL (работает и в основном потоке, и в воркере). */
async function blobToDataUrl(blob: Blob, mime: string): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return `data:${mime};base64,${btoa(binary)}`;
}

export class DdsDecoder {
  /**
   * Читает FileSystemFileEntry и возвращает Data URL для тега <img>.
   */
  public static async toDataUrl(
    entry: IFileSource,
    mime: string = 'image/png',
    quality: number = 0.88,
    size?: ImageSize
  ): Promise<string> {
    const decoded = await this.decodeEntry(entry);
    const { width, height, rgba } = size ? await this.scaleRgba(decoded, size) : decoded;
    const blob = await rgbaToBlob(width, height, rgba, mime, quality);
    return toDataUrl(blob, mime);
  }

  /**
   * Читает FileSystemFileEntry и возвращает Object URL (Blob).
   * Работает быстрее и экономичнее по памяти, чем Data URL, но требует вызова URL.revokeObjectURL().
   */
  public static async toObjectUrl(
    entry: IFileSource,
    mime: string = 'image/png',
    quality: number = 0.88,
    size?: ImageSize
  ): Promise<string> {
    const decoded = await this.decodeEntry(entry);
    const { width, height, rgba } = size ? await this.scaleRgba(decoded, size) : decoded;
    const blob = await rgbaToBlob(width, height, rgba, mime, quality);
    return URL.createObjectURL(blob);
  }

  /**
   * Масштабирует декодированный RGBA-буфер до указанного размера.
   * Использует OffscreenCanvas, если он доступен (контекст Web Worker),
   * иначе — HTMLCanvasElement в основном потоке.
   */
  private static async scaleRgba(
    decoded: DecodedDds,
    size: ImageSize
  ): Promise<DecodedDds> {
    const width = Math.max(1, Math.round(size.width));
    const height = Math.max(1, Math.round(size.height));

    if (width === decoded.width && height === decoded.height) {
      return decoded;
    }

    if (typeof OffscreenCanvas !== 'undefined') {
      const src = new OffscreenCanvas(decoded.width, decoded.height);
      const srcCtx = src.getContext('2d');
      if (!srcCtx) {
        throw new Error('Failed to acquire 2D canvas context');
      }
      const srcData = srcCtx.createImageData(decoded.width, decoded.height);
      srcData.data.set(decoded.rgba);
      srcCtx.putImageData(srcData, 0, 0);

      const dst = new OffscreenCanvas(width, height);
      const dstCtx = dst.getContext('2d');
      if (!dstCtx) {
        throw new Error('Failed to acquire 2D canvas context');
      }
      dstCtx.imageSmoothingEnabled = true;
      dstCtx.imageSmoothingQuality = 'high';
      dstCtx.drawImage(src, 0, 0, width, height);

      const scaled = dstCtx.getImageData(0, 0, width, height);
      return { width, height, rgba: new Uint8Array(scaled.data.buffer) };
    }

    const src = document.createElement('canvas');
    src.width = decoded.width;
    src.height = decoded.height;
    const srcCtx = src.getContext('2d');
    if (!srcCtx) {
      throw new Error('Failed to acquire 2D canvas context');
    }
    const srcData = srcCtx.createImageData(decoded.width, decoded.height);
    srcData.data.set(decoded.rgba);
    srcCtx.putImageData(srcData, 0, 0);

    const dst = document.createElement('canvas');
    dst.width = width;
    dst.height = height;
    const dstCtx = dst.getContext('2d');
    if (!dstCtx) {
      throw new Error('Failed to acquire 2D canvas context');
    }
    dstCtx.imageSmoothingEnabled = true;
    dstCtx.imageSmoothingQuality = 'high';
    dstCtx.drawImage(src, 0, 0, width, height);

    const scaled = dstCtx.getImageData(0, 0, width, height);
    return { width, height, rgba: new Uint8Array(scaled.data.buffer) };
  }

  /**
   * Извлекает байты из FileSystemFileEntry и декодирует DDS.
   */
  public static async decodeEntry(entry: IFileSource): Promise<DecodedDds> {
    return this.decodeBytes(await entry.readBytes());
  }

  /**
   * Основной метод декодирования массива байтов DDS в сырой RGBA буфер.
   */
  public static decodeBytes(bytes: Uint8Array): DecodedDds {
    if (bytes.byteLength < 128) {
      throw new Error('Invalid DDS file: header too short');
    }

    const headerDv = new DataView(bytes.buffer, bytes.byteOffset, 128);
    const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
    if (magic !== 'DDS ') {
      throw new Error('Not a valid DDS file');
    }

    const height = headerDv.getUint32(12, true);
    const width = headerDv.getUint32(16, true);
    const fourCC = String.fromCharCode(bytes[84], bytes[85], bytes[86], bytes[87]);
    const bitCount = headerDv.getUint32(88, true);
    const data = bytes.subarray(128);

    const rgba = new Uint8Array(width * height * 4);

    if (fourCC === 'DXT1' || fourCC === 'DXT5') {
      this.decodeBlocks(data, width, height, rgba, fourCC === 'DXT5');
      return { width, height, rgba };
    }

    if (!fourCC.trim() && (bitCount === 24 || bitCount === 32)) {
      const rMask = headerDv.getUint32(92, true);
      const gMask = headerDv.getUint32(96, true);
      const bMask = headerDv.getUint32(100, true);
      const aMask = headerDv.getUint32(104, true);

      const shift = (m: number): number => (m ? 31 - Math.clz32(m) : 0);
      const scale = (m: number): number => (m ? 255 / (m >>> shift(m)) : 0);
      const step = bitCount / 8;
      const rd = (v: number, m: number): number => Math.round(((v & m) >>> shift(m)) * scale(m));

      const dataDv = new DataView(data.buffer, data.byteOffset, data.byteLength);

      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const o = (y * width + x) * step;
          // Безопасное чтение: для 24-битного последнего пикселя getUint32 вышел бы за границу
          const v =
            o + 4 <= data.byteLength
              ? dataDv.getUint32(o, true)
              : data[o] | (data[o + 1] << 8) | (data[o + 2] << 16);

          const q = (y * width + x) * 4;
          rgba[q] = rd(v, rMask);
          rgba[q + 1] = rd(v, gMask);
          rgba[q + 2] = rd(v, bMask);
          rgba[q + 3] = aMask ? rd(v, aMask) : 255;
        }
      }
      return { width, height, rgba };
    }

    throw new Error(`Unsupported DDS format: ${JSON.stringify(fourCC.trim() || bitCount)}`);
  }

  private static decodeBlocks(
    data: Uint8Array,
    width: number,
    height: number,
    rgba: Uint8Array,
    hasAlpha: boolean
  ): void {
    const bw = Math.max(1, Math.ceil(width / 4));
    const bh = Math.max(1, Math.ceil(height / 4));
    const blockBytes = hasAlpha ? 16 : 8;
    const pal = new Uint8Array(16);

    for (let by = 0; by < bh; by++) {
      for (let bx = 0; bx < bw; bx++) {
        let p = (by * bw + bx) * blockBytes;
        let alphas: Uint8Array | null = null;

        if (hasAlpha) {
          alphas = this.decodeAlphaBlock(data, p);
          p += 8;
        }

        this.decodeColorBlock(data, p, pal);

        for (let y = 0; y < 4; y++) {
          const py = by * 4 + y;
          if (py >= height) break;

          for (let x = 0; x < 4; x++) {
            const px = bx * 4 + x;
            if (px >= width) break;

            const idx = y * 4 + x;
            const ci = (data[p + 4 + (idx >> 2)] >> ((idx & 3) * 2)) & 3;
            const q = (py * width + px) * 4;

            rgba[q] = pal[ci * 4];
            rgba[q + 1] = pal[ci * 4 + 1];
            rgba[q + 2] = pal[ci * 4 + 2];
            rgba[q + 3] = alphas ? alphas[idx] : pal[ci * 4 + 3];
          }
        }
      }
    }
  }

  private static rgb565(v: number): [number, number, number] {
    const r = (v >> 11) & 31;
    const g = (v >> 5) & 63;
    const b = v & 31;
    return [(r << 3) | (r >> 2), (g << 2) | (g >> 4), (b << 3) | (b >> 2)];
  }

  private static decodeColorBlock(data: Uint8Array, p: number, pal: Uint8Array): void {
    const c0 = data[p] | (data[p + 1] << 8);
    const c1 = data[p + 2] | (data[p + 3] << 8);
    const a = this.rgb565(c0);
    const b = this.rgb565(c1);

    pal.set([a[0], a[1], a[2], 255, b[0], b[1], b[2], 255], 0);

    if (c0 > c1) {
      for (let i = 0; i < 3; i++) {
        pal[8 + i] = Math.round((2 * a[i] + b[i]) / 3);
        pal[12 + i] = Math.round((a[i] + 2 * b[i]) / 3);
      }
      pal[11] = 255;
      pal[15] = 255;
    } else {
      for (let i = 0; i < 3; i++) {
        pal[8 + i] = Math.round((a[i] + b[i]) / 2);
      }
      pal[11] = 255;
      pal[12] = pal[13] = pal[14] = 0;
      pal[15] = 0; // Прозрачный пиксель
    }
  }

  private static decodeAlphaBlock(data: Uint8Array, p: number): Uint8Array {
    const a0 = data[p];
    const a1 = data[p + 1];
    const table = new Uint8Array(8);

    table[0] = a0;
    table[1] = a1;

    if (a0 > a1) {
      for (let i = 1; i < 7; i++) {
        table[i + 1] = Math.round(((7 - i) * a0 + i * a1) / 7);
      }
    } else {
      for (let i = 1; i < 5; i++) {
        table[i + 1] = Math.round(((5 - i) * a0 + i * a1) / 5);
      }
      table[6] = 0;
      table[7] = 255;
    }

    const out = new Uint8Array(16);
    let bits = 0;
    let nbits = 0;
    let bi = p + 2;

    for (let i = 0; i < 16; i++) {
      while (nbits < 3) {
        bits |= data[bi++] << nbits;
        nbits += 8;
      }
      out[i] = table[bits & 7];
      bits >>= 3;
      nbits -= 3;
    }

    return out;
  }
}
