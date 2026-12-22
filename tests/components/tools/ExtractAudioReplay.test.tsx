import { Buffer } from 'node:buffer';
import { appendFileSync } from 'node:fs';
import { env } from 'node:process';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { ExtractAudio } from '@/components/tools/media/ExtractAudio';
import { mediaService } from '@/services/mediaService';

const mp3 = { format: 'MP3', ext: 'mp3', mime: 'audio/mpeg', rate: 128,
  source: 'cut', sourceMime: 'video/mp4', input: '1100ff', output: 'a10052ff', name: 'cut.mp3' } as const;
const wav = { format: 'WAV', ext: 'wav', mime: 'audio/wav', rate: null,
  source: 'dock.take.03.webm', sourceMime: 'video/webm', input: '2200ee', output: 'b20062ee', name: 'dock.take.03.wav' } as const;
const aac = { format: 'AAC', ext: 'aac', mime: 'audio/aac', rate: 256,
  source: 'night.take.06.mov', sourceMime: 'video/quicktime', input: '3300dd', output: 'c30072dd', name: 'night.take.06.aac' } as const;
const clips = [mp3, wav, aac] as const;
type Clip = typeof clips[number];
const bytes = (data: string) => Uint8Array.from(Buffer.from(data, 'hex'));
const hex = (data: ArrayBuffer | Uint8Array) => Buffer.from(new Uint8Array(data)).toString('hex');
const workerFiles = new Map<string, Uint8Array>();
const requests: { args: string[]; sourceHex: string; outcome: 'ok' | 'reject' | 'partial' }[] = [];
let nextOutcome: typeof requests[number]['outcome'] = 'ok';
let pendingExec: Promise<void> | undefined;

// Select fixture bytes by source, not by the requested format or bitrate.
vi.mock('@ffmpeg/ffmpeg', () => ({
  FFmpeg: class {
    loaded = false;
    on = vi.fn();
    terminate = vi.fn();

    async load() {
      this.loaded = true;
      return true;
    }

    async writeFile(path: string, data: Uint8Array) {
      if (workerFiles.has(path)) throw new Error(`Duplicate worker path: ${path}`);
      workerFiles.set(path, Uint8Array.from(data));
    }

    async exec(args: string[]) {
      const source = workerFiles.get(args[1]);
      const output = args.at(-1);
      if (!this.loaded || !source || !output) throw new Error('Invalid worker request');
      const sourceHex = hex(source);
      const clip = clips.find(row => row.input === sourceHex);
      if (!clip) throw new Error(`Unknown input bytes: ${sourceHex}`);
      const outcome = nextOutcome;
      nextOutcome = 'ok';
      requests.push({ args: [...args], sourceHex, outcome });
      if (pendingExec) await pendingExec;
      if (outcome === 'reject') throw new Error('Synthetic worker failure');
      workerFiles.set(output, bytes(outcome === 'partial' ? 'de00ad' : clip.output));
      return outcome === 'partial' ? 1 : 0;
    }

    async readFile(path: string) {
      const data = workerFiles.get(path);
      if (!data) throw new Error(`Missing worker output: ${path}`);
      return data;
    }

    async deleteFile(path: string) {
      if (!workerFiles.delete(path)) throw new Error(`Missing worker path: ${path}`);
    }
  },
}));

const picker = 'Choose files to upload';
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const record = (row: object) => {
  if (env.EXTRACT_AUDIO_LEDGER) appendFileSync(env.EXTRACT_AUDIO_LEDGER, `${JSON.stringify(row)}\n`);
};

function mountTool() {
  const urls = new Map<string, Blob>();
  const revoked: string[] = [];
  const offers: { url: string; name: string; blob: Blob }[] = [];
  let sequence = 0;
  vi.mocked(URL.createObjectURL).mockImplementation(blob => {
    if (!(blob instanceof Blob)) throw new Error('Expected a Blob URL');
    const url = `blob:${window.location.origin}/extract-replay-${++sequence}`;
    urls.set(url, blob);
    return url;
  });
  vi.mocked(URL.revokeObjectURL).mockImplementation(url => {
    revoked.push(url);
    urls.delete(url);
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    const blob = urls.get(this.href);
    if (!blob || !this.isConnected) throw new Error('Invalid download anchor');
    offers.push({ url: this.href, name: this.download, blob });
  });
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (!/^https:\/\/cdn\.jsdelivr\.net\/npm\/@ffmpeg\/core@0\.12\.10\/dist\/esm\/ffmpeg-core\.(js|wasm)$/.test(url)) {
      throw new Error(`Unexpected network request: ${url}`);
    }
    return new Response('engine asset fixture');
  }));
  const createElement = document.createElement.bind(document);
  vi.spyOn(document, 'createElement').mockImplementation((tag, options) => {
    const element = createElement(tag, options);
    if (element instanceof HTMLVideoElement) {
      Object.defineProperty(element, 'duration', { value: 65 });
      queueMicrotask(() => element.dispatchEvent(new Event('loadedmetadata')));
    }
    return element;
  });
  const view = render(<MemoryRouter><ExtractAudio /></MemoryRouter>);
  return { ...view, urls, revoked, offers, created: () => sequence };
}

