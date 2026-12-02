import { describe, expect, it } from 'vitest';
import { textService, type CaseType } from '@/services/textService';

const corpus = [
  {
    name: 'accented Latin initial',
    input: 'éCOLE, déjà-vU',
    upper: 'ÉCOLE, DÉJÀ-VU',
    lower: 'école, déjà-vu',
    title: 'École, Déjà-vu',
    sentence: 'École, déjà-vu',
    toggle: 'École, DÉJÀ-Vu',
  },
  {
    name: 'Cyrillic sentence starts',
    input: '  пРИВЕТ, мИР!\tёЖ?\nдА.  ',
    upper: '  ПРИВЕТ, МИР!\tЁЖ?\nДА.  ',
    lower: '  привет, мир!\tёж?\nда.  ',
    title: '  Привет, Мир!\tЁж?\nДа.  ',
    sentence: '  Привет, мир!\tЁж?\nДа.  ',
    toggle: '  Привет, Мир!\tЁж?\nДа.  ',
  },
  {
    name: 'Deseret letters next to emoji',
    input: '𐐨𐐀🙂 👩‍💻',
    upper: '𐐀𐐀🙂 👩‍💻',
    lower: '𐐨𐐨🙂 👩‍💻',
    title: '𐐀𐐨🙂 👩‍💻',
    sentence: '𐐀𐐨🙂 👩‍💻',
    toggle: '𐐀𐐨🙂 👩‍💻',
  },
  {
    name: 'decomposed accents and uncased scripts',
    input: 'e\u0301LAN　東京ABC.\r\nعربي e\u0301',
    upper: 'E\u0301LAN　東京ABC.\r\nعربي E\u0301',
    lower: 'e\u0301lan　東京abc.\r\nعربي e\u0301',
    title: 'E\u0301lan　東京abc.\r\nعربي E\u0301',
    sentence: 'E\u0301lan　東京abc.\r\nعربي e\u0301',
    toggle: 'E\u0301lan　東京abc.\r\nعربي E\u0301',
  },
  {
    name: 'sharp s expands when uppercased',
    input: 'ßETA straße',
    upper: 'SSETA STRASSE',
    lower: 'ßeta straße',
    title: 'SSeta Straße',
    sentence: 'SSeta straße',
    toggle: 'SSeta STRASSE',
  },
  {
    name: 'ASCII quotes, punctuation, digits, and underscore',
    input: '"hI-tHERE" _ABC 2FAST. nEXT?yes!',
    upper: '"HI-THERE" _ABC 2FAST. NEXT?YES!',
    lower: '"hi-there" _abc 2fast. next?yes!',
    title: '"Hi-there" _abc 2fast. Next?yes!',
    sentence: '"hi-there" _abc 2fast. Next?Yes!',
    toggle: '"Hi-There" _abc 2fast. Next?YES!',
  },
] satisfies Array<{ name: string; input: string } & Record<CaseType, string>>;

for (const mode of ['upper', 'lower', 'title', 'sentence', 'toggle'] as const) {
  describe(`convertCase ${mode}`, () => {
    it.each(corpus)('$name', (row) => {
      expect(textService.convertCase(row.input, mode)).toBe(row[mode]);
    });
  });
}
