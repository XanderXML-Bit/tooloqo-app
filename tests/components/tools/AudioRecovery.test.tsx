import { Buffer } from 'node:buffer';
import { appendFileSync } from 'node:fs';
import { env } from 'node:process';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import fixtures from './audioRecovery.fixtures.json';

type Fixture = typeof fixtures.first;

function gate() {
  return Promise.withResolvers<void>();
}

function loadPlan() {
  return { ...gate(), started: gate(), terminated: false };
}

function conversionPlan(fixture: Fixture) {
  return { ...gate(), started: gate(), bytes: fixture.outputHex };
}

const loads: ReturnType<typeof loadPlan>[] = [];
const conversions: ReturnType<typeof conversionPlan>[] = [];
const requests: { sourceHex: string; format: string; bitrate: string }[] = [];
const objectURLs = new Map<string, Blob>();
const offers: { filename: string; blob: Blob; url: string }[] = [];
const finished = new Set<string>();
let objectURLCount = 0;

const hex = (bytes: ArrayBuffer | Uint8Array) => Buffer.from(new Uint8Array(bytes)).toString('hex');
const fromHex = (bytes: string) => Uint8Array.from(Buffer.from(bytes, 'hex'));

vi.mock('@ffmpeg/ffmpeg', () => ({
  FFmpeg: class {
    loaded = false;
    private pendingLoad?: ReturnType<typeof loadPlan>;
    private files = new Map<string, Uint8Array>();

    on() { /* The fake emits no worker progress events. */ }

    async load({ coreURL, wasmURL }: { coreURL: string; wasmURL: string }) {
      const plan = loads.shift();
      if (!plan) throw new Error('Unexpected worker load');
      this.pendingLoad = plan;
      expect(objectURLs.get(coreURL)?.type).toBe('text/javascript');
      expect(objectURLs.get(wasmURL)?.type).toBe('application/wasm');
      plan.started.resolve();
      await plan.promise;
      this.loaded = true;
      return true;
    }

    terminate() {
      if (this.pendingLoad) this.pendingLoad.terminated = true;
      this.loaded = false;
    }

    async writeFile(name: string, bytes: Uint8Array) {
      this.files.set(name, Uint8Array.from(bytes));
    }

    async exec(args: string[]) {
      const plan = conversions.shift();
      if (!plan) throw new Error('Unexpected worker conversion');
      const [inputFlag, inputName, bitrateFlag, bitrate, overwriteFlag, outputName] = args;
      const input = this.files.get(inputName);
      if (!input) throw new Error(`Missing worker input: ${inputName}`);
      expect(args).toHaveLength(6);
      expect([inputFlag, bitrateFlag, overwriteFlag]).toEqual(['-i', '-b:a', '-y']);
      requests.push({ sourceHex: hex(input), format: outputName.split('.').at(-1)!, bitrate });
      plan.started.resolve();
      await plan.promise;
      this.files.set(outputName, fromHex(plan.bytes));
      return 0;
    }

    async readFile(name: string) {
      const bytes = this.files.get(name);
      if (!bytes) throw new Error(`Missing worker output: ${name}`);
      return bytes;
    }

    async deleteFile(name: string) {
      this.files.delete(name);
      finished.add(name);
    }
  },
}));

beforeEach(() => {
  vi.resetModules();
  // App follows the system theme, and restoreAllMocks clears the shared matchMedia mock.
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  loads.length = conversions.length = requests.length = offers.length = 0;
  finished.clear();
  objectURLs.clear();
  objectURLCount = 0;
  vi.mocked(URL.createObjectURL).mockImplementation((blob) => {
    if (!(blob instanceof Blob)) throw new Error('Expected a Blob URL');
    const url = `blob:${window.location.origin}/audio-replay-${++objectURLCount}`;
    objectURLs.set(url, blob);
    return url;
  });
  vi.mocked(URL.revokeObjectURL).mockImplementation((url) => { objectURLs.delete(url); });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    const blob = objectURLs.get(this.href);
    if (!blob || !this.isConnected || !this.download) throw new Error('Invalid download anchor');
    offers.push({ filename: this.download, blob, url: this.href });
  });
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (!/^https:\/\/cdn\.jsdelivr\.net\/npm\/@ffmpeg\/core@0\.12\.10\/dist\/esm\/ffmpeg-core\.(js|wasm)$/.test(url)) {
      throw new Error(`Unexpected network request: ${url}`);
    }
    return new Response('engine asset fixture');
  }));
  window.history.replaceState(null, '', '/media');
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const picker = () => screen.getByLabelText('Choose files to upload');
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const select = (name: string | RegExp) => fireEvent.click(button(name));