type Panel = ReturnType<typeof mountTool>;

async function selectClip(clip: Clip) {
  const file = new File([bytes(clip.input)], clip.source, { type: clip.sourceMime });
  await act(async () => fireEvent.change(screen.getByLabelText(picker), { target: { files: [file] } }));
  expect(screen.getByText(clip.source)).toBeInTheDocument();
  expect(screen.getByText(/1:05/)).toBeInTheDocument();
  fireEvent.click(button(new RegExp(`^${clip.format}`)));
  if (clip.rate === null) {
    expect(screen.queryByRole('button', { name: /kbps/ })).not.toBeInTheDocument();
  } else {
    expect(screen.getAllByRole('button', { name: /kbps/ })).toHaveLength(4);
    fireEvent.click(button(new RegExp(`^${clip.rate} kbps`)));
  }
}

async function verifyResult(panel: Panel, clip: Clip, requestIndex: number, flow: string) {
  const download = await screen.findByRole('button', { name: `Download ${clip.format}` });
  const preview = panel.container.querySelector('audio[controls]');
  const previewUrl = preview?.getAttribute('src');
  const previewBlob = panel.urls.get(previewUrl ?? '');
  const previewHex = previewBlob && hex(await previewBlob.arrayBuffer());
  const oldOfferCount = panel.offers.length;
  fireEvent.click(download);
  expect(panel.offers).toHaveLength(oldOfferCount + 1);
  const offer = panel.offers[oldOfferCount];
  const downloadHex = hex(await offer.blob.arrayBuffer());
  expect(requests).toHaveLength(requestIndex + 1);
  const request = requests[requestIndex];
  record({ flow, source: clip.source, sourceMime: clip.sourceMime, requestedFormat: clip.format,
    selectedBitrate: clip.rate, request, preview: { url: previewUrl, mime: previewBlob?.type, hex: previewHex },
    download: { url: offer.url, mime: offer.blob.type, name: offer.name, hex: downloadHex },
    displayedName: screen.queryByText(clip.name)?.textContent, liveUrls: [...panel.urls.keys()], revoked: [...panel.revoked] });

  const key = `${clip.format} / ${clip.source}`;
  const bitrate = clip.rate === null ? [] : ['-b:a', `${clip.rate}k`];
  expect.soft(request.sourceHex, `${key}: source bytes`).toBe(clip.input);
  expect.soft(request.outcome).toBe('ok');
  expect.soft(request.args[1]).toMatch(/^input_\d+_\d+\.mp4$/);
  expect.soft(request.args.slice(0, -1), `${key}: audio-only args and bitrate`).toEqual([
    '-i', request.args[1], '-vn', ...bitrate, '-y',
  ]);
  expect.soft(request.args.at(-1), `${key}: worker output format`).toMatch(new RegExp(`^output_\\d+_\\d+\\.${clip.ext}$`));
  expect.soft(previewHex, `${key}: preview bytes`).toBe(clip.output);
  expect.soft(previewBlob?.type, `${key}: preview MIME`).toBe(clip.mime);
  expect.soft(downloadHex, `${key}: download bytes`).toBe(clip.output);
  expect.soft(offer.blob.type, `${key}: download MIME`).toBe(clip.mime);
  expect.soft(offer.name, `${key}: download name`).toBe(clip.name);
  expect.soft(screen.queryByText(clip.name), `${key}: displayed name`).toBeInTheDocument();
  expect.soft(offer.url).not.toBe(previewUrl);
  expect.soft(panel.urls.has(offer.url)).toBe(false);
  expect.soft(panel.urls.has(previewUrl ?? '')).toBe(true);
  expect(workerFiles.size).toBe(0);
}

