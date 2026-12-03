import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { CaseConvert } from '@/components/tools/text/CaseConvert';

vi.mock('@/stores/adStore', () => ({
  useAdStore: vi.fn((selector: (state: { isAdFree: () => boolean }) => boolean) =>
    selector({ isAdFree: () => true })
  ),
}));

function renderCaseConvert() {
  return render(
    <MemoryRouter>
      <CaseConvert />
    </MemoryRouter>
  );
}

describe('CaseConvert', () => {
  it('renders tool header', () => {
    renderCaseConvert();
    expect(screen.getByText('Case Converter')).toBeInTheDocument();
  });

  it('renders input textarea', () => {
    renderCaseConvert();
    expect(screen.getByLabelText('Input text for case conversion')).toBeInTheDocument();
  });

  it('renders all case options', () => {
    renderCaseConvert();
    expect(screen.getByText('UPPERCASE')).toBeInTheDocument();
    expect(screen.getByText('lowercase')).toBeInTheDocument();
    expect(screen.getByText('Title Case')).toBeInTheDocument();
    expect(screen.getByText('Sentence case')).toBeInTheDocument();
    expect(screen.getByText('tOGGLE cASE')).toBeInTheDocument();
  });

  it('does not show result when input is empty', () => {
    renderCaseConvert();
    expect(screen.queryByText('Result')).not.toBeInTheDocument();
  });

  it('shows uppercase result by default when text entered', () => {
    renderCaseConvert();
    const textarea = screen.getByLabelText('Input text for case conversion');
    fireEvent.change(textarea, { target: { value: 'hello test' } });
    expect(screen.getByText('HELLO TEST')).toBeInTheDocument();
  });

  it('converts to lowercase when option selected', () => {
    renderCaseConvert();
    const textarea = screen.getByLabelText('Input text for case conversion');
    fireEvent.change(textarea, { target: { value: 'HELLO TEST' } });
    fireEvent.click(screen.getByText('lowercase'));
    expect(screen.getByText('hello test')).toBeInTheDocument();
  });

  it('copies the displayed conversion after typing and switching modes', async () => {
    renderCaseConvert();
    const input = screen.getByRole('textbox', { name: 'Input text for case conversion' });
    fireEvent.input(input, { target: { value: 'é' } });
    expect(screen.getByText('É', { selector: 'p' })).toBeVisible();
    fireEvent.input(input, { target: { value: 'éCOLE.  ёЖ 𐐨𐐀' } });

    const result = screen.getByText('ÉCOLE. ЁЖ 𐐀𐐀', { selector: 'p' });
    fireEvent.click(screen.getByRole('button', { name: /^Sentence case/ }));
    expect(result.textContent).toBe('École.  Ёж 𐐨𐐨');
    fireEvent.click(screen.getByRole('button', { name: /^tOGGLE cASE/ }));
    expect(result.textContent).toBe('École.  Ёж 𐐀𐐨');

    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
      expect(await screen.findByRole('button', { name: 'Copied' })).toBeVisible();
      expect(writeText.mock.calls).toEqual([[result.textContent]]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('shows copy button when result is present', () => {
    renderCaseConvert();
    const textarea = screen.getByLabelText('Input text for case conversion');
    fireEvent.change(textarea, { target: { value: 'test' } });
    expect(screen.getByText('Copy')).toBeInTheDocument();
  });
});