async function pick(fixture: Fixture) {
  await act(async () => {
    fireEvent.change(picker(), {
      target: { files: [new File([fromHex(fixture.sourceHex)], fixture.name, { type: 'audio/wav' })] },
    });
  });
}

async function enterPanel() {
  fireEvent.click(await screen.findByRole('link', { name: /^Convert Audio/ }, { timeout: 4000 }));
  await screen.findByLabelText('Choose files to upload', {}, { timeout: 4000 });
}

async function mountApp() {
  const { default: App } = await import('../../../src/App');
  render(<App />);
  await enterPanel();
  expect(fetch).not.toHaveBeenCalled();
}

function record(row: object) {
  if (env.AUDIO_REPLAY_LEDGER) appendFileSync(env.AUDIO_REPLAY_LEDGER, `${JSON.stringify(row)}\n`);
}

function expectBusy(fixture: Fixture, requestIndex: number) {
  const status = screen.getByText('Converting audio...').textContent;
  for (const name of [/^Convert to /, 'Change', 'Convert Another File', /^Download /, /^Try again$/i]) {
    expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
  }
  expect(screen.queryByLabelText('Choose files to upload')).not.toBeInTheDocument();
  expect(screen.queryByText('Conversion complete')).not.toBeInTheDocument();
  expect(button('Go back')).toBeEnabled();
  expect(requests).toHaveLength(requestIndex + 1);
  expect(requests[requestIndex]).toEqual({
    sourceHex: fixture.sourceHex, format: fixture.format, bitrate: fixture.bitrate,
  });
  return status;
}

async function startConversion(fixture: Fixture, requestIndex: number) {
  const format = fixture.format.toUpperCase();
  expect(screen.getByText(fixture.name)).toBeInTheDocument();
  select(new RegExp(`^${format}`));
  select(new RegExp(`^${fixture.bitrate.slice(0, -1)} kbps`));
  const plan = conversionPlan(fixture);
  conversions.push(plan);
  select(`Convert to ${format}`);
  await plan.started.promise;
  return { plan, status: expectBusy(fixture, requestIndex) };
}

async function download(fixture: Fixture, requestIndex: number, busyStatus: string | null, scenario: string) {
  const status = screen.getByText('Conversion complete').textContent;
  const displayedName = screen.getByText(fixture.offeredName).textContent;
  const count = offers.length;
  select(`Download ${fixture.format.toUpperCase()}`);
  expect(offers.length, `download anchor must offer ${fixture.offeredName}`).toBe(count + 1);
  const { filename, blob, url } = offers[count];
  const outputHex = hex(await blob.arrayBuffer());
  record({ scenario, request: requestIndex + 1, source: fixture.name, ...requests[requestIndex],
    busyStatus, status, displayedName, filename, mime: blob.type, outputHex, size: blob.size });
  expect(filename).toBe(fixture.offeredName);
  expect(outputHex, `download bytes for ${filename}`).toBe(fixture.outputHex);
  expect(blob.type).toBe(fixture.mime);
  expect(objectURLs.has(url)).toBe(false);
}

