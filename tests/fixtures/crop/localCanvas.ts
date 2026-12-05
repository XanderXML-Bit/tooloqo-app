import { createCanvas, Image as CanvasImage } from '@napi-rs/canvas';
import { vi } from 'vitest';

/** Replace jsdom's no-op drawing surface, not the crop service or its arguments. */
export function installCropCanvas() {
  const blobs = new Map<string, Blob>();
  let sequence = 0;
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL(blob: Blob) {
        const url = `blob:crop-${++sequence}`;
        blobs.set(url, blob);
        return url;
      }
      static revokeObjectURL(url: string) {
        blobs.delete(url);
      }
    }
  );
  vi.stubGlobal('Image', function LocalImage() {
    const image = new CanvasImage();
    const setBytes = (bytes: Buffer) => Reflect.set(CanvasImage.prototype, 'src', bytes, image);
    let src = '';
    return Object.defineProperty(image, 'src', {
      get: () => src,
      set(url: string) {
        src = url;
        const blob = blobs.get(url);
        if (blob) {
          void blob.arrayBuffer().then((bytes) => setBytes(Buffer.from(bytes)));
        } else if (url.startsWith('data:image/png;base64,')) {
          setBytes(Buffer.from(url.split(',')[1], 'base64'));
        } else {
          throw new Error(`Expected a local crop image: ${url}`);
        }
      },
    });
  });
  const create = document.createElement.bind(document);
  vi.spyOn(document, 'createElement').mockImplementation((tag, options) => {
    if (tag === 'canvas') return createCanvas(300, 150) as unknown as HTMLCanvasElement;
    return create(tag, options);
  });
  const downloads: { filename: string; blob: Blob }[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement
  ) {
    const blob = blobs.get(this.href);
    if (!blob) throw new Error('Download link has no blob');
    downloads.push({ filename: this.download, blob });
  });
  return downloads;
}
