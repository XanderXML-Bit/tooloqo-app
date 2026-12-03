export interface WordCountResult {
  characters: number;
  charactersNoSpaces: number;
  words: number;
  sentences: number;
  paragraphs: number;
  readingTimeMinutes: number;
  speakingTimeMinutes: number;
}

export type CaseType = 'upper' | 'lower' | 'title' | 'sentence' | 'toggle';

export interface DiffResult {
  type: 'equal' | 'add' | 'remove';
  value: string;
}

export const READING_WORDS_PER_MINUTE = 200;
export const SPEAKING_WORDS_PER_MINUTE = 130;
let graphemes: Intl.Segmenter;

export const textService = {
  /**
   * Count words, characters, sentences, etc.
   */
  wordCount: (text: string): WordCountResult => {
    const trimmedText = text.trim();

    graphemes ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
    let characters = 0;
    let charactersNoSpaces = 0;
    for (const { segment } of graphemes.segment(text)) {
      characters++;
      if (/\S/.test(segment)) charactersNoSpaces++;
    }

    // Count words (split by whitespace)
    const words = trimmedText.split(/\s+/).filter((word) => word.length > 0).length;

    // Count sentences (split by . ! ?)
    const sentences = trimmedText
      .split(/[.!?]+/)
      .filter((s) => s.trim().length > 0).length;

    // Count paragraphs (split by double newlines or more)
    const paragraphs = trimmedText
      .split(/\n\s*\n/)
      .filter((p) => p.trim().length > 0).length;

    const readingTimeMinutes = Math.ceil(words / READING_WORDS_PER_MINUTE);
    const speakingTimeMinutes = Math.ceil(words / SPEAKING_WORDS_PER_MINUTE);

    return {
      characters,
      charactersNoSpaces,
      words,
      sentences,
      paragraphs,
      readingTimeMinutes,
      speakingTimeMinutes,
    };
  },

  /**
   * Convert text case
   */
  convertCase: (text: string, caseType: CaseType): string => {
    switch (caseType) {
      case 'upper':
        return text.toUpperCase();

      case 'lower':
        return text.toLowerCase();

      case 'title':
        return text.replace(
          /([\p{L}\p{N}_])\S*/gu,
          (word, initial: string) => {
            // Lowercase the whole word so final sigma can see the initial.
            const lowerWord = word.toLowerCase();
            return initial.toUpperCase() + lowerWord.slice(initial.toLowerCase().length);
          }
        );

      case 'sentence':
        return text
          .toLowerCase()
          .replace(/(?:^|[.!?])\s*[\p{L}\p{N}_]/gu, (c) => c.toUpperCase());

      case 'toggle':
        return text.replace(/./gsu, (char) =>
          char === char.toUpperCase() ? char.toLowerCase() : char.toUpperCase()
        );

      default:
        return text;
    }
  },

  /**
   * Compare two texts and return differences
   */
  compareTexts: (text1: string, text2: string): DiffResult[] => {
    return diffLines(text1.split('\n'), text2.split('\n'));
  },
};

/**
 * Total diagonal steps the alignment may spend, summed over the whole
 * comparison. Memory is linear in the line count whatever this value is.
 */
const ALIGNMENT_WORK_BUDGET = 40_000_000;
const MIN_EDIT_COST_LIMIT = 256;
const MAX_EDIT_COST_LIMIT = 4096;

/**
 * Line diff using Myers' linear-space algorithm (the "middle snake" search,
 * as in GNU diff). Memory stays O(N + M). When a region needs more than the
 * cost limit in edits, the search splits it at the furthest point reached
 * instead of finishing the exact search. That keeps time bounded and still
 * matches every unchanged run it has reached, so sparse edits in a large
 * file are never compared line by line by position.
 */
function diffLines(lines1: string[], lines2: string[]): DiffResult[] {
  // Intern lines so the search compares integers.
  const ids = new Map<string, number>();
  const toIds = (lines: string[]) => {
    const out = new Int32Array(lines.length);
    for (let i = 0; i < lines.length; i++) {
      let id = ids.get(lines[i]);
      if (id === undefined) {
        id = ids.size;
        ids.set(lines[i], id);
      }
      out[i] = id;
    }
    return out;
  };
  const a = toIds(lines1);
  const b = toIds(lines2);
  const changedA = new Uint8Array(a.length);
  const changedB = new Uint8Array(b.length);
  markChanges(a, b, changedA, changedB);

  const results: DiffResult[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && !changedA[i] && !changedB[j]) {
      results.push({ type: 'equal', value: lines1[i] });
      i++;
      j++;
      continue;
    }
    while (i < a.length && changedA[i]) results.push({ type: 'remove', value: lines1[i++] });
    while (j < b.length && changedB[j]) results.push({ type: 'add', value: lines2[j++] });
  }
  return results;
}

