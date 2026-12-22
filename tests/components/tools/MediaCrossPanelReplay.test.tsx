import { Buffer } from 'node:buffer';
import { writeFileSync } from 'node:fs';
import { env } from 'node:process';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { ToastContainer } from '@/components/common/Toast';
import { ExtractAudio } from '@/components/tools/media/ExtractAudio';
import { VideoCompress } from '@/components/tools/media/VideoCompress';

const bytes = (hex: string) => Uint8Array.from(Buffer.from(hex, 'hex'));
const hex = (data: Uint8Array | ArrayBuffer) => Buffer.from(new Uint8Array(data)).toString('hex');
const fixtures = {
  '1100fe': { output: 'aa0011fe', exit: 0 },
  '2200fd0022': { output: 'bb0022fd', exit: 0 },
  '3300fc003300': { output: 'ee0033fc', exit: 9 },
  '3300fc003300-retry': { output: 'cc0033fc', exit: 0 },
};
const events: { action: string; path: string; hex: string }[] = [];
const files = new Map<string, Uint8Array>();
const requests: { args: string[]; input: string; output: string; exit: number; settle: () => void }[] = [];
const lifecycle: string[] = [];

vi.mock('@ffmpeg/ffmpeg', () => ({
  FFmpeg: class {
    loaded = false;
    on = vi.fn();
    constructor() { lifecycle.push('construct'); }
    terminate() { lifecycle.push('terminate'); }
    async load() { this.loaded = true; lifecycle.push('load'); return true; }
    async writeFile(path: string, data: Uint8Array) {
      if (files.has(path)) throw new Error(`Duplicate worker path: ${path}`);
      files.set(path, Uint8Array.from(data));
      events.push({ action: 'write', path, hex: hex(data) });
    }
    async exec(args: string[]) {
      const source = files.get(args[1]);
      if (!source || !this.loaded) throw new Error('Invalid worker request');
      const input = hex(source);
      const key = requests.some(req => req.input === input) ? `${input}-retry` : input;
      const fixture = fixtures[key as keyof typeof fixtures];
      if (!fixture) throw new Error(`Unknown input: ${input}`);
      await new Promise<void>(settle => requests.push({ args: [...args], input, ...fixture, settle }));
      const path = args[args.length - 1];
      files.set(path, bytes(fixture.output));
      events.push({ action: 'produce', path, hex: fixture.output });
      return fixture.exit;
    }
    async readFile(path: string) {
      const data = files.get(path);
      if (!data) throw new Error(`Missing worker output: ${path}`);
      events.push({ action: 'read', path, hex: hex(data) });
      return data;
    }
    async deleteFile(path: string) {
      const data = files.get(path);
      if (!data) throw new Error(`Missing worker path: ${path}`);
      files.delete(path);
      events.push({ action: 'delete', path, hex: hex(data) });
    }
  },
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const downloadButton = /^Download /;

it('keeps retired extraction, Mobile compression, and WAV retry results separate', async () => {
  const blobs = new Map<string, Blob>();
  const live = new Set<string>();
  const urls: { phase: string; action: string; url: string }[] = [];
  const offers: { phase: string; url: string; name: string }[] = [];
  const snapshots: object[] = [];
  let phase = 'retired';
  const fetchAsset = vi.fn(async (url: string) => {
    if (!/^https:\/\/cdn\.jsdelivr\.net\/npm\/@ffmpeg\/core@0\.12\.10\/dist\/esm\/ffmpeg-core\.(js|wasm)$/.test(url)) {
      throw new Error(`Unexpected network request: ${url}`);
    }
    return new Response('engine asset fixture');
  });
  vi.stubGlobal('fetch', fetchAsset);
  vi.mocked(URL.createObjectURL).mockImplementation(blob => {
    if (!(blob instanceof Blob)) throw new Error('Expected a Blob URL');
    const url = `blob:${window.location.origin}/cross-panel-${blobs.size + 1}`;
    blobs.set(url, blob);
    live.add(url);
    urls.push({ phase, action: 'create', url });
    return url;
  });
  vi.mocked(URL.revokeObjectURL).mockImplementation(url => {
    if (!live.delete(url)) throw new Error(`Invalid URL revocation: ${url}`);
    urls.push({ phase, action: 'revoke', url });
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    if (!live.has(this.href) || !this.isConnected || !this.download) throw new Error('Invalid download anchor');
    offers.push({ phase, url: this.href, name: this.download });
  });
  const createElement = document.createElement.bind(document);
  vi.spyOn(document, 'createElement').mockImplementation((tag, options) => {
    const element = createElement(tag, options);
    if (element instanceof HTMLVideoElement) {
      Object.defineProperty(element, 'duration', { value: 65 });
      queueMicrotask(() => element.dispatchEvent(new Event('loadedmetadata')));
    }
    return element;
  });

  const view = render(<MemoryRouter initialEntries={['/media/extract-audio']}>
    <nav><Link to="/media/extract-audio">Open extraction</Link><Link to="/media/video-compress">Open compression</Link></nav>
    <div data-testid="notices"><ToastContainer /></div>
    <Routes>
      <Route path="/media/extract-audio" element={<ExtractAudio />} />
      <Route path="/media/video-compress" element={<VideoCompress />} />
    </Routes>
  </MemoryRouter>);
  const notices = () => within(screen.getByTestId('notices')).queryAllByRole('alert').map(node => node.textContent);
  const snapshot = () => {
    const row = { phase, notices: notices(), liveUrls: [...live], files: [...files.keys()], offers: offers.length,
      downloadVisible: Boolean(screen.queryByRole('button', { name: downloadButton })) };
    snapshots.push(row);
    return row;
  };
  const select = async (name: string, marker: string) => {
    const file = new File([bytes(marker)], name, { type: 'video/mp4' });
    await act(async () => fireEvent.change(screen.getByLabelText('Choose files to upload'), { target: { files: [file] } }));
    expect(screen.getByText(name)).toBeInTheDocument();
  };
  const start = async (name: string, count: number) => {
    fireEvent.click(button(name));
    await waitFor(() => expect(requests).toHaveLength(count));
  };
  const settle = async (index: number) => { await act(async () => requests[index].settle()); };

  await select('retired.mp4', '1100fe');
  fireEvent.click(button(/^WAV/));
  expect(screen.queryByRole('button', { name: /kbps/ })).toBeNull();
  await start('Extract Audio', 1);
  expect(snapshot()).toMatchObject({ notices: [], offers: 0, downloadVisible: false });

  phase = 'mobile';
  fireEvent.click(screen.getByRole('link', { name: 'Open compression' }));
  await select('portrait.mp4', '2200fd0022');
  const mobile = button(/^Mobile/);
  expect(mobile).toHaveTextContent('720 px max per side');
  fireEvent.click(mobile);
  await start('Compress Video', 2);
  expect([...files.keys()]).toEqual(requests.map(req => req.args[1]));
  expect(live.size).toBe(0);
  phase = 'late';
  await settle(0);
  const late = snapshot();
  expect(late).toMatchObject({ notices: [], liveUrls: [], offers: 0, downloadVisible: false, files: [requests[1].args[1]] });
  expect(urls.filter(row => row.phase === 'late')).toEqual([]);

  phase = 'mobile-result';
  await settle(1);
  fireEvent.click(button('Download Compressed Video'));
  const video = snapshot();
  expect(video).toMatchObject({ notices: ['Video compressed successfully'], liveUrls: [], offers: 1, files: [] });

  phase = 'failed';
  fireEvent.click(screen.getByRole('link', { name: 'Open extraction' }));
  await select('second.take.mp4', '3300fc003300');
  fireEvent.click(button(/^WAV/));
  expect(screen.queryByRole('button', { name: /kbps/ })).toBeNull();
  await start('Extract Audio', 3);
  await settle(2);
  const failed = snapshot();
  expect(failed).toMatchObject({ notices: ['Video compressed successfully', 'Audio extraction failed: FFmpeg exit code 9'],
    offers: 1, files: [], downloadVisible: false });
  expect(view.container.querySelector('audio[controls]')).toBeNull();
  expect(failed.liveUrls).toHaveLength(1);

  phase = 'retry';
  await start('Try Again', 4);
  await settle(3);
  const previewUrl = view.container.querySelector('audio[controls]')?.getAttribute('src') ?? '';
  expect(live.has(previewUrl)).toBe(true);
  fireEvent.click(button('Download WAV'));
  expect(snapshot()).toMatchObject({ notices: [...failed.notices, 'Audio extracted successfully'], offers: 2, files: [] });
  phase = 'leave';
  view.unmount();
  expect(live.size).toBe(0);
  expect(files.size).toBe(0);
  expect(lifecycle).toEqual(['construct', 'load']);
  expect(fetchAsset).toHaveBeenCalledTimes(2);

  const describeBlob = async (url: string) => {
    const blob = blobs.get(url)!;
    return { mime: blob.type, hex: hex(await blob.arrayBuffer()) };
  };
  const outputOffers = await Promise.all(offers.map(async offer => ({ ...offer, ...await describeBlob(offer.url) })));
  const preview = { url: previewUrl, ...await describeBlob(previewUrl) };
  const urlLedger = await Promise.all(urls.map(async row => ({ ...row, ...await describeBlob(row.url) })));
  const requestLedger = requests.map(({ args, input, output, exit }) => ({ args, input, output, exit }));
  if (env.MEDIA_CROSS_LEDGER) {
    writeFileSync(env.MEDIA_CROSS_LEDGER, JSON.stringify({ requests: requestLedger, lifecycle, events, snapshots,
      urls: urlLedger, offers: outputOffers, preview }, null, 2) + '\n');
  }

  const tempPaths = requests.flatMap(req => [req.args[1], req.args[req.args.length - 1]]);
  expect(new Set(tempPaths).size).toBe(8);
  for (const [index, req] of requests.entries()) {
    const input = req.args[1];
    const output = req.args[req.args.length - 1];
    expect(events.filter(event => event.path === input)).toEqual([
      { action: 'write', path: input, hex: req.input }, { action: 'delete', path: input, hex: req.input },
    ]);
    expect(events.filter(event => event.path === output)).toEqual([
      { action: 'produce', path: output, hex: req.output },
      ...(index === 2 ? [] : [{ action: 'read', path: output, hex: req.output }]),
      { action: 'delete', path: output, hex: req.output },
    ]);
  }
  const scale = "scale=w='min(720,iw)':h='min(720,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2";
  expect(requests[1].args.slice(2, -1), 'Mobile two-axis ceiling').toEqual([
    '-c:v', 'libx264', '-crf', '32', '-preset', 'fast', '-vf', scale, '-c:a', 'aac', '-b:a', '96k', '-y',
  ]);
  for (const index of [0, 2, 3]) {
    expect(requests[index].args.slice(2, -1), 'WAV omits bitrate').toEqual(['-vn', '-y']);
    expect(requests[index].args.at(-1)).toMatch(/\.wav$/);
  }
  expect(outputOffers.map(({ name, mime, hex }) => [name, mime, hex]), 'download operation identity').toEqual([
    ['portrait_compressed.mp4', 'video/mp4', 'bb0022fd'], ['second.take.wav', 'audio/wav', 'cc0033fc'],
  ]);
  expect(preview).toMatchObject({ mime: 'audio/wav', hex: 'cc0033fc' });
});
