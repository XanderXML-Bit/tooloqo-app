import { readFileSync } from 'node:fs';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { ImageResize } from '@/components/tools/image/ImageResize';
import { installResizeCanvas } from '../../testing/resizeCanvas';

const wide = { disk: 'wide.v1.PNG', name: 'wide.v1.PNG', mime: 'image/png', suffix: 'PNG' };
const tall = { disk: 'tall.JPEG', name: 'tall.JPEG', mime: 'image/jpeg', suffix: 'JPEG' };
const tile = { disk: 'tile.webp', name: 'tile.webp', mime: 'image/webp', suffix: 'jpg' };
const replacement = { ...tile, disk: 'replacement.webp' };

async function decode(bytes: Buffer) {
  const image = await loadImage(bytes);
  const { width, height } = image;
  const ctx = createCanvas(width, height).getContext('2d');
  ctx.drawImage(image, 0, 0);
  const rgb = [0.25, 0.75].flatMap((x) => Array.from(ctx.getImageData(
    Math.floor(width * x), Math.floor(height / 2), 1, 1
  ).data.slice(0, 3)));
  return { width, height, rgb };
}

async function pick(specs: typeof tile[]) {
  const inputs = await Promise.all(specs.map(async (spec) => {
    const bytes = readFileSync(`tests/fixtures/resize/${spec.disk}`);
    return { ...spec, ...await decode(bytes), file: new File([Uint8Array.from(bytes)], spec.name, { type: spec.mime }) };
  }));
  fireEvent.change(screen.getByLabelText('Choose files to upload'), { target: { files: inputs.map((input) => input.file) } });
  await screen.findByText(`Original: ${inputs[0].width} × ${inputs[0].height}`);
  return inputs;
}

const button = (name: string | RegExp) => screen.getByRole('button', { name });

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('matches each displayed result and download to its selected image across resets', async () => {
  const downloads = installResizeCanvas();
  render(<MemoryRouter><ImageResize /></MemoryRouter>);

  async function check(inputs: Awaited<ReturnType<typeof pick>>, w: number, h: number, linked: boolean) {
    expect(screen.getByLabelText('Width (px)')).toHaveValue(w);
    expect(screen.getByLabelText('Height (px)')).toHaveValue(h);
    expect(button(linked ? 'Linked' : 'Free')).toHaveAttribute('aria-pressed', String(linked));
    const sizes = inputs.map(({ width, height }) => {
      const scale = Math.min(w / width, h / height);
      return linked ? [Math.round(width * scale), Math.round(height * scale)] : [w, h];
    });
    const summary = new Set(sizes.map(String)).size === 1
      ? `Resized to ${sizes[0].join(' × ')}` : `Resized to fit within ${w} × ${h}`;
    fireEvent.click(button(inputs.length === 1 ? 'Resize Image' : `Resize ${inputs.length} Images`));
    await screen.findByText(summary);
    expect(screen.getByText(`${inputs.length} image${inputs.length === 1 ? '' : 's'} ready`)).toBeInTheDocument();
    const buttons = screen.getAllByRole('button', { name: /^Download\s*\(/ });
    expect(buttons).toHaveLength(inputs.length);
    downloads.length = 0;
    buttons.forEach((b) => fireEvent.click(b));
    expect(downloads).toHaveLength(inputs.length);
    if (inputs.length > 1) {
      fireEvent.click(button(/^Download All/));
      await waitFor(() => expect(downloads).toHaveLength(2 * inputs.length));
    }

    for (const [index, { blob, name }] of downloads.entries()) {
      const i = index % inputs.length;
      const input = inputs[i];
      const [width, height] = sizes[i];
      const expectedName = `${input.name.slice(0, input.name.lastIndexOf('.'))}_${width}x${height}.${input.suffix}`;
      const bytes = Buffer.from(await blob.arrayBuffer());
      const image = await decode(bytes);
      const png = input.mime === 'image/png';
      expect(bytes.subarray(0, png ? 8 : 3).toString('hex')).toBe(png ? '89504e470d0a1a0a' : 'ffd8ff');
      expect(blob.type).toBe(png ? 'image/png' : 'image/jpeg');
      expect([image.width, image.height]).toEqual([width, height]);
      expect(Math.max(...image.rgb.map((v, j) => Math.abs(v - input.rgb[j]))), `interior pixels: ${input.disk}`).toBeLessThanOrEqual(10);
      expect(name, `download name: ${input.disk}`).toBe(expectedName);
      const row = within(buttons[i].parentElement!.parentElement!);
      expect(row.getByRole('img')).toHaveAttribute('alt', expectedName);
      expect(row.getByText(expectedName)).toBeInTheDocument();
    }
  }

  const first = await pick([wide, tall, tile]);
  fireEvent.click(button('Instagram Landscape'));
  await check(first, 1080, 608, true);

  fireEvent.click(button('Resize More Images'));
  const second = await pick([replacement, wide, tall]);
  fireEvent.click(button('Linked'));
  fireEvent.change(screen.getByLabelText('Width (px)'), { target: { value: '47' } });
  fireEvent.change(screen.getByLabelText('Height (px)'), { target: { value: '29' } });
  await check(second, 47, 29, false);

  fireEvent.click(button('Resize More Images'));
  const third = await pick([{ ...tall, name: 'last.jpg', suffix: 'jpg' }]);
  fireEvent.click(button('Free'));
  fireEvent.change(screen.getByLabelText('Height (px)'), { target: { value: '41' } });
  await check(third, Math.round(41 * third[0].width / third[0].height), 41, true);
});
