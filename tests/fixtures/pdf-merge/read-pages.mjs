// Read the downloaded bytes with PDF.js, independently of the pdf-lib merger.
import { readFileSync } from 'node:fs';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

const pdf = await getDocument({ data: new Uint8Array(readFileSync(0)), verbosity: 0 }).promise;
const markers = [];
for (let i = 1; i <= pdf.numPages; i++) {
  const page = await pdf.getPage(i);
  const { items } = await page.getTextContent();
  markers.push(items.map(item => item.str).join(''));
}
process.stdout.write(JSON.stringify(markers));
await pdf.destroy();
