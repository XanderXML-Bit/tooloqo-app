import { execFileSync } from 'node:child_process';
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { PdfCompress } from '@/components/tools/pdf/PdfCompress';
import { pdfService } from '@/services/pdfService';

// PDF.js only supplies the optional thumbnail. Compression uses the real pdf-lib service.
vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {} }));

it('downloads the current batch and reports the change in its total size', async () => {
  const out =
    process.env.PDF_CAPTURE_DIR || mkdtempSync(join(tmpdir(), 'compress-'));
  const blobs = new Map<string, Blob>();
  const captures: { name: string; blob: Blob }[] = [];
  let id = 0;
  vi.spyOn(pdfService, 'generateThumbnail').mockResolvedValue('');
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL(blob: Blob | MediaSource) {
        if (!(blob instanceof Blob)) throw new Error('Expected a PDF blob');
        const url = `blob:test-${++id}`;
        blobs.set(url, blob);
        return url;
      }
      static revokeObjectURL(url: string) {
        blobs.delete(url);
      }
    },
  );
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    const blob = blobs.get(this.href);
    if (!blob) throw new Error('The download has no live blob URL');
    captures.push({ name: this.download, blob });
  });
  const view = render(
    <MemoryRouter>
      <PdfCompress />
    </MemoryRouter>,
  );
  try {
    execFileSync(process.execPath, [
      'scripts/pdf-compress/generate.mjs',
      join(out, 'inputs'),
    ]);
    for (const batch of [
      ['alder', 'birch'],
      ['cedar', 'larch'],
      ['equal'],
      ['one-byte'],
    ]) {
      const dir = join(out, batch[0]);
      mkdirSync(dir);
      const files = batch.map(
        (name) =>
          new File(
            [readFileSync(join(out, 'inputs', `${name}.pdf`))],
            `${name}.pdf`,
            { type: 'application/pdf' },
          ),
      );
      fireEvent.change(screen.getByLabelText('Choose files to upload'), {
        target: { files },
      });
      const run = await screen.findByRole('button', {
        name: files.length === 1 ? 'Compress PDF' : 'Compress 2 PDFs',
      });
      const advice = screen.getByText(/metadata/i).textContent;
      fireEvent.click(run);
      const single = await screen.findAllByRole('button', {
        name: /^Download\s*\(/,
      });
      expect(single).toHaveLength(batch.length);
      const summary = Array.from(
        view.container.querySelectorAll('.text-center > p:not(footer p)'),
        (p) => p.textContent,
      );
      const buttons = single.map((b) => b.textContent);
      const rows = batch.map(
        (name) =>
          screen.getByText(`${name}_compressed.pdf`).parentElement?.textContent,
      );
      captures.length = 0;
      single.forEach((button) => fireEvent.click(button));
      if (files.length > 1)
        fireEvent.click(screen.getByRole('button', { name: /^Download All/ }));
      await waitFor(() =>
        expect(captures).toHaveLength(files.length > 1 ? 2 * files.length : 1),
      );
      const anchors = [];
      for (const [i, { name, blob }] of captures.entries()) {
        expect(name).toBe(`${batch[i % batch.length]}_compressed.pdf`);
        expect(blob.type).toBe('application/pdf');
        const path = `${i}.pdf`;
        writeFileSync(join(dir, path), Buffer.from(await blob.arrayBuffer()));
        anchors.push({ name, type: blob.type, path });
      }
      writeFileSync(
        join(dir, 'ui.json'),
        JSON.stringify({ advice, summary, rows, buttons, anchors }, null, 2),
      );
      expect.soft(advice).toMatch(/embedded metadata \(XMP\).*can remain/i);
      const delta = files.reduce(
        (n, file, i) => n + file.size - captures[i].blob.size,
        0,
      );
      if (delta < 0)
        expect.soft(summary).toContain(`Total size increased by ${-delta} B`);
      if (delta === 0)
        expect.soft(summary).toContain('Total size stayed the same');
      if (delta === 1) expect.soft(summary).toContain('Saved 1 B');
      fireEvent.click(
        screen.getByRole('button', { name: 'Compress More PDFs' }),
      );
      expect(screen.queryByRole('button', { name: /^Download/ })).toBeNull();
    }
  } finally {
    view.unmount();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    if (!process.env.PDF_CAPTURE_DIR)
      rmSync(out, { recursive: true, force: true });
  }
});
