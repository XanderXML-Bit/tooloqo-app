import { describe, it, expect } from 'vitest';
import { textService, type DiffResult } from '../../src/services/textService';

describe('textService', () => {
  describe('wordCount', () => {
    it('returns zeros for empty string', () => {
      const result = textService.wordCount('');
      expect(result.characters).toBe(0);
      expect(result.words).toBe(0);
      expect(result.sentences).toBe(0);
      expect(result.paragraphs).toBe(0);
    });

    it('counts whitespace even when there are no words', () => {
      expect(textService.wordCount(' \t\r\n\n')).toEqual({
        characters: 4, charactersNoSpaces: 0, words: 0, sentences: 0, paragraphs: 0,
        readingTimeMinutes: 0, speakingTimeMinutes: 0,
      });
    });

    it('counts accented letters, joined emoji, and flags as single characters', () => {
      // Six non-whitespace clusters: accented e, scientist, flag, A, BEL, B.
      const result = textService.wordCount('e\u0301 👩🏽‍🔬\t🇨🇦\n\nA\u0007B ');
      expect(result).toMatchObject({ characters: 11, charactersNoSpaces: 6, words: 4, paragraphs: 2 });
    });

    it('counts single word', () => {
      const result = textService.wordCount('Hello');
      expect(result.words).toBe(1);
      expect(result.characters).toBe(5);
      expect(result.charactersNoSpaces).toBe(5);
    });

    it('counts multiple words correctly', () => {
      const result = textService.wordCount('The quick brown fox jumps');
      expect(result.words).toBe(5);
    });

    it('counts sentences with different terminators', () => {
      const result = textService.wordCount('Hello. How are you? Great!');
      expect(result.sentences).toBe(3);
    });

    it('counts paragraphs separated by blank lines', () => {
      const result = textService.wordCount('First paragraph.\n\nSecond paragraph.\n\nThird.');
      expect(result.paragraphs).toBe(3);
    });

    it('calculates reading time', () => {
      // 200 words should take 1 minute
      const words = Array(200).fill('word').join(' ');
      const result = textService.wordCount(words);
      expect(result.readingTimeMinutes).toBe(1);
    });

    it('calculates speaking time', () => {
      // 130 words should take 1 minute
      const words = Array(130).fill('word').join(' ');
      const result = textService.wordCount(words);
      expect(result.speakingTimeMinutes).toBe(1);
    });

    it('handles unicode text', () => {
      const result = textService.wordCount('こんにちは 世界');
      expect(result.words).toBe(2);
    });

    it('handles text with multiple spaces between words', () => {
      const result = textService.wordCount('word1   word2    word3');
      expect(result.words).toBe(3);
    });

    it('counts characters including spaces', () => {
      const result = textService.wordCount('a b');
      expect(result.characters).toBe(3);
      expect(result.charactersNoSpaces).toBe(2);
    });
  });

  describe('convertCase', () => {
    it('converts to uppercase', () => {
      expect(textService.convertCase('hello world', 'upper')).toBe('HELLO WORLD');
    });

    it('converts to lowercase', () => {
      expect(textService.convertCase('HELLO WORLD', 'lower')).toBe('hello world');
    });

    it('converts to title case', () => {
      expect(textService.convertCase('hello world', 'title')).toBe('Hello World');
    });

    it('uses final sigma at the end of a Greek word in title case', () => {
      expect(textService.convertCase('ΟΣ ΚΟΣΜΟΣ', 'title')).toBe('Ος Κοσμος');
    });

    it('keeps non-final sigma inside a Greek word in title case', () => {
      expect(textService.convertCase('ΟΣΑ', 'title')).toBe('Οσα');
    });

    it('preserves title case when an initial expands during casing', () => {
      expect(textService.convertCase('İSTANBUL ßETA', 'title')).toBe('İstanbul SSeta');
    });

    it('converts to sentence case', () => {
      const result = textService.convertCase('hello world. goodbye world', 'sentence');
      expect(result).toContain('Hello');
      expect(result).toContain('Goodbye');
    });

    it('toggles case', () => {
      expect(textService.convertCase('Hello', 'toggle')).toBe('hELLO');
    });

    it('handles empty string', () => {
      expect(textService.convertCase('', 'upper')).toBe('');
    });

    it('returns original for unknown case type', () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      expect(textService.convertCase('test', 'unknown' as any)).toBe('test');
    });
  });

  describe('convertCase edge cases', () => {
    it('handles special characters in title case', () => {
      expect(textService.convertCase('hello-world foo_bar', 'title')).toContain('Hello');
    });

    it('handles single character', () => {
      expect(textService.convertCase('a', 'upper')).toBe('A');
      expect(textService.convertCase('A', 'lower')).toBe('a');
      expect(textService.convertCase('a', 'title')).toBe('A');
      expect(textService.convertCase('a', 'toggle')).toBe('A');
    });

    it('handles numbers and symbols', () => {
      expect(textService.convertCase('123!@#', 'upper')).toBe('123!@#');
      expect(textService.convertCase('123!@#', 'toggle')).toBe('123!@#');
    });

    it('handles emoji text', () => {
      const result = textService.convertCase('hello 👋 world', 'upper');
      expect(result).toContain('HELLO');
      expect(result).toContain('WORLD');
    });
  });

  describe('wordCount edge cases', () => {
    it('handles single sentence without terminator', () => {
      const result = textService.wordCount('Hello world');
      expect(result.sentences).toBe(1);
    });

    it('handles consecutive sentence terminators', () => {
      const result = textService.wordCount('Really?! Yes...');
      expect(result.sentences).toBe(2);
    });

    it('handles very long single word', () => {
      const longWord = 'a'.repeat(10000);
      const result = textService.wordCount(longWord);
      expect(result.words).toBe(1);
      expect(result.characters).toBe(10000);
    });

    it('single paragraph with no blank lines', () => {
      const result = textService.wordCount('line1\nline2\nline3');
      expect(result.paragraphs).toBe(1);
    });
  });

  describe('compareTexts', () => {
    it('returns equal for identical texts', () => {
      const result = textService.compareTexts('line1\nline2', 'line1\nline2');
      expect(result.every(r => r.type === 'equal')).toBe(true);
    });

    it('detects added lines', () => {
      const result = textService.compareTexts('line1', 'line1\nline2');
      const adds = result.filter(r => r.type === 'add');
      expect(adds.length).toBeGreaterThan(0);
    });

    it('detects removed lines', () => {
      const result = textService.compareTexts('line1\nline2', 'line1');
      const removes = result.filter(r => r.type === 'remove');
      expect(removes.length).toBeGreaterThan(0);
    });

    it('handles empty texts', () => {
      const result = textService.compareTexts('', '');
      expect(result).toEqual([{ type: 'equal', value: '' }]);
    });

    it('handles completely different texts', () => {
      const result = textService.compareTexts('aaa', 'bbb');
      const hasChanges = result.some(r => r.type === 'add' || r.type === 'remove');
      expect(hasChanges).toBe(true);
    });

    it('handles one empty text vs non-empty', () => {
      const result = textService.compareTexts('', 'hello');
      expect(result.some(r => r.type === 'add')).toBe(true);
    });

    it('handles non-empty vs empty text', () => {
      const result = textService.compareTexts('hello', '');
      expect(result.some(r => r.type === 'remove')).toBe(true);
    });

    it('handles multi-line with insertions in middle', () => {
      const result = textService.compareTexts('a\nc', 'a\nb\nc');
      const adds = result.filter(r => r.type === 'add');
      expect(adds.length).toBeGreaterThan(0);
    });
  });
});

