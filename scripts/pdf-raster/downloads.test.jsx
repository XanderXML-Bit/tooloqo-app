import { resolveObjectURL } from 'node:buffer';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { PdfToImage } from '@/components/tools/pdf/PdfToImage';

it('captures ordered page downloads across format, scale, and input changes', async () => {
  const out = process.env.RASTER_RUN;
  const captures = [];
  const anchor = vi
    .spyOn(HTMLAnchorElement.prototype, 'click')
    .mockImplementation(function () {
      const blob = resolveObjectURL(this.href);
      expect(blob).toBeInstanceOf(Blob);
      captures.push({ name: this.download, blob });
    });
  const view = render(
    <MemoryRouter>
      <PdfToImage />
    </MemoryRouter>,
  );
  try {
    for (const format of ['png', 'jpeg']) {
      for (const scale of [1, 2]) {
        for (const input of ['plates.pdf', 'recheck.pdf.v2.PDF']) {
          const file = new File([readFileSync(join(out, input))], input, {
            type: 'application/pdf',
          });
          fireEvent.change(view.container.querySelector('input[type=file]'), {
            target: { files: [file] },
          });
          const button = (name) => screen.getByRole('button', { name });
          const convert = await screen.findByRole('button', {
            name: 'Convert 3 Pages to Images',
          });
          fireEvent.click(button(format === 'png' ? 'PNG' : 'JPG'));
          fireEvent.click(button(scale === 1 ? 'Low' : 'Medium'));
          fireEvent.click(convert);
          const all = await screen.findByRole(
            'button',
            { name: /^Download All/ },
            { timeout: 5000 },
          );
          const single = screen.getAllByRole('button', {
            name: /^Download\s*\(/,
          });
          expect(single).toHaveLength(3);
          captures.length = 0;
          for (const download of single) fireEvent.click(download);
          fireEvent.click(all);
          await waitFor(() => expect(captures).toHaveLength(6), {
            timeout: 3000,
          });
          const dir = join(out, `${input}-${format}-${scale}`);
          mkdirSync(dir);
          const rows = [];
          for (const [index, { name, blob }] of captures.entries()) {
            const path = `${index + 1}.bin`;
            writeFileSync(
              join(dir, path),
              Buffer.from(await blob.arrayBuffer()),
            );
            rows.push({ name, type: blob.type, path });
          }
          writeFileSync(
            join(dir, 'anchors.json'),
            JSON.stringify(rows, null, 2),
          );
          fireEvent.click(button('Convert Another PDF'));
          expect(
            screen.queryByRole('button', { name: /^Download/ }),
          ).toBeNull();
        }
      }
    }
  } finally {
    view.unmount();
    anchor.mockRestore();
  }
});
