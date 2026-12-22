import { createCanvas, Image } from '@napi-rs/canvas';
import { vi } from 'vitest';

/** Keep the DOM picker and download anchor. Back offscreen canvases with local codecs. */
export function installResizeCanvas() {
  const blobs = new Map<string, Blob>();
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL(blob: Blob) {
      const url = `blob:${crypto.randomUUID()}`;
      blobs.set(url, blob);
      return url;
    }
    static revokeObjectURL(url: string) { blobs.delete(url); }
  });

  vi.stubGlobal('Image', function () {
    const image = new Image();
    let source: string;
    Object.defineProperty(image, 'src', {
      get: () => source,
      set: (url: string) => {
        source = url;
        const blob = blobs.get(url);
        if (blob) {
          blob.arrayBuffer().then((bytes) => Reflect.set(Image.prototype, 'src', Buffer.from(bytes), image))
            .catch((error) => image.onerror?.(error));
        } else if (url.startsWith('data:image/')) {
          Reflect.set(Image.prototype, 'src', url, image);
        } else {
          throw new Error(`Unknown image URL: ${url}`);
        }
      },
    });
    return image;
  });
  const create = document.createElement.bind(document);
  vi.spyOn(document, 'createElement').mockImplementation((tag, options) =>
    tag === 'canvas' ? createCanvas(300, 150) as unknown as HTMLCanvasElement : create(tag, options)
  );

  const downloads: { name: string; blob: Blob }[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    const blob = blobs.get(this.href);
    if (!blob) throw new Error('Download URL has no live blob');
    downloads.push({ name: this.download, blob });
  });
  return downloads;
}
