import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';

// Keep the real root so a simulated reload also removes effects and subscriptions.
vi.mock('react-dom/client', { spy: true });

function unmount() {
  const root = vi.mocked(createRoot).mock.results.at(-1)?.value;
  if (root) act(() => root.unmount());
  vi.mocked(createRoot).mockClear();
}

async function bootSettings() {
  vi.resetModules();
  document.body.innerHTML = '<div id="root"></div>';
  history.replaceState(null, '', '/settings');
  await act(async () => { await import('../../src/main'); });
  return screen.findByRole('button', { name: 'Dark' });
}

function denied(): never {
  throw new DOMException('Storage access denied', 'SecurityError');
}

beforeEach(() => {
  // The shared setup mocks localStorage. Use jsdom's other Web Storage area instead.
  sessionStorage.clear();
  vi.stubGlobal('localStorage', sessionStorage);
});

afterEach(() => {
  unmount();
  vi.unstubAllGlobals();
  document.documentElement.className = '';
});

it('opens Settings and switches theme when the localStorage getter throws', async () => {
  const getter = vi.fn(denied);
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get: getter });
  fireEvent.click(await bootSettings());
  expect(getter).toHaveBeenCalled();
  expect(document.documentElement.classList.contains('dark')).toBe(true);
  expect(sessionStorage.length).toBe(0);
});

it('keeps settings writable when only legacy removal is denied', async () => {
  localStorage.setItem('tooloqo-files', 'legacy');
  const remove = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(denied);
  onTestFinished(() => remove.mockRestore());
  fireEvent.click(await bootSettings());
  expect(remove.mock.calls).toEqual([['tooloqo-files']]);
  expect(localStorage.getItem('tooloqo-files')).toBe('legacy');
  expect(document.documentElement.classList.contains('dark')).toBe(true);
  expect(JSON.parse(localStorage.getItem('tooloqo-settings')!).state.theme).toBe('dark');
});

it('uses the system theme if saved settings cannot be read', async () => {
  const read = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(denied);
  onTestFinished(() => read.mockRestore());
  const dark = await bootSettings();
  expect(read).toHaveBeenCalledWith('tooloqo-settings');
  expect(document.documentElement.classList.contains('light')).toBe(true);
  fireEvent.click(dark);
  expect(document.documentElement.classList.contains('dark')).toBe(true);
});

it('applies the session theme when the settings write is denied', async () => {
  const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(denied);
  onTestFinished(() => write.mockRestore());
  fireEvent.click(await bootSettings());
  expect(write).toHaveBeenCalledWith('tooloqo-settings', expect.any(String));
  expect(document.documentElement.classList.contains('dark')).toBe(true);
  expect(localStorage.getItem('tooloqo-settings')).toBeNull();
});

it('reloads the theme and removes only the legacy file list', async () => {
  localStorage.setItem('tooloqo-files', 'legacy');
  localStorage.setItem('unrelated', 'keep');
  const remove = vi.spyOn(Storage.prototype, 'removeItem');
  onTestFinished(() => remove.mockRestore());
  fireEvent.click(await bootSettings());
  expect(JSON.parse(localStorage.getItem('tooloqo-settings')!)).toEqual({ state: { theme: 'dark' }, version: 1 });
  unmount();
  document.documentElement.className = '';
  await bootSettings();
  expect(document.documentElement.classList.contains('dark')).toBe(true);
  expect(remove.mock.calls).toEqual([['tooloqo-files'], ['tooloqo-files']]);
  expect(localStorage.getItem('tooloqo-files')).toBeNull();
  expect(localStorage.getItem('unrelated')).toBe('keep');
});
