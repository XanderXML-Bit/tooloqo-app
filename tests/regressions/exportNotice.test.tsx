/**
 * The download notice appears where image downloads were measured to drop
 * camera metadata and apply rotation (Resize, Crop, Convert, Rotate, and Compress
 * since agents:t_2fc3ef44 turned off its EXIF copy).
 * Fixtures are the synthetic files from agents:t_817d8e17: tagged.jpg carries
 * EXIF orientation 6 and planted EXIF, XMP and comment markers; untagged.jpg
 * carries none; turned.png is the PNG download made from tagged.jpg.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { useEffect, type ReactNode } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { PercentCrop, PixelCrop } from 'react-image-crop';
import { ImageCompress } from '@/components/tools/image/ImageCompress';
import { ImageConvert } from '@/components/tools/image/ImageConvert';
import { ImageCrop } from '@/components/tools/image/ImageCrop';
import { ImageResize } from '@/components/tools/image/ImageResize';
import { ImageRotate } from '@/components/tools/image/ImageRotate';

vi.mock('@/stores/adStore', () => ({
  useAdStore: vi.fn((selector: (state: { isAdFree: () => boolean }) => boolean) =>
    selector({ isAdFree: () => true })
  ),
}));

// jsdom cannot decode images, so the service returns a stand-in blob of the output type.
vi.mock('@/services/imageService', () => {
  const out = (type: string) => Promise.resolve(new Blob(['x'], { type }));
  const jpegOrPng = (blob: Blob) => (blob.type === 'image/png' ? 'image/png' : 'image/jpeg');
  const formats: Record<string, string> = {
    jpg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
  };
  return {
    imageService: {
      getDimensions: vi.fn(() => Promise.resolve({ width: 320, height: 240 })),
      resize: vi.fn((blob: Blob) => out(jpegOrPng(blob))),
      crop: vi.fn((blob: Blob) => out(jpegOrPng(blob))),
      convert: vi.fn((_blob: Blob, options: { format: string }) => out(formats[options.format])),
      compress: vi.fn((blob: Blob) => out(blob.type)),
      rotate: vi.fn((blob: Blob) => out(jpegOrPng(blob))),
      generateThumbnail: vi.fn(() => Promise.resolve('data:image/png;base64,')),
    },
  };
});

// Report a 160 x 160 selection when the crop area mounts.
vi.mock('react-image-crop', () => {
  const pixelCrop: PixelCrop = { unit: 'px', x: 24, y: 24, width: 160, height: 160 };
  const percentCrop: PercentCrop = { unit: '%', x: 7.5, y: 10, width: 50, height: (160 / 240) * 100 };
  return {
    default: function MockReactCrop({
      children,
      onChange,
    }: {
      children: ReactNode;
      onChange: (pixelCrop: PixelCrop, percentCrop: PercentCrop) => void;
    }) {
      useEffect(() => {
        onChange(pixelCrop, percentCrop);
      }, [onChange]);
      return <div>{children}</div>;
    },
  };
});

const FIXTURES = join(__dirname, '../fixtures/export-notice');
const fixture = (name: string, type: string) =>
  new File([readFileSync(join(FIXTURES, name))], name, { type });
const taggedJpeg = () => fixture('tagged.jpg', 'image/jpeg');
const untaggedJpeg = () => fixture('untagged.jpg', 'image/jpeg');
const png = () => fixture('turned.png', 'image/png');

const NOTICE = 'export-metadata-notice';
const SAME_FORMAT = /Converting a JPG to JPG saves it again/;

function renderTool(Tool: () => ReactNode) {
  return render(
    <MemoryRouter>
      <Tool />
    </MemoryRouter>
  );
}

async function upload(...files: File[]) {
  fireEvent.change(screen.getByLabelText('Choose files to upload'), { target: { files } });
}

async function clickWhenReady(name: string | RegExp) {
  const button = await screen.findByRole('button', { name });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
}

async function download() {
  return screen.findAllByRole('button', { name: /^Download/ });
}

describe('image download notice', () => {
  it('fixtures are the t_817d8e17 synthetic files', () => {
    const sha = (name: string) =>
      createHash('sha256').update(readFileSync(join(FIXTURES, name))).digest('hex');
    expect(sha('tagged.jpg')).toBe(
      '44dadb3b8a6f19d6045b6b7faecc1ca007d288d9e577181b9f8374c182fc40ed'
    );
    expect(sha('untagged.jpg')).toBe(
      'd1a1cdb6872a5cd2216f9bb188f0dd6799207d6a9492b7e9ffd10102751ed403'
    );
    expect(sha('turned.png')).toBe(
      '9549e5768aeae13bfcf2633e74bd5bcab318a1c08e112f9c59c6e3dfc75ffa9a'
    );
  });

  it('Resize shows the notice with the download, not before', async () => {
    renderTool(ImageResize);
    await upload(taggedJpeg());
    await screen.findByRole('button', { name: 'Resize Image' });
    expect(screen.queryByTestId(NOTICE)).toBeNull();
    await clickWhenReady('Resize Image');
    await download();
    const notice = screen.getByTestId(NOTICE);
    expect(notice).toHaveTextContent(/doesn't keep the original photo's details/);
    expect(notice).toHaveTextContent(/location, camera or date/);
    expect(notice).toHaveTextContent(/rotation is now\s+built into the image/);
    expect(notice).not.toHaveTextContent(SAME_FORMAT);
  });

  it('Crop shows the notice with the download, not before', async () => {
    renderTool(ImageCrop);
    await upload(taggedJpeg());
    await screen.findByRole('button', { name: 'Crop Image' });
    expect(screen.queryByTestId(NOTICE)).toBeNull();
    await clickWhenReady('Crop Image');
    await download();
    expect(screen.getByTestId(NOTICE)).toHaveTextContent(/location, camera or date/);
    expect(screen.getByTestId(NOTICE)).not.toHaveTextContent(SAME_FORMAT);
  });

  it('Convert JPG to JPG adds the re-encode sentence', async () => {
    renderTool(ImageConvert);
    await upload(taggedJpeg());
    await screen.findByRole('button', { name: 'Convert to JPG' });
    expect(screen.queryByTestId(NOTICE)).toBeNull();
    await clickWhenReady('Convert to JPG');
    await download();
    expect(screen.getByText('Converted to JPG')).toBeInTheDocument();
    const notice = screen.getByTestId(NOTICE);
    expect(notice).toHaveTextContent(/location, camera or date/);
    expect(notice).toHaveTextContent(
      'Converting a JPG to JPG saves it again at the quality you chose.'
    );
  });

  it('Convert JPG to JPG says so when only one of several inputs is a JPEG', async () => {
    renderTool(ImageConvert);
    await upload(png(), untaggedJpeg());
    await clickWhenReady('Convert to JPG');
    await download();
    expect(screen.getByTestId(NOTICE)).toHaveTextContent(SAME_FORMAT);
  });

  it.each([
    ['PNG', /^PNG/],
    ['WEBP', /^WebP/],
  ])('Convert JPG to %s shows the notice without the re-encode sentence', async (format, choice) => {
    renderTool(ImageConvert);
    await upload(taggedJpeg());
    await clickWhenReady(choice);
    await clickWhenReady(`Convert to ${format}`);
    await download();
    const notice = screen.getByTestId(NOTICE);
    expect(notice).toHaveTextContent(/location, camera or date/);
    expect(notice).not.toHaveTextContent(SAME_FORMAT);
  });

  it('Convert PNG to JPG shows the notice without the re-encode sentence', async () => {
    renderTool(ImageConvert);
    await upload(png());
    await clickWhenReady('Convert to JPG');
    await download();
    expect(screen.getByTestId(NOTICE)).not.toHaveTextContent(SAME_FORMAT);
  });

  it('Compress shows the notice with the download, not before', async () => {
    renderTool(ImageCompress);
    await upload(taggedJpeg());
    await screen.findByRole('button', { name: 'Compress Image' });
    expect(screen.queryByTestId(NOTICE)).toBeNull();
    await clickWhenReady('Compress Image');
    await download();
    expect(screen.getAllByTestId(NOTICE)).toHaveLength(1);
    expect(screen.getByTestId(NOTICE)).toHaveTextContent(/location, camera or date/);
    expect(screen.getByTestId(NOTICE)).not.toHaveTextContent(SAME_FORMAT);
  });

  it('Rotate shows the notice with the download, not before', async () => {
    renderTool(ImageRotate);
    await upload(taggedJpeg());
    await screen.findByRole('button', { name: 'Apply Changes' });
    expect(screen.queryByTestId(NOTICE)).toBeNull();
    await clickWhenReady('90°');
    await clickWhenReady('Apply Changes');
    await download();
    expect(screen.getByTestId(NOTICE)).toHaveTextContent(/location, camera or date/);
    expect(screen.getByTestId(NOTICE)).not.toHaveTextContent(SAME_FORMAT);
  });
});
