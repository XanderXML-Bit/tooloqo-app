import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { VideoToGif } from '@/components/tools/media/VideoToGif';

// Prebuilt one-pixel GIFs with distinct palettes and equal byte lengths.
const redGif = '47494638396101000100800000ff00000000002c00000000010001000002024401003b';
const blueGif = '474946383961010001008000000000ff0000002c00000000010001000002024401003b';
const asHex = (bytes: ArrayBuffer | Uint8Array) => Buffer.from(
  bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
).toString('hex');

const encoder = vi.hoisted(() => ({
  writes: new Map<string, Uint8Array>(),
  commands: [] as string[][],
  reads: [] as string[],
  response: new Uint8Array(),
}));

vi.mock('@ffmpeg/ffmpeg', () => ({
  FFmpeg: class {
    loaded = false;
    on() { /* No progress events in this replay. */ }
    async load() { this.loaded = true; }
    async writeFile(name: string, bytes: Uint8Array) { encoder.writes.set(name, bytes); }
    async exec(args: string[]) { encoder.commands.push(args); return 0; }
    async readFile(name: string) { encoder.reads.push(name); return encoder.response; }
    async deleteFile() { return true; }
  },
}));

vi.mock('@ffmpeg/util', async (importOriginal) => ({
  ...await importOriginal<typeof import('@ffmpeg/util')>(),
  toBlobURL: async (url: string) => `blob:encoder-fixture/${url.split('/').at(-1)}`,
}));

let urlCount: number;
const urls = new Map<string, Blob>();
const downloads: { name: string; href: string; blob: Blob | undefined }[] = [];

