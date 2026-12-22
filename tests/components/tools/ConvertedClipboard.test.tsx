import { expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { CaseConvert } from '@/components/tools/text/CaseConvert';
import { TextCompare } from '@/components/tools/text/TextCompare';
import { WordCount } from '@/components/tools/text/WordCount';

const runs = [
  {
    mode: 'UPPERCASE', raw: 'ß e\u0301\r\n\r\n7', original: 'ß e\u0301\n\n7', copied: 'SS E\u0301\n\n7',
    stats: { Characters: '7', 'No spaces': '4', Words: '3', Sentences: '1', Paragraphs: '2', Reading: '< 1 min', Speaking: '< 1 min' },
    changes: { Added: '+1', Removed: '-1', Unchanged: '2' },
    rows: ['-ß e\u0301', '+SS E\u0301', ' (empty line)', ' 7'],
  },
  {
    mode: 'tOGGLE cASE', raw: '𐐨A\n9', original: '𐐨A\n9', copied: '𐐀a\n9',
    stats: { Characters: '4', 'No spaces': '3', Words: '2', Sentences: '1', Paragraphs: '1', Reading: '< 1 min', Speaking: '< 1 min' },
    changes: { Added: '+1', Removed: '-1', Unchanged: '1' },
    rows: ['-𐐨A', '+𐐀a', ' 9'],
  },
];

function editor(name: string) {
  return screen.getByRole<HTMLTextAreaElement>('textbox', { name });
}

function labelledValues(labels: string[]) {
  return Object.fromEntries(labels.map(label => [label, screen.getByText(label, { selector: 'p' }).previousElementSibling?.textContent]));
}

function pasteOverSelection(field: HTMLTextAreaElement, text: string) {
  field.focus();
  field.select();
  const clipboardData = { getData: (format: string) => format === 'text/plain' ? text : '' };
  if (fireEvent.paste(field, { clipboardData })) {
    // jsdom dispatches paste but does not perform the browser's default insertion.
    const value = field.value.slice(0, field.selectionStart) + clipboardData.getData('text/plain') + field.value.slice(field.selectionEnd);
    fireEvent.input(field, { inputType: 'insertFromPaste', target: { value } });
  }
}

it('pastes two successive Case Converter copies into Word Counter and Text Compare', async ({ task }) => {
  const writes: string[] = [];
  const clipboard = {
    writeText: async (value: string) => { writes.push(value); },
    readText: async () => writes.at(-1) ?? '',
  };
  vi.stubGlobal('navigator', Object.create(navigator, { clipboard: { value: clipboard } }));
  try {
    render(<MemoryRouter><CaseConvert /><WordCount /><TextCompare /></MemoryRouter>);
    const input = editor('Input text for case conversion');
    const counter = editor('Text for word counting');
    const observations: unknown[] = [];
    Object.assign(task.meta, { observations });
    const plain = document.createElement('textarea');

    for (const [index, run] of runs.entries()) {
      if (index) fireEvent.click(screen.getByRole('button', { name: 'Compare Again' }));
      // Check the textarea's line endings before conversion, without normalizing the oracle.
      plain.value = run.raw;
      expect(plain.value).toBe(run.original);
      fireEvent.input(input, { target: { value: run.raw } });
      expect(input.value).toBe(run.original);
      fireEvent.click(screen.getByText(run.mode, { selector: 'span' }));
      const displayed = screen.getByRole('heading', { name: 'Result' }).parentElement?.nextElementSibling?.textContent;
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^(Copy|Copied)$/ })); });
      expect(writes).toHaveLength(index + 1);
      const payload = await navigator.clipboard.readText();
      const original = editor('Original text for comparison');
      const modified = editor('Modified text for comparison');
      fireEvent.input(original, { target: { value: input.value } });
      pasteOverSelection(counter, payload);
      pasteOverSelection(modified, payload);
      const compared = { original: original.value, modified: modified.value };
      fireEvent.click(screen.getByRole('button', { name: 'Compare Texts' }));
      const rows = screen.getByRole('heading', { name: 'Differences' }).nextElementSibling!.children;
      const actual = {
        raw: run.raw, textarea: plain.value, source: input.value, displayed, written: writes[index], read: payload,
        counted: counter.value, compared, stats: labelledValues(Object.keys(run.stats)),
        changes: labelledValues(Object.keys(run.changes)), rows: Array.from(rows, row => row.textContent),
      };
      observations.push(actual);
      expect(actual, run.mode).toEqual({
        raw: run.raw, textarea: run.original, source: run.original, displayed: run.copied, written: run.copied, read: run.copied,
        counted: run.copied, compared: { original: run.original, modified: run.copied },
        stats: run.stats, changes: run.changes, rows: run.rows,
      });
    }
  } finally {
    vi.unstubAllGlobals();
  }
});
