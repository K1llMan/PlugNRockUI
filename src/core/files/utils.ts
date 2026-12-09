export interface ImageSize {
    width: number;
    height: number;
}

export async function toDataUrl(
    blob: Blob,
    mime: string = 'image/png',
    quality: number = 0.88
): Promise<string> {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = '';
    const CHUNK = 0x8000;
    for (let i = 0; i < bytes.length; i += CHUNK) {
        binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
    }
    return `data:${mime};base64,${btoa(binary)}`;
}

/**
 * Масштабирует изображение до указанного размера.
 * Использует OffscreenCanvas, если он доступен (контекст Web Worker),
 * иначе — HTMLCanvasElement в основном потоке.
 */
export async function resizeBlob(
    blob: Blob,
    size: ImageSize,
    mime: string = 'image/png',
    quality: number = 0.88
): Promise<Blob> {
    const width = Math.max(1, Math.round(size.width));
    const height = Math.max(1, Math.round(size.height));
    const bitmap = await createImageBitmap(blob);

    if (typeof OffscreenCanvas !== 'undefined') {
        const canvas = new OffscreenCanvas(width, height);
        const ctx = canvas.getContext('2d');
        if (!ctx) {
            throw new Error('Failed to acquire 2D canvas context');
        }
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(bitmap, 0, 0, width, height);
        bitmap.close();
        return canvas.convertToBlob({ type: mime, quality });
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
        throw new Error('Failed to acquire 2D canvas context');
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();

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