import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PDFDocument, PDFName, PDFString } from 'pdf-lib';

const dir = process.argv[2];
mkdirSync(dir, { recursive: true });
const designs = {
  alder: [
    [240, 310, 'leaf'],
    [320, 200, 'seed'],
  ],
  birch: [
    [355, 220, 'bark'],
    [210, 350, 'root'],
    [330, 205, 'bud'],
  ],
  cedar: [
    [280, 310, 'cone'],
    [350, 245, 'ring'],
  ],
  larch: [
    [300, 200, 'needle'],
    [225, 335, 'shoot'],
  ],
};
for (const [name, pages] of Object.entries(designs)) {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const compact = name === 'cedar' || name === 'larch';
  doc.setCreationDate(new Date('2001-02-03T04:05:06Z'));
  doc.setModificationDate(new Date('2007-08-09T10:11:12Z'));
  const info = doc.context.lookup(doc.context.trailerInfo.Info);
  info.set(PDFName.of('FixtureID'), PDFString.of(`${name} ledger`));
  if (!compact) {
    doc.setTitle(`${name} title`);
    doc.setAuthor(`${name} author`);
    doc.setSubject(`${name} subject`);
    doc.setKeywords([name, 'index']);
    doc.setProducer(`${name} producer`);
    doc.setCreator(`${name} creator`);
  }
  const xml = `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title><rdf:Alt><rdf:li xml:lang="x-default">${name} packet title</rdf:li></rdf:Alt></dc:title></rdf:Description></rdf:RDF></x:xmpmeta>`;
  const packet = doc.context.stream(xml, { Type: 'Metadata', Subtype: 'XML' });
  doc.catalog.set(PDFName.of('Metadata'), doc.context.register(packet));
  for (const [width, height, marker] of pages) {
    const page = doc.addPage([width, height]);
    page.drawText(`${name} ${marker}`, { x: 20, y: 60, size: 14 });
    const link = doc.context.obj({
      Type: 'Annot',
      Subtype: 'Link',
      Rect: [18, 56, 154, 79],
      A: {
        S: 'URI',
        URI: PDFString.of(`https://example.invalid/${name}/${marker}`),
      },
    });
    page.node.addAnnot(doc.context.register(link));
  }
  const ordered = doc.getPages();
  for (const [index, page] of ordered.entries()) {
    page.drawText('Next page', { x: 20, y: 30, size: 12 });
    const next = ordered[(index + 1) % ordered.length];
    const jump = doc.context.obj({
      Type: 'Annot',
      Subtype: 'Link',
      Rect: [18, 26, 85, 43],
      A: { S: 'GoTo', D: [next.ref, 'Fit'] },
    });
    page.node.addAnnot(doc.context.register(jump));
  }
  const bytes = await doc.save({ useObjectStreams: compact });
  writeFileSync(join(dir, `${name}.pdf`), bytes);
  // Trailing whitespace changes input size without changing the parsed document.
  if (name === 'cedar') {
    for (const [variant, padding] of [
      ['equal', 40],
      ['one-byte', 41],
    ]) {
      writeFileSync(
        join(dir, `${variant}.pdf`),
        Buffer.concat([bytes, Buffer.alloc(padding, 32)]),
      );
    }
  }
}
