import { Buffer } from 'node:buffer';
import { appendFileSync } from 'node:fs';
import { env } from 'node:process';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { VideoCompress } from '@/components/tools/media/VideoCompress';

const mobileScale = "scale=w='min(720,iw)':h='min(720,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2";
const presetOptions = {
  Web: ['-c:v', 'libx264', '-crf', '28', '-preset', 'fast', '-c:a', 'aac', '-b:a', '128k'],
  Mobile: ['-c:v', 'libx264', '-crf', '32', '-preset', 'fast', '-vf', mobileScale, '-c:a', 'aac', '-b:a', '96k'],
  Archive: ['-c:v', 'libx264', '-crf', '23', '-preset', 'slow', '-c:a', 'aac', '-b:a', '192k'],
};

const cases = [
  { preset: 'Web', input: 'dock.take.03.webm', type: 'video/webm', sourceByte: 0x11, inputSize: 100, outputByte: 0xa1, outputSize: 60, filename: 'dock.take.03_compressed.mp4', value: '40%', label: 'Size reduced' },
  { preset: 'Mobile', input: 'portrait.mov', type: 'video/quicktime', sourceByte: 0x22, inputSize: 80, outputByte: 0xb2, outputSize: 100, filename: 'portrait_compressed.mp4', value: '25%', label: 'Size increased' },
  { preset: 'Archive', input: 'cut', type: 'video/mp4', sourceByte: 0x33, inputSize: 120, outputByte: 0xc3, outputSize: 120, filename: 'cut_compressed.mp4', value: '0%', label: 'No size change' },
  { preset: 'Mobile', input: 'small.mp4', type: 'video/mp4', sourceByte: 0x44, inputSize: 900, outputByte: 0xd4, outputSize: 899, filename: 'small_compressed.mp4', value: '<1%', label: 'Size reduced' },
  { preset: 'Web', input: 'wide.mp4', type: 'video/mp4', sourceByte: 0x55, inputSize: 800, outputByte: 0xe5, outputSize: 801, filename: 'wide_compressed.mp4', value: '<1%', label: 'Size increased' },
] as const;

const bytes = (byte: number, size: number) => new Uint8Array(size).fill(byte);
const hex = (data: ArrayBuffer | Uint8Array) => Buffer.from(new Uint8Array(data)).toString('hex');
const requests: { args: string[]; sourceHex: string }[] = [];
const workerFiles = new Map<string, Uint8Array>();

// Keep the result independent of the encoder options so a bad request can still download the right bytes.
vi.mock('@ffmpeg/ffmpeg', () => ({
  FFmpeg: class {
    loaded = false;
    on = vi.fn();
    terminate = vi.fn();

    async load() {
      this.loaded = true;
      return true;
    }

    async writeFile(name: string, data: Uint8Array) {
      if (workerFiles.has(name)) throw new Error(`Duplicate worker path: ${name}`);
      workerFiles.set(name, Uint8Array.from(data));
    }

    async exec(args: string[]) {
      const [inputFlag, inputPath] = args;
      const [overwriteFlag, outputPath] = args.slice(-2);
      const source = workerFiles.get(inputPath);
      if (!this.loaded || !source || inputFlag !== '-i' || overwriteFlag !== '-y' || !outputPath.endsWith('.mp4')) {
        throw new Error(`Invalid worker request: ${JSON.stringify(args)}`);
      }
      const sourceHex = hex(source);
      const fixture = cases.find(row => hex(bytes(row.sourceByte, row.inputSize)) === sourceHex);
      if (!fixture) throw new Error('Unknown input bytes');
      requests.push({ args: [...args], sourceHex });
      workerFiles.set(outputPath, bytes(fixture.outputByte, fixture.outputSize));
      return 0;
    }

    async readFile(name: string) {
      const data = workerFiles.get(name);
      if (!data) throw new Error(`Missing worker output: ${name}`);
      return data;
    }

    async deleteFile(name: string) {
      if (!workerFiles.delete(name)) throw new Error(`Missing worker path: ${name}`);
    }
  },
}));

