import { createRequire } from 'node:module';

// Resolve the locked PNG codec from its owning package, pdf-lib.
const require = createRequire(import.meta.url);
/** @type {typeof import('@pdf-lib/upng')} */
export const png = createRequire(require.resolve('pdf-lib'))('@pdf-lib/upng').default;

/** @type {Record<string, number[]>} */
export const colors = {
  R: [255, 0, 0, 255],
  G: [0, 255, 0, 255],
  B: [0, 0, 255, 255],
  M: [255, 0, 255, 128],
  '.': [0, 0, 0, 0],
};

// Each letter occupies a 3 by 3 block. Both sources have the same name and dimensions.
/** @param {string[]} rows */
export function makeGrid(rows) {
  const width = rows[0].length * 3;
  const height = rows.length * 3;
  const rgba = new Uint8Array(width * height * 4);
  /** @param {number} x @param {number} y */
  const label = (x, y) => rows[Math.floor(y / 3)][Math.floor(x / 3)];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) rgba.set(colors[label(x, y)], 4 * (y * width + x));
  }
  const buffer = Buffer.from(png.encode([rgba.buffer], width, height, 0));
  return { width, height, label, file: { name: 'grid.png', mimeType: 'image/png', buffer } };
}
