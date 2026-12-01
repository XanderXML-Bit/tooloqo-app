import assert from 'node:assert/strict';
import { buffer } from 'node:stream/consumers';
import test from 'node:test';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { colors, makeGrid, png } from './fixtures/rotate-grid.mjs';

/** @param {number} x @param {number} y @param {number} w @param {number} h @param {number} degrees */
function turn(x, y, w, h, degrees) {
  switch (degrees) {
    case 0: return [x, y];
    case 90: return [h - 1 - y, x];
    case 180: return [w - 1 - x, h - 1 - y];
    case 270: return [y, w - 1 - x];
    default: throw new RangeError(`Unexpected rotation: ${degrees}`);
  }
}

/** @param {{ download: import('playwright').Download, bytes: Buffer }} pngDownload
 * @param {ReturnType<typeof makeGrid>} source
 * @param {number} degrees @param {boolean} horizontal @param {boolean} vertical */
function checkDownload({ download, bytes }, source, degrees, horizontal, vertical) {
  const name = `grid_${degrees}deg${horizontal ? '_flipH' : ''}${vertical ? '_flipV' : ''}.png`;
  assert.equal(download.suggestedFilename(), name);
  assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  const image = png.decode(Uint8Array.from(bytes).buffer);
  const { width: w, height: h } = source;
  assert.deepEqual([image.width, image.height], degrees % 180 ? [h, w] : [w, h]);
  const pixels = new Uint8Array(png.toRGBA8(image)[0]);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // Mirror on the source axes, then map to clockwise output coordinates.
      const [col, row] = turn(horizontal ? w - 1 - x : x, vertical ? h - 1 - y : y, w, h, degrees);
      const i = 4 * (row * image.width + col);
      const label = source.label(x, y);
      assert.deepEqual([...pixels.subarray(i, i + 4)], colors[label],
        `${name}: image/png ${image.width}x${image.height}, source ${label} (${x},${y}) at output (${col},${row})`);
    }
  }
}

// Start reading the Blob before the app revokes its URL.
/** @param {import('playwright').Page} page @param {boolean} readDownloadUrl */
async function downloadPng(page, readDownloadUrl) {
  const metadata = await page.evaluateHandle((readUrl) => ({
    response: new Promise((resolve, reject) => {
      /** @param {MouseEvent} event */
      function onClick(event) {
        const anchor = event.target;
        if (!(anchor instanceof HTMLAnchorElement) || !anchor.download) return;
        document.removeEventListener('click', onClick, true);
        const url = anchor.href;
        fetch(url).then(async (response) => ({
          url,
          mime: response.headers.get('Content-Type'),
          bytes: readUrl ? Array.from(new Uint8Array(await response.arrayBuffer())) : undefined,
        })).then(resolve, reject);
      }
      document.addEventListener('click', onClick, true);
    }),
  }), readDownloadUrl);
  try {
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /^Download\b/ }).click(),
    ]);
    const { url, mime, bytes } = await metadata.evaluate((m) => m.response);
    assert.equal(url, download.url());
    assert.equal(mime, 'image/png');
    return { download, bytes: bytes ? Buffer.from(bytes) : await buffer(await download.createReadStream()) };
  } finally {
    await metadata.dispose();
  }
}

test('Rotate & Flip preserves the labeled pixels in each downloaded PNG', { timeout: 120_000 }, async (t) => {
  const server = await createServer({ server: { host: '127.0.0.1', port: 0, hmr: false } });
  t.after(() => server.close());
  await server.listen();
  const url = server.resolvedUrls?.local[0];
  assert.ok(url);
  const origin = new URL(url).origin;
  const cdpUrl = process.env.ZERO_MAC_CDP_URL;
  const readDownloadUrl = process.env.ROTATE_DOWNLOAD_READ_URL === '1';
  const browser = cdpUrl
    ? await chromium.connectOverCDP(cdpUrl, { noDefaults: true })
    : await chromium.launch({ headless: true });
  if (!cdpUrl) t.after(() => browser.close());
  const context = await browser.newContext({ acceptDownloads: true, serviceWorkers: 'block', reducedMotion: 'reduce' });
  if (cdpUrl) t.after(() => context.close());
  t.diagnostic(`Chromium ${browser.version()}`);
  t.diagnostic(readDownloadUrl ? 'Reading download Blob URLs' : 'Reading browser-saved downloads');
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  await page.route(/^https?:/, (route) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort()
  );
  await page.goto(`${origin}/image/rotate`);
  /** @param {string} name */
  const button = (name) => page.getByRole('button', { name, exact: true });
  const upload = page.getByLabel('Choose files to upload');
  const a = makeGrid(['R.GB', 'MMRG', 'G.BR']);
  const b = makeGrid(['.BRM', 'GRR.', 'B.MG']);

  /** @param {ReturnType<typeof makeGrid>} source @param {number} degrees @param {string} preset
   * @param {boolean} horizontal @param {boolean} vertical @param {boolean} [flipFirst] */
  async function processGrid(source, degrees, preset, horizontal, vertical, flipFirst = false) {
    await upload.setInputFiles(source.file);
    await button('Apply Changes').waitFor();
    assert.ok(await button('Apply Changes').isDisabled(), 'A fresh source must have no transform');
    if (!flipFirst) await button(preset).click();
    if (horizontal) await button('Horizontal').click();
    if (vertical) await button('Vertical').click();
    if (flipFirst) await button(preset).click();
    await button('Apply Changes').click();
    checkDownload(await downloadPng(page, readDownloadUrl), source, degrees, horizontal, vertical);
    t.diagnostic(`${source === a ? 'A' : 'B'} ${degrees} H=${horizontal} V=${vertical}: all RGBA bytes match`);
    await button('Process More Images').click();
  }

  // Reset, change the pattern, and apply the same settings in the opposite click order.
  await processGrid(a, 90, 'Right', true, false);
  await processGrid(b, 90, 'Right', true, false, true);
  for (const degrees of [0, 90, 180, 270]) {
    for (const horizontal of [false, true]) {
      for (const vertical of [false, true]) {
        if (!degrees && !horizontal && !vertical) continue; // Apply Changes is disabled.
        if (degrees === 90 && horizontal && !vertical) continue; // Already downloaded above.
        const preset = degrees === 270 && !horizontal && !vertical ? 'Left' : `${degrees}°`;
        await processGrid(b, degrees, preset, horizontal, vertical);
      }
    }
  }
});
