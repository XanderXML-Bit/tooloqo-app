import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PDFDocument, degrees, rgb } from 'pdf-lib';

// PDF coordinates start at the lower left, before page rotation.
const pages = [
  [96, 64, 0],
  [64, 96, 90],
  [80, 112, 0],
];
const documents = {
  'plates.pdf': [
    [
      [8, 40, 24, 16, 'ff0000'],
      [64, 8, 16, 24, '0000ff'],
    ],
    [
      [8, 56, 16, 24, '00ff00'],
      [40, 8, 16, 32, 'ff00ff'],
    ],
    [
      [8, 16, 16, 32, '00ffff'],
      [48, 80, 24, 16, 'ff8000'],
    ],
  ],
  'recheck.pdf.v2.PDF': [
    [
      [16, 8, 32, 16, '8000ff'],
      [72, 32, 16, 24, '008040'],
    ],
    [
      [32, 48, 24, 32, '0000ff'],
      [8, 16, 16, 24, 'ff8000'],
    ],
    [
      [40, 16, 24, 16, 'ff0000'],
      [8, 64, 16, 40, '008080'],
    ],
  ],
};
for (const [name, marks] of Object.entries(documents)) {
  const pdf = await PDFDocument.create({ updateMetadata: false });
  for (const [i, [width, height, rotation]] of pages.entries()) {
    const page = pdf.addPage([width, height]);
    page.setRotation(degrees(rotation));
    for (const [x, y, w, h, hex] of marks[i]) {
      const color = rgb(
        ...hex.match(/../g).map((value) => parseInt(value, 16) / 255),
      );
      page.drawRectangle({ x, y, width: w, height: h, color });
    }
  }
  writeFileSync(join(process.argv[2], name), await pdf.save());
}