const picker = 'Choose files to upload';
const download = 'Download Compressed Video';
const button = (name: string | RegExp) => screen.getByRole('button', { name });

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('matches preset requests, downloads, and size feedback across resets', async () => {
  const urls = new Map<string, Blob>();
  const offers: { url: string; filename: string; blob: Blob }[] = [];
  let urlCount = 0;
  vi.mocked(URL.createObjectURL).mockImplementation(blob => {
    if (!(blob instanceof Blob)) throw new Error('Expected a Blob URL');
    const url = `blob:${window.location.origin}/video-replay-${++urlCount}`;
    urls.set(url, blob);
    return url;
  });
  vi.mocked(URL.revokeObjectURL).mockImplementation(url => { urls.delete(url); });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    const blob = urls.get(this.href);
    if (!blob || !this.isConnected || !this.download) throw new Error('Invalid download anchor');
    offers.push({ url: this.href, filename: this.download, blob });
  });
  const fetchAsset = vi.fn(async (url: string) => {
    if (!/^https:\/\/cdn\.jsdelivr\.net\/npm\/@ffmpeg\/core@0\.12\.10\/dist\/esm\/ffmpeg-core\.(js|wasm)$/.test(url)) {
      throw new Error(`Unexpected network request: ${url}`);
    }
    return new Response('engine asset fixture');
  });
  vi.stubGlobal('fetch', fetchAsset);

  render(<MemoryRouter><VideoCompress /></MemoryRouter>);
  expect(fetchAsset).not.toHaveBeenCalled();

  for (const [index, row] of cases.entries()) {
    const key = `${row.preset} / ${row.input}`;
    const source = new File([bytes(row.sourceByte, row.inputSize)], row.input, { type: row.type });
    await act(async () => {
      fireEvent.change(screen.getByLabelText(picker), { target: { files: [source] } });
    });
    const presetButton = button(new RegExp(`^${row.preset}`));
    fireEvent.click(presetButton);
    fireEvent.click(button('Compress Video'));
    fireEvent.click(await screen.findByRole('button', { name: download }));

    expect(requests).toHaveLength(index + 1);
    expect(offers).toHaveLength(index + 1);
    expect(workerFiles.size).toBe(0);
    const request = requests[index];
    const offer = offers[index];
    const outputHex = hex(await offer.blob.arrayBuffer());
    const comparison = screen.getByText(/^\d+ B → \d+ B$/);
    const label = comparison.previousElementSibling?.textContent;
    const value = comparison.previousElementSibling?.previousElementSibling?.textContent;
    const displayedFilename = screen.queryByText(offer.filename)?.textContent;
    const ledger = {
      index, preset: row.preset, presetText: presetButton.textContent,
      input: source.name, inputType: source.type, inputSize: source.size,
      ...request, filename: offer.filename, displayedFilename,
      mimeType: offer.blob.type, outputSize: offer.blob.size, outputHex,
      value, label, comparison: comparison.textContent,
    };
    if (env.VIDEO_REPLAY_LEDGER) appendFileSync(env.VIDEO_REPLAY_LEDGER, `${JSON.stringify(ledger)}\n`);

    expect.soft(request.args.slice(2, -2), `${key}: encoder options`).toEqual(presetOptions[row.preset]);
    expect.soft(request.args[1], `${key}: worker input path`).toMatch(/^input_\d+_\d+\.mp4$/);
    expect.soft(request.args.at(-1), `${key}: worker output path`).toMatch(/^output_\d+_\d+\.mp4$/);
    expect.soft(request.sourceHex, `${key}: input bytes`).toBe(hex(bytes(row.sourceByte, row.inputSize)));
    expect.soft(offer.filename, `${key}: download name`).toBe(row.filename);
    expect.soft(displayedFilename, `${key}: displayed name`).toBe(row.filename);
    expect.soft(offer.blob.type, `${key}: download MIME`).toBe('video/mp4');
    expect.soft(offer.blob.size, `${key}: download size`).toBe(row.outputSize);
    expect.soft(outputHex, `${key}: downloaded bytes`).toBe(hex(bytes(row.outputByte, row.outputSize)));
    expect.soft([value, label], `${key}: size change`).toEqual([row.value, row.label]);
    expect.soft(comparison, `${key}: size comparison`).toHaveTextContent(`${row.inputSize} B → ${row.outputSize} B`);
    if (row.preset === 'Mobile') expect.soft(presetButton, `${key}: Mobile ceiling label`).toHaveTextContent('720 px max per side');
    expect(urls.has(offer.url)).toBe(false);

    fireEvent.click(button('Compress Another Video'));
    expect(screen.getByLabelText(picker)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: download })).not.toBeInTheDocument();
    expect(comparison).not.toBeInTheDocument();
    expect(screen.queryByText(offer.filename)).not.toBeInTheDocument();
  }

  expect(fetchAsset).toHaveBeenCalledTimes(2);
});