function verifyNoUrls(panel: Panel, flow: string) {
  record({ flow, liveUrls: [...panel.urls.keys()], revoked: [...panel.revoked], created: panel.created() });
  expect.soft([...panel.urls.keys()], `${flow}: live URLs`).toEqual([]);
  expect.soft(new Set(panel.revoked).size, `${flow}: unique revocations`).toBe(panel.created());
  expect.soft(panel.revoked.length, `${flow}: total revocations`).toBe(panel.created());
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  requests.length = 0;
  workerFiles.clear();
  nextOutcome = 'ok';
  pendingExec = undefined;
});

it('matches preview and download across MP3, WAV, and AAC replacements', async () => {
  const engineWasLoaded = mediaService.isFFmpegLoaded();
  const panel = mountTool();
  expect(fetch).not.toHaveBeenCalled();
  for (const [index, clip] of clips.entries()) {
    await selectClip(clip);
    fireEvent.click(button('Extract Audio'));
    await verifyResult(panel, clip, index, 'replacement');
    if (clip !== aac) {
      fireEvent.click(button('Extract From Another Video'));
      expect(screen.getByLabelText(picker)).toBeInTheDocument();
      expect(panel.container.querySelector('audio')).toBeNull();
      expect(screen.queryByRole('button', { name: /^Download / })).not.toBeInTheDocument();
      verifyNoUrls(panel, `${clip.format} reset`);
    }
  }
  expect(fetch).toHaveBeenCalledTimes(engineWasLoaded ? 0 : 2);
  panel.unmount();
  verifyNoUrls(panel, 'AAC unmount');
});

it('retries a failed extraction with the same file, format, and bitrate', async () => {
  const panel = mountTool();
  await selectClip(aac);
  nextOutcome = 'reject';
  fireEvent.click(button('Extract Audio'));
  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('Audio extraction failed: Synthetic worker failure');
  record({ flow: 'failed attempt', source: aac.source, requestedFormat: aac.format,
    selectedBitrate: aac.rate, request: requests[0], liveUrls: [...panel.urls.keys()], offers: panel.offers.length });
  expect(panel.container.querySelector('audio')).toBeNull();
  expect(screen.queryByRole('button', { name: /^Download / })).not.toBeInTheDocument();
  expect(panel.offers).toHaveLength(0);
  expect(workerFiles.size).toBe(0);
  fireEvent.click(button('Try Again'));
  expect(screen.queryByLabelText(picker), 'retry keeps the selected file').toBeNull();
  await verifyResult(panel, aac, 1, 'retry');
  expect(requests[1].sourceHex).toBe(requests[0].sourceHex);
  expect(requests[1].args.slice(2, -1)).toEqual(requests[0].args.slice(2, -1));
  expect(requests[1].args[1]).not.toBe(requests[0].args[1]);
  expect(requests[1].args.at(-1)).not.toBe(requests[0].args.at(-1));
  expect(alert).not.toBeInTheDocument();
  panel.unmount();
  verifyNoUrls(panel, 'retry unmount');
});

it('does not offer partial bytes after a nonzero worker exit', async () => {
  const panel = mountTool();
  await selectClip(mp3);
  nextOutcome = 'partial';
  fireEvent.click(button('Extract Audio'));
  await screen.findByRole('button', { name: /^(Extract Audio|Download MP3)$/ });
  record({ flow: 'nonzero exit', request: requests[0], alert: screen.queryByRole('alert')?.textContent,
    previewUrl: panel.container.querySelector('audio')?.getAttribute('src'),
    downloadVisible: Boolean(screen.queryByRole('button', { name: /^Download / })) });
  expect(requests[0].outcome).toBe('partial');
  expect(screen.queryByRole('alert')?.textContent ?? '', 'report the nonzero exit').toContain('exit code 1');
  expect(panel.container.querySelector('audio')).toBeNull();
  expect(screen.queryByRole('button', { name: /^Download / })).not.toBeInTheDocument();
  expect(workerFiles.size).toBe(0);
  panel.unmount();
  verifyNoUrls(panel, 'failure unmount');
});

it('does not create a preview after unmounting a running extraction', async () => {
  const panel = mountTool();
  await selectClip(wav);
  let settle!: () => void;
  pendingExec = new Promise<void>(resolve => { settle = resolve; });
  fireEvent.click(button('Extract Audio'));
  await waitFor(() => expect(requests).toHaveLength(1));
  expect(workerFiles.size).toBe(1);
  const createdAtUnmount = panel.created();
  panel.unmount();
  verifyNoUrls(panel, 'pending unmount');

  await act(async () => settle());
  expect(workerFiles.size).toBe(0);
  record({ flow: 'late settlement', request: requests[0], createdAtUnmount });
  verifyNoUrls(panel, 'after late settlement');
  expect(panel.created(), 'no preview URL after unmount').toBe(createdAtUnmount);
});