// Exact diff output and reconstruction catch dropped, reordered, or duplicated lines.
describe('text utility boundaries', () => {
  function expectReconstruction(diff: DiffResult[], before: string, after: string) {
    const original = diff.filter(line => line.type !== 'add').map(line => line.value);
    const modified = diff.filter(line => line.type !== 'remove').map(line => line.value);
    expect(original).toEqual(before.split('\n'));
    expect(modified).toEqual(after.split('\n'));
  }

  it.each([
    ['a\nc', 'a\nb\nc', [{ type: 'equal', value: 'a' }, { type: 'add', value: 'b' }, { type: 'equal', value: 'c' }]],
    ['a\nb\nc', 'a\nc', [{ type: 'equal', value: 'a' }, { type: 'remove', value: 'b' }, { type: 'equal', value: 'c' }]],
    ['old', 'new', [{ type: 'remove', value: 'old' }, { type: 'add', value: 'new' }]],
  ])('produces an exact diff for %s -> %s', (before, after, expected) => {
    expect(textService.compareTexts(before, after)).toEqual(expected);
  });

  it('reconstructs both texts when lines repeat and the final line is empty', () => {
    const before = 'a\nb\na\n';
    const after = 'b\na\nb\n';
    const diff = textService.compareTexts(before, after);
    expectReconstruction(diff, before, after);
  });

  it('keeps the only change when it occurs on line 10001', () => {
    const prefix = 'same\n'.repeat(10000);
    const before = prefix + 'old';
    const after = prefix + 'new';
    const diff = textService.compareTexts(before, after);
    expect(diff.filter(line => line.type !== 'equal')).toEqual([
      { type: 'remove', value: 'old' },
      { type: 'add', value: 'new' },
    ]);
    expectReconstruction(diff, before, after);
  });

  it.each([9999, 10000, 10001])('retains all %i original lines across the cutoff', count => {
    const before = 'repeat\n'.repeat(count - 1) + 'end';
    const diff = textService.compareTexts(before, 'end');
    expectReconstruction(diff, before, 'end');
    // The shared final line is matched before the line limit applies.
    expect(diff.filter(line => line.type === 'equal')).toEqual([{ type: 'equal', value: 'end' }]);
    expect(diff.filter(line => line.type === 'remove')).toHaveLength(count - 1);
  });

  describe('one-line edits in 1,000 distinct lines', () => {
    const lines = Array.from({ length: 1000 }, (_, i) => `Line ${i + 1}`);
    const original = lines.join('\n');
    const counts = (diff: DiffResult[]) => ({
      added: diff.filter(line => line.type === 'add').length,
      removed: diff.filter(line => line.type === 'remove').length,
      unchanged: diff.filter(line => line.type === 'equal').length,
    });
    const withLine = (at: number) => [...lines.slice(0, at), 'New heading', ...lines.slice(at)].join('\n');
    const withoutLine = (at: number) => [...lines.slice(0, at), ...lines.slice(at + 1)].join('\n');

    it.each([0, 500, 1000])('inserting one line at index %i adds exactly one line', at => {
      const modified = withLine(at);
      const diff = textService.compareTexts(original, modified);
      expect(counts(diff)).toEqual({ added: 1, removed: 0, unchanged: 1000 });
      expect(diff[at]).toEqual({ type: 'add', value: 'New heading' });
      expectReconstruction(diff, original, modified);
    });

    it.each([0, 500, 999])('removing the line at index %i removes exactly one line', at => {
      const modified = withoutLine(at);
      const diff = textService.compareTexts(original, modified);
      expect(counts(diff)).toEqual({ added: 0, removed: 1, unchanged: 999 });
      expect(diff[at]).toEqual({ type: 'remove', value: lines[at] });
      expectReconstruction(diff, original, modified);
    });
  });

  it('keeps the shared prefix and suffix around a fully rewritten middle', () => {
    const middle1 = Array.from({ length: 1000 }, (_, i) => `a${i}`);
    const middle2 = Array.from({ length: 1000 }, (_, i) => `b${i}`);
    const head = Array.from({ length: 3000 }, (_, i) => `head ${i}`);
    const tail = Array.from({ length: 3000 }, (_, i) => `tail ${i}`);
    const before = [...head, ...middle1, ...tail].join('\n');
    const after = [...head, ...middle2, ...tail].join('\n');
    const diff = textService.compareTexts(before, after);
    expect(diff.slice(0, 3000).every(line => line.type === 'equal')).toBe(true);
    expect(diff.slice(-3000).every(line => line.type === 'equal')).toBe(true);
    expect(diff.slice(3000, 4000).every(line => line.type === 'remove')).toBe(true);
    expect(diff.slice(4000, 5000).every(line => line.type === 'add')).toBe(true);
    expect(diff).toHaveLength(8000);
    expectReconstruction(diff, before, after);
  });

  it('aligns a shifted run of repeated lines instead of comparing by position', () => {
    const common = 'repeat\n'.repeat(999);
    const before = 'first\n' + common.slice(0, -1);
    const after = common + 'last';
    const diff = textService.compareTexts(before, after);
    expect(diff.filter(line => line.type === 'equal')).toHaveLength(999);
    expectReconstruction(diff, before, after);
  });

  it('reconstructs unequal repeated tails including terminal empty lines', () => {
    const prefix = 'a\nb\n'.repeat(6000);
    const before = prefix + 'b\na\nb\n\n';
    const after = prefix + 'a\nb\na\nb\nb\n\n\n';
    const diff = textService.compareTexts(before, after);
    expectReconstruction(diff, before, after);
  });

  it.each([true, false])('keeps every line when one input is large and the other unrelated: %s', largeFirst => {
    const large = Array(10001).fill('same').join('\n');
    const small = 'changed';
    const before = largeFirst ? large : small;
    const after = largeFirst ? small : large;
    const diff = textService.compareTexts(before, after);
    expect(diff).toHaveLength(10002);
    expect(diff.filter(line => line.type === 'equal')).toHaveLength(0);
    expect(diff.filter(line => line.value === 'changed')).toEqual([
      { type: largeFirst ? 'add' : 'remove', value: 'changed' },
    ]);
    expectReconstruction(diff, before, after);
  });

  describe('sparse edits in large documents', () => {
    const numbered = (count: number) => Array.from({ length: count }, (_, i) => `Line ${i + 1}`);
    const counts = (diff: DiffResult[]) => ({
      added: diff.filter(line => line.type === 'add').length,
      removed: diff.filter(line => line.type === 'remove').length,
      unchanged: diff.filter(line => line.type === 'equal').length,
    });

    it('keeps 999 lines for a new heading plus a changed last line in 1,000 lines', () => {
      const lines = numbered(1000);
      const before = lines.join('\n');
      const after = ['New heading', ...lines.slice(0, -1), 'Line 1000 changed'].join('\n');
      const diff = textService.compareTexts(before, after);
      expect(counts(diff)).toEqual({ added: 2, removed: 1, unchanged: 999 });
      expect(diff[0]).toEqual({ type: 'add', value: 'New heading' });
      expect(diff.slice(-2)).toEqual([
        { type: 'remove', value: 'Line 1000' },
        { type: 'add', value: 'Line 1000 changed' },
      ]);
      expectReconstruction(diff, before, after);
    });

    it('keeps 1,999 lines for an edit near each end of 2,000 lines', () => {
      const lines = numbered(2000);
      const before = lines.join('\n');
      const edited = [...lines];
      edited[1990] = 'Line 1991 changed';
      edited.splice(5, 0, 'Inserted near the top');
      const after = edited.join('\n');
      const diff = textService.compareTexts(before, after);
      expect(counts(diff)).toEqual({ added: 2, removed: 1, unchanged: 1999 });
      expect(diff[5]).toEqual({ type: 'add', value: 'Inserted near the top' });
      expectReconstruction(diff, before, after);
    });

    it('keeps 10,000 lines for a heading and a final edit in 10,001 lines', () => {
      const lines = numbered(10001);
      const before = lines.join('\n');
      const after = ['New heading', ...lines.slice(0, -1), 'Line 10001 changed'].join('\n');
      const diff = textService.compareTexts(before, after);
      expect(counts(diff)).toEqual({ added: 2, removed: 1, unchanged: 10000 });
      expectReconstruction(diff, before, after);
    });

    it('finds a longest common subsequence for small random edits', () => {
      let seed = 7;
      const random = (limit: number) => {
        seed = (seed * 1103515245 + 12345) % 2147483648;
        return Math.floor(seed / 65536) % limit;
      };
      const lcsLength = (x: string[], y: string[]) => {
        const row = new Array(y.length + 1).fill(0);
        for (let i = 1; i <= x.length; i++) {
          let diagonal = 0;
          for (let j = 1; j <= y.length; j++) {
            const above = row[j];
            row[j] = x[i - 1] === y[j - 1] ? diagonal + 1 : Math.max(row[j], row[j - 1]);
            diagonal = above;
          }
        }
        return row[y.length];
      };
      for (let trial = 0; trial < 300; trial++) {
        const x = Array.from({ length: random(30) }, () => String.fromCharCode(97 + random(4)));
        const y = Array.from({ length: random(30) }, () => String.fromCharCode(97 + random(4)));
        const diff = textService.compareTexts(x.join('\n'), y.join('\n'));
        expectReconstruction(diff, x.join('\n'), y.join('\n'));
        expect(counts(diff).unchanged).toBe(lcsLength(x.join('\n').split('\n'), y.join('\n').split('\n')));
      }
    });

    it('keeps every line of two unrelated 20,000-line inputs', () => {
      const before = Array.from({ length: 20000 }, (_, i) => `left ${i}`).join('\n');
      const after = Array.from({ length: 20000 }, (_, i) => `right ${i}`).join('\n');
      const diff = textService.compareTexts(before, after);
      expect(counts(diff)).toEqual({ added: 20000, removed: 20000, unchanged: 0 });
      expectReconstruction(diff, before, after);
    });
  });

  it.each([130, 131, 200, 201])('rounds reading and speaking estimates at %i words', count => {
    const result = textService.wordCount(Array(count).fill('word').join(' '));
    expect(result.readingTimeMinutes).toBe(count <= 200 ? 1 : 2);
    expect(result.speakingTimeMinutes).toBe(count <= 130 ? 1 : 2);
  });
});