function markChanges(a: Int32Array, b: Int32Array, changedA: Uint8Array, changedB: Uint8Array) {
  const n = a.length;
  const m = b.length;
  // Diagonal k = x - y runs from -m to n; the arrays also hold one guard
  // diagonal on each side.
  const offset = m + 1;
  const fd = new Int32Array(n + m + 3);
  const bd = new Int32Array(n + m + 3);
  const costLimit = Math.min(
    MAX_EDIT_COST_LIMIT,
    Math.max(MIN_EDIT_COST_LIMIT, Math.floor(ALIGNMENT_WORK_BUDGET / Math.max(1, n + m)))
  );
  const markAll = (xoff: number, xlim: number, yoff: number, ylim: number) => {
    for (let x = xoff; x < xlim; x++) changedA[x] = 1;
    for (let y = yoff; y < ylim; y++) changedB[y] = 1;
  };

  // An explicit stack avoids deep recursion on heavily edited inputs.
  const stack: number[] = [0, n, 0, m];
  while (stack.length > 0) {
    let ylim = stack.pop()!;
    let yoff = stack.pop()!;
    let xlim = stack.pop()!;
    let xoff = stack.pop()!;

    while (xoff < xlim && yoff < ylim && a[xoff] === b[yoff]) {
      xoff++;
      yoff++;
    }
    while (xlim > xoff && ylim > yoff && a[xlim - 1] === b[ylim - 1]) {
      xlim--;
      ylim--;
    }
    if (xoff === xlim || yoff === ylim) {
      markAll(xoff, xlim, yoff, ylim);
      continue;
    }

    const split = middleSnake(a, b, xoff, xlim, yoff, ylim, fd, bd, offset, costLimit);
    const [xmid, ymid] = split;
    const atStart = xmid === xoff && ymid === yoff;
    const atEnd = xmid === xlim && ymid === ylim;
    if (atStart || atEnd) {
      // Defensive: a split must shrink the region. Never loop forever.
      markAll(xoff, xlim, yoff, ylim);
      continue;
    }
    stack.push(xoff, xmid, yoff, ymid, xmid, xlim, ymid, ylim);
  }
}

/**
 * Find a point on an optimal edit path through a[xoff..xlim) and
 * b[yoff..ylim), or an approximate split once the cost limit is reached.
 * Both ranges are non-empty and differ in their first and last lines.
 */
function middleSnake(
  a: Int32Array,
  b: Int32Array,
  xoff: number,
  xlim: number,
  yoff: number,
  ylim: number,
  fd: Int32Array,
  bd: Int32Array,
  offset: number,
  costLimit: number
): [number, number] {
  const dmin = xoff - ylim;
  const dmax = xlim - yoff;
  const fmid = xoff - yoff;
  const bmid = xlim - ylim;
  let fmin = fmid;
  let fmax = fmid;
  let bmin = bmid;
  let bmax = bmid;
  const odd = ((fmid - bmid) & 1) !== 0;
  const NONE_F = -1;
  const NONE_B = 0x7fffffff;

  fd[offset + fmid] = xoff;
  bd[offset + bmid] = xlim;

  for (let cost = 1; ; cost++) {
    // Extend the forward search by one edit.
    if (fmin > dmin) fd[offset + --fmin - 1] = NONE_F;
    else fmin++;
    if (fmax < dmax) fd[offset + ++fmax + 1] = NONE_F;
    else fmax--;
    for (let d = fmax; d >= fmin; d -= 2) {
      const tlo = fd[offset + d - 1];
      const thi = fd[offset + d + 1];
      let x = tlo >= thi ? tlo + 1 : thi;
      let y = x - d;
      while (x < xlim && y < ylim && a[x] === b[y]) {
        x++;
        y++;
      }
      fd[offset + d] = x;
      if (odd && bmin <= d && d <= bmax && bd[offset + d] <= x) return [x, y];
    }

    // Extend the backward search by one edit.
    if (bmin > dmin) bd[offset + --bmin - 1] = NONE_B;
    else bmin++;
    if (bmax < dmax) bd[offset + ++bmax + 1] = NONE_B;
    else bmax--;
    for (let d = bmax; d >= bmin; d -= 2) {
      const tlo = bd[offset + d - 1];
      const thi = bd[offset + d + 1];
      let x = tlo < thi ? tlo : thi - 1;
      let y = x - d;
      while (x > xoff && y > yoff && a[x - 1] === b[y - 1]) {
        x--;
        y--;
      }
      bd[offset + d] = x;
      if (!odd && fmin <= d && d <= fmax && x <= fd[offset + d]) return [x, y];
    }

    if (cost >= costLimit) {
      // Too expensive to finish exactly: split at whichever search reached
      // further, so the matches found so far are kept.
      let fxybest = -1;
      let fxbest = xoff;
      for (let d = fmax; d >= fmin; d -= 2) {
        let x = Math.min(fd[offset + d], xlim);
        let y = x - d;
        if (ylim < y) {
          x = ylim + d;
          y = ylim;
        }
        if (fxybest < x + y) {
          fxybest = x + y;
          fxbest = x;
        }
      }
      let bxybest = NONE_B;
      let bxbest = xlim;
      for (let d = bmax; d >= bmin; d -= 2) {
        let x = Math.max(xoff, bd[offset + d]);
        let y = x - d;
        if (y < yoff) {
          x = yoff + d;
          y = yoff;
        }
        if (x + y < bxybest) {
          bxybest = x + y;
          bxbest = x;
        }
      }
      return xlim + ylim - bxybest < fxybest - (xoff + yoff)
        ? [fxbest, fxybest - fxbest]
        : [bxbest, bxybest - bxbest];
    }
  }
}
