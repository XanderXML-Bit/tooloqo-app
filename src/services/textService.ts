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
    const lines1 = text1.split('\n');
    const lines2 = text2.split('\n');

    // Match shared leading and trailing lines first. This is linear and keeps
    // unchanged lines aligned when one edit sits inside a large document.
    const shortest = Math.min(lines1.length, lines2.length);
    let prefix = 0;
    while (prefix < shortest && lines1[prefix] === lines2[prefix]) prefix++;
    let suffix = 0;
    while (
      suffix < shortest - prefix &&
      lines1[lines1.length - 1 - suffix] === lines2[lines2.length - 1 - suffix]
    ) {
      suffix++;
    }

    const results: DiffResult[] = [];
    for (let i = 0; i < prefix; i++) results.push({ type: 'equal', value: lines1[i] });
    // Append in a loop: spreading a large array into push() can overflow the stack.
    const middle = diffMiddle(
      lines1.slice(prefix, lines1.length - suffix),
      lines2.slice(prefix, lines2.length - suffix)
    );
    for (const line of middle) results.push(line);
    for (let i = lines1.length - suffix; i < lines1.length; i++) {
      results.push({ type: 'equal', value: lines1[i] });
    }
    return results;
  },
};

const MAX_LINES = 10000;
const MAX_LCS_CELLS = 1_000_000;

/**
 * Diff the lines left after trimming the common prefix and suffix. The memory
 * budget applies here: only these lines can reach the LCS table.
 */
function diffMiddle(lines1: string[], lines2: string[]): DiffResult[] {
  // Limit the alignment table, not the number of lines in the result.
  if (
    lines1.length > MAX_LINES ||
    lines2.length > MAX_LINES ||
    (lines1.length + 1) * (lines2.length + 1) > MAX_LCS_CELLS
  ) {
    return simpleDiff(lines1, lines2);
  }

  const results: DiffResult[] = [];

  // Use simple LCS-based diff for lines
  const lcs = longestCommonSubsequence(lines1, lines2);
  let i = 0;
  let j = 0;
  let lcsIndex = 0;

  while (i < lines1.length || j < lines2.length) {
    if (
      lcsIndex < lcs.length &&
      i < lines1.length &&
      lines1[i] === lcs[lcsIndex]
    ) {
      if (j < lines2.length && lines2[j] === lcs[lcsIndex]) {
        // Both match LCS - equal
        results.push({ type: 'equal', value: lines1[i] });
        i++;
        j++;
        lcsIndex++;
      } else if (j < lines2.length) {
        // Line added in text2
        results.push({ type: 'add', value: lines2[j] });
        j++;
      }
    } else if (i < lines1.length) {
      // Line removed from text1
      results.push({ type: 'remove', value: lines1[i] });
      i++;
    } else if (j < lines2.length) {
      // Line added in text2
      results.push({ type: 'add', value: lines2[j] });
      j++;
    }
  }

  return results;
}

function longestCommonSubsequence(arr1: string[], arr2: string[]): string[] {
  const m = arr1.length;
  const n = arr2.length;

  // Create DP table
  const dp: number[][] = Array(m + 1)
    .fill(null)
    .map(() => Array(n + 1).fill(0));

  // Fill DP table
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      if (arr1[i - 1] === arr2[j - 1]) {
        dp[i][j] = dp[i - 1][j - 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1]);
      }
    }
  }

  // Backtrack to find LCS
  const lcs: string[] = [];
  let i = m;
  let j = n;

  while (i > 0 && j > 0) {
    if (arr1[i - 1] === arr2[j - 1]) {
      lcs.unshift(arr1[i - 1]);
      i--;
      j--;
    } else if (dp[i - 1][j] > dp[i][j - 1]) {
      i--;
    } else {
      j--;
    }
  }

  return lcs;
}

/**
 * Simple line-by-line diff for large inputs where LCS would use too much memory.
 * Compares lines at matching indices rather than computing full LCS.
 */
function simpleDiff(lines1: string[], lines2: string[]): DiffResult[] {
  const results: DiffResult[] = [];
  const maxLen = Math.max(lines1.length, lines2.length);

  for (let i = 0; i < maxLen; i++) {
    if (i < lines1.length && i < lines2.length) {
      if (lines1[i] === lines2[i]) {
        results.push({ type: 'equal', value: lines1[i] });
      } else {
        results.push({ type: 'remove', value: lines1[i] });
        results.push({ type: 'add', value: lines2[i] });
      }
    } else if (i < lines1.length) {
      results.push({ type: 'remove', value: lines1[i] });
    } else {
      results.push({ type: 'add', value: lines2[i] });
    }
  }

  return results;
}
