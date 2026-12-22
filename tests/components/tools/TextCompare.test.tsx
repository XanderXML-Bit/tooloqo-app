import { describe, it, expect } from 'vitest';
import type {} from '@testing-library/jest-dom/vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { TextCompare } from '@/components/tools/text/TextCompare';

function renderTextCompare() {
  return render(
    <MemoryRouter>
      <TextCompare />
    </MemoryRouter>
  );
}

describe('TextCompare', () => {
  it('renders tool header', () => {
    renderTextCompare();
    expect(screen.getByText('Text Compare')).toBeInTheDocument();
  });

  it('renders both text inputs', () => {
    renderTextCompare();
    expect(screen.getByLabelText('Original text for comparison')).toBeInTheDocument();
    expect(screen.getByLabelText('Modified text for comparison')).toBeInTheDocument();
  });

  it('renders swap button', () => {
    renderTextCompare();
    expect(screen.getByText('Swap')).toBeInTheDocument();
  });

  it('compare button is disabled when both inputs empty', () => {
    renderTextCompare();
    const compareBtn = screen.getByText('Compare Texts').closest('button');
    expect(compareBtn).toBeDisabled();
  });

  it('compare button is enabled when text is entered', () => {
    renderTextCompare();
    const original = screen.getByLabelText('Original text for comparison');
    fireEvent.change(original, { target: { value: 'hello' } });
    const compareBtn = screen.getByText('Compare Texts').closest('button');
    expect(compareBtn).not.toBeDisabled();
  });

  it('shows a late edit, replaces the report, and compares again after reset', () => {
    renderTextCompare();
    const original = () => screen.getByLabelText('Original text for comparison');
    const modified = () => screen.getByLabelText('Modified text for comparison');
    const compare = () => fireEvent.click(screen.getByRole('button', { name: 'Compare Texts' }));
    const reset = () => fireEvent.click(screen.getByRole('button', { name: 'Compare Again' }));
    const rows = () => screen.getByText('Differences', { selector: 'h3' }).nextElementSibling!.children;
    const expectSummary = (added: number, removed: number, unchanged: number) => {
      for (const [label, count] of [['Added', `+${added}`], ['Removed', `-${removed}`], ['Unchanged', `${unchanged}`]]) {
        const value = screen.getByText(label, { selector: 'p' }).previousElementSibling;
        expect(value).toBeVisible();
        expect(value?.textContent).toBe(count);
      }
    };

    const prefix = 'repeat\n'.repeat(10_000);
    fireEvent.input(original(), { target: { value: `${prefix}old end` } });
    fireEvent.input(modified(), { target: { value: `${prefix}new end` } });
    compare();
    expectSummary(1, 1, 10_000);
    const longRows = rows();
    expect(longRows).toHaveLength(10_002);
    expect(longRows[0].textContent).toBe(' repeat');
    expect(longRows[9_999].textContent).toBe(' repeat');
    expect(longRows[10_000]).toBeVisible();
    expect(longRows[10_000].textContent).toBe('-old end');
    expect(longRows[10_001]).toBeVisible();
    expect(longRows[10_001].textContent).toBe('+new end');

    reset();
    expect(screen.queryByText('Differences')).not.toBeInTheDocument();
    expect(original()).toHaveValue(`${prefix}old end`);
    expect(modified()).toHaveValue(`${prefix}new end`);
    fireEvent.input(original(), { target: { value: 'keep' } });
    fireEvent.input(modified(), { target: { value: 'keep\nextra' } });
    compare();
    expectSummary(1, 0, 1);
    expect(Array.from(rows(), row => row.textContent)).toEqual([' keep', '+extra']);

    reset();
    expect(screen.queryByText('Differences')).not.toBeInTheDocument();
    expect(original()).toHaveValue('keep');
    expect(modified()).toHaveValue('keep\nextra');
    fireEvent.input(modified(), { target: { value: 'keep' } });
    compare();
    expectSummary(0, 0, 1);
    expect(Array.from(rows(), row => row.textContent)).toEqual([' keep']);
  });

  it.each([
    ['inserting a heading', true, { added: 1, removed: 0, unchanged: 1000 }],
    ['removing the first line', false, { added: 0, removed: 1, unchanged: 999 }],
  ])('shows aligned counts after %s in 1,000 distinct lines', (_, insert, expected) => {
    renderTextCompare();
    const lines = Array.from({ length: 1000 }, (_, i) => `Line ${i + 1}`);
    const modifiedText = insert ? ['New heading', ...lines].join('\n') : lines.slice(1).join('\n');
    fireEvent.input(screen.getByLabelText('Original text for comparison'), { target: { value: lines.join('\n') } });
    fireEvent.input(screen.getByLabelText('Modified text for comparison'), { target: { value: modifiedText } });
    fireEvent.click(screen.getByRole('button', { name: 'Compare Texts' }));
    for (const [label, count] of [
      ['Added', `+${expected.added}`],
      ['Removed', `-${expected.removed}`],
      ['Unchanged', `${expected.unchanged}`],
    ]) {
      expect(screen.getByText(label, { selector: 'p' }).previousElementSibling?.textContent).toBe(count);
    }
    const rows = Array.from(
      screen.getByText('Differences', { selector: 'h3' }).nextElementSibling!.children,
      row => row.textContent
    );
    expect(rows[0]).toBe(insert ? '+New heading' : '-Line 1');
    expect(rows[1]).toBe(insert ? ' Line 1' : ' Line 2');
    expect(rows).toHaveLength(insert ? 1001 : 1000);
  });

  it('returns to input view on Compare Again', () => {
    renderTextCompare();
    const original = screen.getByLabelText('Original text for comparison');
    fireEvent.change(original, { target: { value: 'test' } });
    fireEvent.click(screen.getByText('Compare Texts'));
    fireEvent.click(screen.getByText('Compare Again'));
    expect(screen.getByLabelText('Original text for comparison')).toBeInTheDocument();
  });

  it('swaps text inputs', () => {
    renderTextCompare();
    const original = screen.getByLabelText('Original text for comparison');
    const modified = screen.getByLabelText('Modified text for comparison');
    fireEvent.change(original, { target: { value: 'AAA' } });
    fireEvent.change(modified, { target: { value: 'BBB' } });
    fireEvent.click(screen.getByText('Swap'));
    expect((screen.getByLabelText('Original text for comparison') as HTMLTextAreaElement).value).toBe('BBB');
    expect((screen.getByLabelText('Modified text for comparison') as HTMLTextAreaElement).value).toBe('AAA');
  });
});
