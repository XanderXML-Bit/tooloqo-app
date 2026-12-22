import { Blob, File, resolveObjectURL } from 'node:buffer';
import { URL as NodeURL } from 'node:url';
import {
  createCanvas,
  DOMMatrix,
  Image,
  ImageData,
  Path2D,
} from '@napi-rs/canvas';

// Supply browser drawing and blob APIs without replacing PDF.js or its worker.
// Copy Node file bytes into the DOM realm for pdf-lib's ArrayBuffer check.
class DomFile extends File {
  async arrayBuffer() {
    return new Uint8Array(new Uint8Array(await super.arrayBuffer())).buffer;
  }
}
Object.assign(globalThis, {
  Blob,
  File: DomFile,
  DOMMatrix,
  ImageData,
  Path2D,
});
URL.createObjectURL = NodeURL.createObjectURL;
URL.revokeObjectURL = NodeURL.revokeObjectURL;
const createElement = document.createElement.bind(document);
document.createElement = (tag, ...args) =>
  tag === 'canvas' ? createCanvas(300, 150) : createElement(tag, ...args);

globalThis.Image = class extends Image {
  set src(url) {
    const blob = resolveObjectURL(url);
    blob.arrayBuffer().then(
      (bytes) => {
        super.src = Buffer.from(bytes);
      },
      (error) => this.onerror(error),
    );
  }
};
// Node runs the real worker handler in-process rather than launching a browser worker.
const { WorkerMessageHandler } =
  await import('pdfjs-dist/build/pdf.worker.min.mjs');
globalThis.pdfjsWorker = { WorkerMessageHandler };
