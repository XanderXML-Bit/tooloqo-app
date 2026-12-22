import { appendFileSync, readFileSync } from 'node:fs';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { ImageConvert } from '@/components/tools/image/ImageConvert';
import { ImageResize } from '@/components/tools/image/ImageResize';
import { installResizeCanvas } from '../../testing/resizeCanvas';

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const filename = 'panel.v2_120x80';
const cases = [
  { id: 'orchid', dimensions: '240 × 160', red: 216 },
  { id: 'lagoon', dimensions: '360 × 240', red: 24 },
];

async function record(id: string, stage: string, name: string, blob: Blob) {
  if (!process.env.WORKFLOW_RECEIPTS) return;
  const data = Buffer.from(await blob.arrayBuffer()).toString('base64');
  appendFileSync(process.env.WORKFLOW_RECEIPTS, JSON.stringify({ id, stage, name, mime: blob.type, data }) + '\n');
}

function select(file: File) {
  const input = screen.getByLabelText<HTMLInputElement>('Choose files to upload');
  fireEvent.change(input, { target: { files: [file] } });
  expect(input.files![0]).toBe(file);
  return input.files![0];
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('reopens each resized download and converts the selected file to WebP and JPEG', async () => {
  const downloads = installResizeCanvas();
  const resized: File[] = [];
  const view = render(<MemoryRouter><ImageResize /></MemoryRouter>);

  async function download(id: string, stage: string, ext: string, red: number) {
    fireEvent.click(button(/^Download\s*\(/));
    expect(downloads).toHaveLength(1);
    const { name, blob } = downloads.pop()!;
    expect(name).toBe(`${filename}.${ext}`);
    expect(blob.type).toBe(ext === 'jpg' ? 'image/jpeg' : `image/${ext}`);
    const bytes = await blob.arrayBuffer();
    const image = await loadImage(Buffer.from(bytes));
    expect([image.width, image.height]).toEqual([120, 80]);
    const ctx = createCanvas(120, 80).getContext('2d');
    ctx.drawImage(image, 0, 0);
    expect(Math.abs(ctx.getImageData(20, 20, 1, 1).data[0] - red)).toBeLessThanOrEqual(8);
    await record(id, stage, name, blob);
    return new File([bytes], name, { type: blob.type });
  }

  for (const { id, dimensions, red } of cases) {
    const bytes = readFileSync(`tests/fixtures/workflow/${id}.png`);
    const source = select(new File([Uint8Array.from(bytes)], 'panel.v2.png', { type: 'image/png' }));
    await record(id, 'source', source.name, source);
    await screen.findByText(`Original: ${dimensions}`);
    fireEvent.change(screen.getByLabelText('Width (px)'), { target: { value: '120' } });
    expect(screen.getByLabelText('Height (px)')).toHaveValue(80);
    fireEvent.click(button('Resize Image'));
    await screen.findByText('Resized to 120 × 80');
    resized.push(await download(id, 'resize', 'png', red));
    fireEvent.click(button('Resize More Images'));
  }
  view.unmount();
  render(<MemoryRouter><ImageConvert /></MemoryRouter>);
  for (const [index, { id, red }] of cases.entries()) {
    for (const ext of ['webp', 'jpg']) {
      const picked = select(resized[index]);
      await record(id, `pick-${ext}`, picked.name, picked);
      fireEvent.click(await screen.findByRole('button', { name: new RegExp(`^${ext}`, 'i') }));
      fireEvent.click(button(`Convert to ${ext.toUpperCase()}`));
      await screen.findByText(`Converted to ${ext.toUpperCase()}`);
      await download(id, ext, ext, red);
      fireEvent.click(button('Convert More Images'));
    }
  }
});
