import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PDFDocument } from 'pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { chromium } from 'playwright';
import { createServer } from 'vite';

/**
 * @param {string} name
 * @param {string[]} labels
 */
async function makePdf(name, labels) {
  const pdf = await PDFDocument.create();
  for (const label of labels) {
    pdf.addPage([200, 120]).drawText(label, { x: 20, y: 50 });
  }
  return { name, mimeType: 'application/pdf', buffer: Buffer.from(await pdf.save()) };
}

/**
 * @param {Uint8Array} bytes
 * @param {string[]} expected
 */
async function assertDownloadedPages(bytes, expected) {
  const task = getDocument({ data: Uint8Array.from(bytes), useSystemFonts: true });
  try {
    const pdf = await task.promise;
    const labels = [];
    for (let index = 1; index <= pdf.numPages; index++) {
      const page = await pdf.getPage(index);
      const text = await page.getTextContent();
      labels.push(text.items.map((item) => 'str' in item ? item.str : '').join(''));
    }
    assert.deepEqual(labels, expected, 'Downloaded PDF pages must match the current source and selection');
  } finally {
    await task.destroy();
  }
}

/**
 * @param {string[]} rows
 * @param {string[]} expected
 */
function assertSignedRows(rows, expected) {
  assert.deepEqual(rows, expected, 'Signed diff rows must match the current text inputs');
}