it('retries engine load and downloads two distinct outputs in one panel', async () => {
  const failed = loadPlan();
  const retry = loadPlan();
  loads.push(failed, retry);
  await mountApp();
  const panel = screen.getByRole('main');
  await pick(fixtures.first);
  await failed.started.promise;
  expect(screen.getByRole('status')).toHaveTextContent('Loading media engine...');
  expect(screen.queryByRole('button', { name: /^(Change|Convert to)/ })).not.toBeInTheDocument();
  await act(async () => failed.reject(new Error('fixture worker startup rejected')));
  const error = screen.getByRole('alert').textContent;
  expect(error).toContain('fixture worker startup rejected');
  expect(failed.terminated).toBe(true);
  expect(objectURLs.size).toBe(0);
  expect(requests).toHaveLength(0);
  expect(screen.queryByRole('button', { name: /^Convert to/ })).not.toBeInTheDocument();

  select('Try again');
  expect(screen.queryByRole('alert')?.textContent ?? null, 'retry must clear the engine error').toBeNull();
  expect(screen.getByRole('status')).toHaveTextContent('Loading media engine...');
  await retry.started.promise;
  await act(async () => retry.resolve());
  expect(screen.queryByText('Loading media engine...')).not.toBeInTheDocument();
  record({ scenario: 'retry', rejectedStatus: error, retryOutcome: button('Convert to MP3').textContent,
    assetRequests: vi.mocked(fetch).mock.calls.length });

  for (const [index, fixture] of [fixtures.first, fixtures.second].entries()) {
    const { plan, status } = await startConversion(fixture, index);
    expect(offers).toHaveLength(index);
    await act(async () => plan.resolve());
    await download(fixture, index, status, 'retry');
    if (index === 0) {
      select('Convert Another File');
      expect(picker()).toBeInTheDocument();
      expect(screen.queryByText(fixtures.first.offeredName)).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Download / })).not.toBeInTheDocument();
      await pick(fixtures.second);
    }
  }
  expect(screen.getByRole('main')).toBe(panel);
  expect(fetch).toHaveBeenCalledTimes(4);
});

it.each(['success', 'failure'] as const)('ignores late worker %s after leaving the route', async (outcome) => {
  const firstLoad = loadPlan();
  loads.push(firstLoad);
  await mountApp();
  await pick(fixtures.first);
  await firstLoad.started.promise;
  await act(async () => firstLoad.resolve());
  expect(screen.queryByRole('button', { name: /^Try again$/i })).not.toBeInTheDocument();
  expect(fetch).toHaveBeenCalledTimes(2);

  const old = await startConversion(fixtures.first, 0);
  select('Go back');
  await enterPanel();
  await pick(fixtures.second);
  const current = await startConversion(fixtures.second, 1);

  await act(async () => {
    if (outcome === 'success') old.plan.resolve();
    else old.plan.reject(new Error('abandoned conversion failed'));
  });
  expect(finished.size).toBe(2);
  const staleNotice = screen.queryByRole('alert')?.textContent ?? null;
  record({ scenario: `navigation-${outcome}`, request: 1, source: fixtures.first.name,
    ...requests[0], busyStatus: old.status, abandoned: true, staleNotice, offers: offers.length });
  expect(staleNotice, 'abandoned conversion must not notify the current panel').toBeNull();
  expectBusy(fixtures.second, 1);
  expect(offers).toHaveLength(0);

  await act(async () => current.plan.resolve());
  expect(screen.getByRole('alert')).toHaveTextContent('Audio converted successfully');
  await download(fixtures.second, 1, current.status, `navigation-${outcome}`);
  expect(finished.size).toBe(4);
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('offers a download on the first attempt', async () => {
  const firstLoad = loadPlan();
  loads.push(firstLoad);
  await mountApp();
  await pick(fixtures.first);
  await firstLoad.started.promise;
  await act(async () => firstLoad.resolve());
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  const { plan, status } = await startConversion(fixtures.first, 0);
  await act(async () => plan.resolve());
  await download(fixtures.first, 0, status, 'first-attempt');
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('keeps a late load rejection out of a newly opened panel', async () => {
  const old = loadPlan();
  const current = loadPlan();
  loads.push(old, current);
  await mountApp();
  await pick(fixtures.first);
  await old.started.promise;
  expect(screen.getByRole('status')).toHaveTextContent('Loading media engine...');
  expect(screen.queryByLabelText('Choose files to upload')).not.toBeInTheDocument();
  select('Go back');
  await enterPanel();
  await act(async () => old.reject(new Error('abandoned worker load failed')));
  expect(old.terminated).toBe(true);
  expect(screen.queryByText(/abandoned worker load failed/)).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /^Download / })).not.toBeInTheDocument();
  await pick(fixtures.second);
  await waitFor(() => expect(fetch, 'a fresh selection must load after the abandoned failure').toHaveBeenCalledTimes(4));
  await current.started.promise;
  await act(async () => current.resolve());
  await waitFor(() => expect(screen.getByText(fixtures.second.name)).toBeInTheDocument());
  record({ scenario: 'navigation-load', abandoned: true, currentSource: fixtures.second.name,
    assetRequests: vi.mocked(fetch).mock.calls.length, offers: offers.length });
  expect(fetch).toHaveBeenCalledTimes(4);
  expect(requests).toHaveLength(0);
});
