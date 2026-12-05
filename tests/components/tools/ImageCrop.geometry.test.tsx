import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ImageCrop } from '@/components/tools/image/ImageCrop';
import { installCropCanvas } from '../../fixtures/crop/localCanvas';

const landscape = { name: 'landscape', width: 42, height: 28, tag: 47 };
const portrait = { name: 'portrait', width: 15, height: 25, tag: 193 };
let downloads: ReturnType<typeof installCropCanvas>;

beforeEach(() => {
  downloads = installCropCanvas();
  render(
    <MemoryRouter>
      <ImageCrop />
    </MemoryRouter>
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const button = (name: string) => screen.getByRole('button', { name });
const choose = (name: string) => fireEvent.click(button(name));

async function upload(fixture: typeof landscape) {
  const bytes = readFileSync(`tests/fixtures/crop/${fixture.name}.png`);
  const source = PNG.sync.read(bytes);
  const file = new File([Uint8Array.from(bytes)], `${fixture.name}.png`, { type: 'image/png' });
  fireEvent.change(screen.getByLabelText('Choose files to upload'), { target: { files: [file] } });
  const image = await screen.findByAltText('Crop preview');
  const { width, height } = fixture;
  Object.defineProperties(image, {
    width: { value: width },
    height: { value: height },
    naturalWidth: { value: source.width },
    naturalHeight: { value: source.height },
  });
  const box = new DOMRect(13, 19, width, height);
  const wrapper = image.closest<HTMLElement>('.ReactCrop__child-wrapper')!;
  vi.spyOn(wrapper, 'getBoundingClientRect').mockReturnValue(box);
  vi.spyOn(image, 'getBoundingClientRect').mockReturnValue(box);
  expect(document.querySelector('.ReactCrop__crop-selection')).toBeNull();
  expect(button('Crop Image')).toBeDisabled();
  return { ...fixture, box, wrapper, source };
}

type Preview = Awaited<ReturnType<typeof upload>>;
function drag({ box, wrapper }: Preview, x: number, y: number, endX: number, endY: number) {
  fireEvent.pointerDown(wrapper, { clientX: box.x + x, clientY: box.y + y });
  fireEvent.pointerMove(document, { clientX: box.x + endX, clientY: box.y + endY });
  fireEvent.pointerUp(document, { clientX: box.x + endX, clientY: box.y + endY });
}

function visibleRectangle() {
  const selection = document.querySelector<HTMLElement>('.ReactCrop__crop-selection')!;
  return ['left', 'top', 'width', 'height'].map((property) => {
    const css = selection.style.getPropertyValue(property);
    expect(css).toMatch(/px$/);
    return parseFloat(css);
  });
}

function expectRasterCoordinate(actual: number, ideal: number) {
  // Fractional boundaries may use either adjacent pixel. Integer boundaries must match exactly.
  expect(actual, `floor of ${ideal}`).toBeGreaterThanOrEqual(Math.floor(ideal));
  expect(actual, `ceiling of ${ideal}`).toBeLessThanOrEqual(Math.ceil(ideal));
}

async function checkDownload(id: string, preview: Preview, expectedRect: number[]) {
  const rect = visibleRectangle();
  expect(rect).toEqual(expectedRect);
  const [left, top, width, height] = rect.map(
    (v, i) =>
      v *
      (i % 2 === 0
        ? preview.source.width / preview.box.width
        : preview.source.height / preview.box.height)
  );
  expect(button('Crop Image')).toBeEnabled();
  choose('Crop Image');
  fireEvent.click(await screen.findByRole('button', { name: /^Download\b/ }));
  expect(downloads).toHaveLength(1);
  const { blob, filename } = downloads[0];
  expect(filename).toBe(`${preview.name}_cropped.png`);
  expect(blob.type).toBe('image/png');
  const bytes = Buffer.from(await blob.arrayBuffer());
  const png = PNG.sync.read(bytes);
  const lastX = png.width - 1,
    lastY = png.height - 1;
  const probes = [
    [0, 0],
    [lastX, 0],
    [0, lastY],
    [lastX, lastY],
    [lastX >> 1, lastY >> 1],
  ].map(([x, y]) => {
    const offset = 4 * (y * png.width + x);
    const rgba = Array.from(png.data.subarray(offset, offset + 4));
    const ideal = [left + ((width - 1) * x) / lastX, top + ((height - 1) * y) / lastY];
    return { output: [x, y], rgba, ideal };
  });
  const dir = process.env.CROP_EVIDENCE_DIR;
  if (dir) {
    writeFileSync(join(dir, `${id}.png`), bytes);
    writeFileSync(
      join(dir, `${id}.json`),
      JSON.stringify(
        {
          fixture: preview.name,
          rect,
          sourceRect: [left, top, width, height],
          decodedSize: [png.width, png.height],
          probes,
        },
        null,
        2
      )
    );
  }
  expectRasterCoordinate(png.width, width);
  expectRasterCoordinate(png.height, height);
  for (const {
    rgba: [x, y, tag, alpha],
    ideal,
  } of probes) {
    expectRasterCoordinate(x, ideal[0]);
    expectRasterCoordinate(y, ideal[1]);
    expect([tag, alpha]).toEqual([preview.tag, 255]);
  }
}

it('downloads the first preset without a pointer gesture', async () => {
  const image = await upload(landscape);
  choose('16:9');
  await checkDownload('preset-only', image, [0, 2.1875, 42, 23.625]);
});

it('downloads the new preset rather than the last completed drag', async () => {
  const image = await upload(landscape);
  drag(image, 0, 0, 28, 28);
  expect(visibleRectangle()).toEqual([0, 0, 28, 28]);
  choose('1:1');
  await checkDownload('preset-after-drag', image, [7, 0, 28, 28]);
});

it('downloads a free selection touching the right and bottom edges', async () => {
  const image = await upload(landscape);
  drag(image, 25, 17, 42, 28);
  await checkDownload('free-edge', image, [25, 17, 17, 11]);
});

it('starts a new selection on a portrait image at a different scale', async () => {
  const first = await upload(landscape);
  drag(first, 5, 6, 25, 23);
  expect(visibleRectangle()).toEqual([5, 6, 20, 17]);
  choose('Change Image');
  const next = await upload(portrait);
  choose('1:1');
  await checkDownload('replacement', next, [0, 5, 15, 15]);
});