test('Text Compare and PDF Split use current inputs after tool switches and history traversal',
  { timeout: 90_000 }, async (t) => {
    const server = await createServer({ server: { host: '127.0.0.1', port: 0, hmr: false } });
    try {
      await server.listen();
      const url = server.resolvedUrls?.local[0];
      assert.ok(url, 'Expected a local Vite server');
      const origin = new URL(url).origin;
      const browser = await chromium.launch({ headless: true, timeout: 15_000 });
      t.after(() => browser.close());
      t.diagnostic(`Chromium ${browser.version()}`);
      const context = await browser.newContext({
        acceptDownloads: true,
        serviceWorkers: 'block',
        viewport: { width: 390, height: 844 },
      });
      try {
        await context.route(/^https?:/, (route) =>
          new URL(route.request().url()).origin === origin ? route.continue() : route.abort()
        );
        const page = await context.newPage();
        page.setDefaultTimeout(15_000);
        let downloads = 0;
        let documentRequests = 0;
        page.on('download', () => downloads++);
        page.on('request', (request) => {
          if (request.isNavigationRequest() && request.frame() === page.mainFrame()) documentRequests++;
        });

        const main = page.getByRole('main');
        const navigation = page.getByRole('navigation', { name: 'Main navigation' });
        const original = main.getByRole('textbox', { name: 'Original text for comparison' });
        const modified = main.getByRole('textbox', { name: 'Modified text for comparison' });
        const diff = main.getByRole('heading', { name: 'Differences', includeHidden: true });
        const upload = main.getByLabel('Choose files to upload');
        const pdfResult = main.getByText('PDF split successfully', { exact: true });
        const downloadButton = main.getByRole('button', { name: /^Download/, includeHidden: true });
        const shareButton = main.getByRole('button', { name: 'Share file', includeHidden: true });

        async function assertNoPdfResult() {
          assert.equal(await pdfResult.count(), 0, 'Unexpected PDF result');
          assert.equal(await downloadButton.count(), 0, 'Unexpected PDF download control');
          assert.equal(await shareButton.count(), 0, 'Unexpected PDF share control');
          assert.equal(await main.getByText('extracted_pages.pdf', { exact: true }).count(), 0);
        }

        /**
         * @param {string} left
         * @param {string} right
         * @param {number} rowCount
         */
        async function compare(left, right, rowCount) {
          await original.waitFor();
          await assertNoPdfResult();
          assert.equal(await diff.count(), 0, 'Previous diff is still displayed');
          assert.equal(await original.inputValue(), '', 'Previous original text is still in the editor');
          assert.equal(await modified.inputValue(), '', 'Previous modified text is still in the editor');
          await original.fill(left);
          await modified.fill(right);
          await main.getByRole('button', { name: 'Compare Texts', exact: true }).click();
          await diff.waitFor();
          const rows = await diff.locator('+ div').locator(':scope > div').allTextContents();
          assert.equal(rows.length, rowCount, 'Unexpected number of diff rows');
          await assertNoPdfResult();
          return rows.filter((row) => /^[+-]/.test(row));
        }

        /**
         * @param {Awaited<ReturnType<typeof makePdf>>} source
         * @param {number[]} pages
         */
        async function split(source, pages) {
          await main.getByRole('heading', { name: 'Split PDF', exact: true }).waitFor();
          await assertNoPdfResult();
          assert.equal(await diff.count(), 0, 'Text Compare diff leaked onto PDF Split');
          assert.equal(await upload.evaluate((input) => /** @type {HTMLInputElement} */ (input).files?.length), 0);
          await upload.setInputFiles(source);
          await main.getByText(source.name, { exact: true }).waitFor();
          await assertNoPdfResult();
          for (const number of pages) {
            await main.getByRole('button', { name: String(number), exact: true }).click();
          }
          await main.getByRole('button', { name: 'Extract 2 Pages', exact: true }).click();
          await pdfResult.waitFor();
          assert.equal(await diff.count(), 0, 'Text Compare diff leaked onto the PDF result');
          const [download] = await Promise.all([page.waitForEvent('download'), downloadButton.click()]);
          assert.equal(download.suggestedFilename(), 'extracted_pages.pdf');
          const path = await download.path();
          assert.ok(path, 'Expected a completed download');
          return new Uint8Array(await readFile(path));
        }

        await page.goto(origin);
        await navigation.getByRole('link', { name: 'Text', exact: true }).click();
        await page.waitForURL(origin + '/text');
        await main.getByRole('link', { name: /^Text Compare/ }).click();
        await page.waitForURL(origin + '/text/text-compare');
        const common = 'compare-one-common\n';
        const firstRows = await compare(common + 'compare-one-old', common + 'compare-one-new', 3);
        assertSignedRows(firstRows, ['-compare-one-old', '+compare-one-new']);
        assert.equal(downloads, 0);
        t.diagnostic('Text visit one: -compare-one-old, +compare-one-new');

        await navigation.getByRole('link', { name: 'PDF', exact: true }).click();
        await page.waitForURL(origin + '/pdf');
        await main.getByRole('link', { name: /^Split\b/ }).click();
        await page.waitForURL(origin + '/pdf/split');
        const firstPdf = await makePdf('split-one.pdf', ['ONE OAK', 'ONE ASH', 'ONE FIR']);
        const firstDownload = await split(firstPdf, [3, 1]);
        await assertDownloadedPages(firstDownload, ['ONE OAK', 'ONE FIR']);
        assert.equal(downloads, 1);
        t.diagnostic('PDF visit one: ONE OAK, ONE FIR');

        await page.goBack();
        await page.waitForURL(origin + '/pdf');
        await page.goBack();
        await page.waitForURL(origin + '/text/text-compare');
        const secondRows = await compare('compare-two-old', 'compare-two-new', 2);
        const expectedRows = ['-compare-two-old', '+compare-two-new'];
        assertSignedRows(secondRows, expectedRows);
        assert.throws(() => assertSignedRows(firstRows, expectedRows), {
          code: 'ERR_ASSERTION',
          message: /^Signed diff rows must match the current text inputs/,
        });
        assert.equal(downloads, 1, 'Text Compare triggered a PDF download');
        t.diagnostic('Text after Back: -compare-two-old, +compare-two-new. Prior signed rows rejected.');

        await page.goForward();
        await page.waitForURL(origin + '/pdf');
        await page.goForward();
        await page.waitForURL(origin + '/pdf/split');
        const secondPdf = await makePdf('split-two.pdf', ['TWO ELM', 'TWO YEW', 'TWO PINE']);
        const secondDownload = await split(secondPdf, [3, 2]);
        const expectedPages = ['TWO YEW', 'TWO PINE'];
        await assertDownloadedPages(secondDownload, expectedPages);
        await assert.rejects(assertDownloadedPages(firstDownload, expectedPages), {
          code: 'ERR_ASSERTION',
          message: /^Downloaded PDF pages must match the current source and selection/,
        });
        assert.equal(downloads, 2, 'Expected exactly one download per split');
        assert.equal(documentRequests, 1, 'Expected client-side routing within one document');
        t.diagnostic('PDF after Forward: TWO YEW, TWO PINE. Prior download rejected.');
      } finally {
        await context.close();
      }
    } finally {
      await server.close();
    }
  }
);
