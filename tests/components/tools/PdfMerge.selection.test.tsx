import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { PdfMerge } from '@/components/tools/pdf/PdfMerge';
import { pdfService } from '@/services/pdfService';
import { MAX_FILE_SIZE } from '@/lib/constants';

const fixtures = 'tests/fixtures/pdf-merge';
const pickerLabel = 'Choose files to upload';
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const select = (...files: File[]) => fireEvent.change(screen.getByLabelText(pickerLabel), { target: { files } });
const names = () => screen.queryAllByLabelText(/^Remove /).map(el => el.getAttribute('aria-label')?.slice(7));
function pdf(path: string, name = basename(path)) {
  return new File([new Uint8Array(readFileSync(`${fixtures}/${path}`))], name, { type: 'application/pdf' });
}
function openMerge() {
  render(<MemoryRouter><PdfMerge /></MemoryRouter>);
}

afterEach(() => vi.restoreAllMocks());

async function downloadPages() {
  const download = await screen.findByRole('button', { name: /^Download/ });
  expect(screen.queryByLabelText(pickerLabel)).not.toBeInTheDocument();
  const url = vi.mocked(URL.createObjectURL);
  url.mockClear().mockReturnValueOnce('blob:merged-output');
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  fireEvent.click(download);
  expect(click).toHaveBeenCalledTimes(1);
  expect(click.mock.contexts[0]).toMatchObject({ href: 'blob:merged-output', download: 'merged.pdf' });
  click.mockRestore();
  expect(url).toHaveBeenCalledTimes(1);
  const blob = url.mock.calls[0][0] as Blob;
  return JSON.parse(execFileSync(process.execPath, [`${fixtures}/read-pages.mjs`], {
    input: Buffer.from(await blob.arrayBuffer()), encoding: 'utf8',
  }));
}

it('merges separate selections in edited order and starts the next download clean', async () => {
  // jsdom has no PDF rendering worker. Keep merge and download on the production path.
  vi.spyOn(pdfService, 'generateThumbnail').mockRejectedValue(new Error('No canvas worker'));
  openMerge();
  const a = pdf('a/packet.pdf');
  const b = pdf('b/packet.pdf');
  const c = pdf('c/notes.pdf');
  select(a);
  expect(names()).toEqual([a.name]);
  expect(button('Merge needs at least 2 PDFs')).toBeDisabled();
  expect(screen.queryByLabelText(pickerLabel), 'one PDF: Merge disabled, picker must remain').toBeInTheDocument();
  select(b);
  select(c);
  expect(names()).toEqual([a.name, b.name, c.name]);
  fireEvent.click(screen.getAllByLabelText('Move packet.pdf up')[1]);
  fireEvent.click(button('Remove notes.pdf'));
  expect(names()).toEqual([b.name, a.name]);
  fireEvent.click(button('Merge 2 PDFs'));
  expect(screen.queryByLabelText(pickerLabel)).not.toBeInTheDocument();
  expect(await downloadPages()).toEqual(['B-1', 'A-1', 'A-2']);
  fireEvent.click(button('Merge More PDFs'));
  expect(names()).toEqual([]);
  expect(screen.queryByRole('button', { name: /^Download/ })).not.toBeInTheDocument();
  select(c, b);
  fireEvent.click(button('Merge 2 PDFs'));
  expect(await downloadPages()).toEqual(['C-1', 'B-1']);
});

it('keeps accepted PDFs on invalid and over-limit additions and reuses a freed slot', () => {
  openMerge();
  const first = pdf('a/packet.pdf');
  select(first);
  const large = pdf('c/notes.pdf', 'oversize.pdf');
  Object.defineProperty(large, 'size', { value: MAX_FILE_SIZE + 1 });
  select(new File(['text'], 'bad.txt', { type: 'text/plain' }), large);
  expect(screen.getByRole('alert')).toHaveTextContent('bad.txt: File type not supported');
  expect(screen.getByRole('alert')).toHaveTextContent('oversize.pdf: File too large');
  expect(names()).toEqual([first.name]);
  const batch = Array.from({ length: 20 }, (_, i) => pdf('b/packet.pdf', `part-${i}.pdf`));
  select(...batch);
  const full = [first.name, ...batch.slice(0, 19).map(file => file.name)];
  expect(names()).toEqual(full);
  expect(screen.getByRole('alert')).toHaveTextContent(/skipped files beyond the 20-file limit/i);
  select(batch[19]);
  expect(names()).toEqual(full);
  expect(screen.getByRole('alert')).toHaveTextContent(/skipped files beyond the 20-file limit/i);
  fireEvent.click(button('Move part-2.pdf up'));
  fireEvent.click(button('Remove part-0.pdf'));
  select(batch[19]);
  expect(names()).toEqual([first.name, batch[2].name, batch[1].name, ...batch.slice(3).map(file => file.name)]);
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  select(batch[0]);
  fireEvent.click(button('Clear'));
  expect(names()).toEqual([]);
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(screen.getByLabelText(pickerLabel)).toHaveAttribute('multiple');
});
