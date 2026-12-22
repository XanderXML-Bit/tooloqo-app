import { appendFileSync, readFileSync } from 'node:fs';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { ImageConvert } from '@/components/tools/image/ImageConvert';
import { installResizeCanvas as installCanvas } from '../../testing/resizeCanvas';

const colors = {
  amber: [[224, 48, 32, 255], [32, 192, 80, 128], [0, 0, 0, 0]],
  cobalt: [[24, 80, 232, 255], [232, 56, 160, 128], [0, 0, 0, 0]],
};
type Fixture = keyof typeof colors;
const backgrounds = [[0, 0, 0], [255, 255, 255]];
const over = (pixel: number[], bg: number[]) => bg.map((c, i) =>
  Math.round((pixel[i] * pixel[3] + c * (255 - pixel[3])) / 255));
const button = (name: RegExp | string) => screen.getByRole('button', { name });

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each(['png', 'webp', 'jpg'] as const)('checks %s download pixels before and after reset', async (ext) => {
  const downloads = installCanvas();
  render(<MemoryRouter><ImageConvert /></MemoryRouter>);
  const mime = ext === 'jpg' ? 'image/jpeg' : `image/${ext}`;
  const limit = ext === 'png' ? 1 : 8;
  const target = ext.toUpperCase();

  async function convert(selection: number, inputs: [Fixture, string][]) {
    const files = inputs.map(([fixture, stem]) => new File([
      Uint8Array.from(readFileSync(`tests/fixtures/convert/${fixture}.png`)),
    ], `${stem}.png`, { type: 'image/png' }));
    fireEvent.change(screen.getByLabelText('Choose files to upload'), { target: { files } });
    fireEvent.click(await screen.findByRole('button', { name: new RegExp(`^${ext}`, 'i') }));
    fireEvent.click(button(`Convert to ${target}`));
    await screen.findByText(`Converted to ${target}`);
    const buttons = screen.getAllByRole('button', { name: /^Download\s*\(/ });
    expect(buttons).toHaveLength(inputs.length);
    for (const [i, [fixture, stem]] of inputs.entries()) {
      fireEvent.click(buttons[i]);
      expect(downloads).toHaveLength(1);
      const { name, blob } = downloads.pop()!;
      const bytes = Buffer.from(await blob.arrayBuffer());
      expect(name).toBe(`${stem}.${ext}`);
      expect(blob.type).toBe(mime);
      const signature = ext === 'webp' ? bytes.toString('ascii', 0, 4) + bytes.toString('ascii', 8, 12)
        : bytes.subarray(0, ext === 'png' ? 8 : 3).toString('hex');
      expect(signature).toBe({ png: '89504e470d0a1a0a', webp: 'RIFFWEBP', jpg: 'ffd8ff' }[ext]);
      const image = await loadImage(bytes);
      expect([image.width, image.height]).toEqual([96, 32]);
      const ctx = createCanvas(96, 32).getContext('2d');
      ctx.drawImage(image, 0, 0);
      for (const [patch, source] of colors[fixture].entries()) {
        const actual = Array.from(ctx.getImageData(16 + patch * 32, 16, 1, 1).data);
        // Canvas serialization composites JPEG onto opaque black before encoding.
        const expected = ext === 'jpg' ? [...over(source, backgrounds[0]), 255] : source;
        expect(actual[3], `${ext} ${fixture} patch ${patch} alpha`).toBe(expected[3]);
        for (const bg of backgrounds) {
          const rgb = over(actual, bg);
          const delta = over(expected, bg).map((c, j) => Math.abs(c - rgb[j]));
          expect(Math.max(...delta), `${ext} ${fixture} patch ${patch} composite`).toBeLessThanOrEqual(limit);
        }
      }
      if (process.env.CONVERT_RECEIPTS) {
        appendFileSync(process.env.CONVERT_RECEIPTS, JSON.stringify({
          selection, fixture, target, name, mime: blob.type, data: bytes.toString('base64'),
        }) + '\n');
      }
    }
  }

  await convert(1, [['amber', 'first'], ['cobalt', 'second']]);
  fireEvent.click(button('Convert More Images'));
  expect(screen.queryByRole('button', { name: /^Download/ })).not.toBeInTheDocument();
  await convert(2, [['cobalt', 'first']]);
});