beforeEach(() => {
  urlCount = 0;
  urls.clear();
  downloads.length = 0;
  encoder.writes.clear();
  encoder.commands.length = 0;
  encoder.reads.length = 0;
  encoder.response = new Uint8Array();
  vi.mocked(URL.createObjectURL).mockImplementation((blob) => {
    if (!(blob instanceof Blob)) throw new Error('Expected a Blob object URL');
    const url = `blob:video-to-gif/${++urlCount}`;
    urls.set(url, blob);
    return url;
  });
  vi.mocked(URL.revokeObjectURL).mockImplementation((url) => { urls.delete(url); });
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    expect(this.isConnected).toBe(true);
    downloads.push({ name: this.download, href: this.href, blob: urls.get(this.href) });
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function mountPanel() {
  render(<MemoryRouter initialEntries={['/media/video-to-gif']}><VideoToGif /></MemoryRouter>);
}

const button = (name: string) => screen.getByRole('button', { name });
const press = (name: string) => fireEvent.click(button(name));
const input = () => screen.getByLabelText('Choose files to upload');

function selectSource(name: string, payload: string) {
  const create = document.createElement.bind(document);
  let probe: HTMLVideoElement | undefined;
  const spy = vi.spyOn(document, 'createElement').mockImplementation((tag, options) => {
    const el = create(tag, options);
    if (tag === 'video' && !probe) probe = el as HTMLVideoElement;
    return el;
  });
  const file = new File([payload], name, { type: 'video/mp4' });
  try {
    fireEvent.change(input(), { target: { files: [file] } });
  } finally {
    spy.mockRestore();
  }
  if (!probe) throw new Error('The duration probe did not create a video element');
  expect(probe.isConnected).toBe(false);
  expect(urls.get(probe.src)).toBe(file);
  return { file, probe };
}

async function finishMetadata(probe: HTMLVideoElement, duration: number | 'error') {
  const probeUrl = probe.src;
  await act(async () => {
    if (duration === 'error') {
      fireEvent.error(probe);
    } else {
      Object.defineProperty(probe, 'duration', { value: duration });
      fireEvent.loadedMetadata(probe);
    }
  });
  expect(urls.has(probeUrl)).toBe(false);
}

function expectInterval(start: string, end: string, span: string) {
  expect(screen.getByText(`Start: ${start}s`)).toBeInTheDocument();
  expect(screen.getByText(`End: ${end}s`)).toBeInTheDocument();
  expect(screen.getByText(`Clip Duration (${span}s)`)).toBeInTheDocument();
}

function dragThumb(which: 'start' | 'end', x: number) {
  const track = screen.getByText(/^Start: /).parentElement?.nextElementSibling;
  if (!track) throw new Error('The clip slider did not render');
  // jsdom has no layout. A 1,200 px track maps 10 px to 0.1 s for the 12 s file.
  vi.spyOn(track, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1200, 24));
  fireEvent.mouseDown(track.children[which === 'start' ? 2 : 3]);
  fireEvent.mouseMove(window, { clientX: x });
  fireEvent.mouseUp(window);
}

function expectPreview(file: File, start: number, beforeEnd: number, end: number) {
  const video = document.querySelector('main video');
  if (!(video instanceof HTMLVideoElement)) throw new Error('The preview video did not render');
  expect(urls.get(video.src)).toBe(file);
  press('Play video preview');
  expect(HTMLMediaElement.prototype.play).toHaveBeenCalled();
  expect(video.currentTime).toBeCloseTo(start, 10);
  video.currentTime = beforeEnd;
  fireEvent.timeUpdate(video);
  expect(video.currentTime).toBeCloseTo(beforeEnd, 10);
  video.currentTime = end;
  fireEvent.timeUpdate(video);
  expect(video.currentTime).toBeCloseTo(start, 10);
  press('Pause video preview');
  expect(HTMLMediaElement.prototype.pause).toHaveBeenCalled();
}

type ExpectedGif = {
  start: number; duration: number; fps: number; width: number;
  sourceHex: string; filename: string; gifHex: string; displayedSpan: string;
};

async function expectGif(row: ExpectedGif, responseHex: string) {
  const beforeCommands = encoder.commands.length;
  const beforeReads = encoder.reads.length;
  const beforeDownloads = downloads.length;
  encoder.response = Uint8Array.from(Buffer.from(responseHex, 'hex'));
  press('Create GIF');
  await screen.findByRole('button', { name: 'Download GIF' });
  const args = encoder.commands.slice(beforeCommands);
  expect(args).toHaveLength(2);
  const [palettePass, gifPass] = args;
  const inputName = palettePass[5];
  const paletteName = palettePass.at(-1);
  const outputName = gifPass.at(-1);
  expect(inputName).toMatch(/^input_\d+_\d+\.mp4$/);
  expect(paletteName).toMatch(/^palette_\d+_\d+\.png$/);
  expect(outputName).toMatch(/^output_\d+_\d+\.gif$/);
  expect(asHex(encoder.writes.get(inputName)!)).toBe(row.sourceHex);
  const filter = `fps=${row.fps},scale=${row.width}:-1:flags=lanczos`;
  for (const [index, argv] of args.entries()) {
    const pass = index === 0 ? 'palette' : 'GIF';
    expect([argv[0], argv[2], argv[4], argv[5]]).toEqual(['-ss', '-t', '-i', inputName]);
    expect(Number(argv[1]), `${pass} -ss (clip start in seconds)`).toBeCloseTo(row.start, 10);
    expect(Number(argv[3]), `${pass} -t (clip duration in seconds)`).toBeCloseTo(row.duration, 10);
  }
  expect(palettePass.slice(6)).toEqual(['-vf', `${filter},palettegen`, '-y', paletteName]);
  expect(gifPass.slice(6)).toEqual(['-i', paletteName, '-lavfi', `${filter}[x];[x][1:v]paletteuse`, '-y', outputName]);
  expect(encoder.reads.slice(beforeReads)).toEqual([outputName]);
  expect(screen.getByText(row.displayedSpan)).toBeInTheDocument();
  press('Download GIF');
  expect(downloads).toHaveLength(beforeDownloads + 1);
  const { name, href, blob } = downloads[beforeDownloads];
  expect(name).toBe(row.filename);
  expect(blob?.type).toBe('image/gif');
  expect(asHex(await blob!.arrayBuffer()), `${row.filename} downloaded GIF bytes`).toBe(row.gifHex);
  expect(urls.has(href)).toBe(false);
  expect(document.querySelector('a[download]')).toBeNull();
}

test('matches the two previews to encoder arguments and downloaded GIF bytes', async () => {
  mountPanel();
  const long = selectSource('long.take.mp4', 'long');
  await finishMetadata(long.probe, 12);
  expectInterval('0.0', '5.0', '5.0');
  dragThumb('start', 170);
  dragThumb('end', 460);
  expectInterval('1.7', '4.6', '2.9');
  expectPreview(long.file, 1.7, 4.5, 4.61);
  press('20 fps');
  press('640px');
  await expectGif({ start: 1.7, duration: 2.9, fps: 20, width: 640,
    sourceHex: '6c6f6e67', filename: 'long.take.gif', gifHex: redGif, displayedSpan: '2.9s' }, redGif);

  press('Create Another GIF');
  expect(screen.queryByRole('button', { name: 'Download GIF' })).not.toBeInTheDocument();
  const short = selectSource('short.mp4', 'short');
  await finishMetadata(short.probe, 2.4);
  expectInterval('0.0', '2.4', '2.4');
  expectPreview(short.file, 0, 2.3, 2.4);
  press('10 fps');
  press('320px');
  await expectGif({ start: 0, duration: 2.4, fps: 10, width: 320,
    sourceHex: '73686f7274', filename: 'short.gif', gifHex: blueGif, displayedSpan: '2.4s' }, blueGif);
});

test('keeps clip controls unavailable while duration is unknown', async () => {
  mountPanel();
  const long = selectSource('long.take.mp4', 'long');
  await act(async () => {});
  expect(screen.queryByRole('button', { name: 'Create GIF' }), 'Create GIF before metadata').not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Play video preview' })).not.toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent('Reading video duration');
  expect(encoder.commands).toHaveLength(0);
  await finishMetadata(long.probe, 12);
  expect(button('Create GIF')).toBeEnabled();
});

test.each([NaN, 'error'] as const)('recovers from unreadable duration (%s)', async (failure) => {
  mountPanel();
  const bad = selectSource('unreadable.mp4', 'bad');
  await finishMetadata(bad.probe, failure);
  expect(screen.getByRole('alert')).toHaveTextContent(/Unable to read video duration|Failed to read video metadata/);
  expect(screen.queryByRole('button', { name: 'Create GIF' }), 'Create GIF after metadata failure').not.toBeInTheDocument();
  expect([...urls.values()]).not.toContain(bad.file);
  expect(encoder.commands).toHaveLength(0);
  expect(downloads).toHaveLength(0);
  press('Try Again');
  const short = selectSource('short.mp4', 'short');
  await finishMetadata(short.probe, 2.4);
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expectInterval('0.0', '2.4', '2.4');
  expect(button('Create GIF')).toBeEnabled();
});

test.each([12, 'error'] as const)('ignores late metadata (%s) after changing a pending source', async (late) => {
  mountPanel();
  const long = selectSource('long.take.mp4', 'long');
  await act(async () => {});
  press('Change');
  const short = selectSource('short.mp4', 'short');
  await finishMetadata(short.probe, 2.4);
  await finishMetadata(long.probe, late);
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expectInterval('0.0', '2.4', '2.4');
  expectPreview(short.file, 0, 2.3, 2.4);
});
