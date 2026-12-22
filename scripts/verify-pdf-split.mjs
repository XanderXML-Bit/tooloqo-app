import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PDFDocument } from 'pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { chromium } from 'playwright';
import { createServer } from 'vite';

async function makeSourcePdf() {
  const doc = await PDFDocument.create();
  for (const label of ['Oak', 'Elm', 'Ash', 'Yew', 'Fir']) {
    doc.addPage([180, 120]).drawText(label, { x: 20, y: 50 });
  }
  return { name: 'trees.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await doc.save()) };
}

/** @param {import('playwright').Download} download */
async function readPageLabels(download) {
  assert.equal(download.suggestedFilename(), 'extracted_pages.pdf');
  const path = await download.path();
  assert.ok(path, 'Expected a completed local download');
  const task = getDocument({ data: new Uint8Array(await readFile(path)), useSystemFonts: true });
  try {
    const pdf = await task.promise;
    const labels = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const text = await page.getTextContent();
      labels.push(text.items.map((item) => 'str' in item ? item.str : '').join(''));
    }
    return labels;
  } finally {
    await task.destroy();
  }
}

// Run from the repository root: node --test scripts/verify-pdf-split.mjs
test('PDF Split downloads the selected pages in source order before and after a reset', async (t) => {
  const server = await createServer({ server: { host: '127.0.0.1', port: 0, hmr: false } });
  t.after(() => server.close());
  await server.listen();
  const origin = server.resolvedUrls?.local[0];
  assert.ok(origin);
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || undefined });
  t.after(() => browser.close());
  const page = await browser.newPage({ serviceWorkers: 'block' });
  const localOrigin = new URL(origin).origin;
  await page.route(/^https?:/, (route) =>
    new URL(route.request().url()).origin === localOrigin ? route.continue() : route.abort()
  );
  page.setDefaultTimeout(15_000);
  let downloads = 0;
  page.on('download', () => downloads++);
  await page.goto(new URL('/pdf/split', origin).href);
  const upload = page.getByLabel('Choose files to upload');
  const source = await makeSourcePdf();
  /** @param {string} name */
  const button = (name) => page.getByRole('button', { name, exact: true });
  const downloadButton = page.getByRole('button', { name: /^Download/i });
  /** @param {string} name */
  async function extract(name) {
    await button(name).click();
    const [download] = await Promise.all([page.waitForEvent('download'), downloadButton.click()]);
    return readPageLabels(download);
  }

  await upload.setInputFiles(source);
  // Select 1-2 and 5 out of order. Toggling page 4 twice removes it.
  for (const number of [5, 4, 2, 4, 1]) await button(String(number)).click();
  assert.deepEqual(await extract('Extract 3 Pages'), ['Oak', 'Elm', 'Fir']);

  await button('Split Another PDF').click();
  await upload.setInputFiles(source);
  await button('All').click();
  assert.equal(await button('Extract 5 Pages').isEnabled(), true);
  await button('None').click();
  assert.equal(await button('Extract 0 Pages').isDisabled(), true);
  assert.equal(await downloadButton.count(), 0, 'Empty selection still offers a download');
  assert.equal(downloads, 1);

  await button('4').click();
  await button('3').click();
  assert.deepEqual(await extract('Extract 2 Pages'), ['Ash', 'Yew']);
  assert.equal(downloads, 2);
});
