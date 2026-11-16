/**
 * Synthetic sample files for the proof harness's own tests: no company file, no real project.
 * A text PDF, a "scanned" PDF (a page with no text layer), a Word file, a PowerPoint file and a picture,
 * with the answers a good reading should give (expected.json).
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { writeZip } from '../../../worker/src/fileAi/reader/zip.js';

// sharp is a dependency of the worker package only.
const sharp = createRequire(new URL('../../../worker/package.json', import.meta.url))('sharp') as (input?: unknown) => any;

export interface Expected {
  file: string;
  kind: 'pdf' | 'document' | 'image';
  primary_category: string;
  asset_nature?: string;
  subjects?: string[];
  names?: string[];
}

/** A PDF whose pages each hold the given text lines (empty = a page with no text layer). */
export function simplePdf(pages: string[][]): Buffer {
  const objs: string[] = [];
  const add = (s: string) => { objs.push(s); return objs.length; };
  const catalog = add(''); const tree = add('');
  const font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const kids: number[] = [];
  for (const lines of pages) {
    const stream = lines.length ? `BT /F1 14 Tf 72 720 Td ${lines.map((l) => `(${l.replace(/[()\\]/g, '')}) Tj 0 -20 Td`).join(' ')} ET` : '0.8 g 72 72 468 648 re f';
    const content = add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    kids.push(add(`<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${content} 0 R >>`));
  }
  objs[catalog - 1] = `<< /Type /Catalog /Pages ${tree} 0 R >>`;
  objs[tree - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
  let body = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => { offsets.push(Buffer.byteLength(body, 'latin1')); body += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = Buffer.byteLength(body, 'latin1');
  body += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  body += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, 'latin1');
}

export async function writeSamples(dir: string): Promise<Expected[]> {
  await mkdir(dir, { recursive: true });
  const prose = 'Synthetic Heights is a residential project with apartments and villas, gardens and a walking track for residents.';
  const files: Array<[string, Buffer]> = [
    ['brochure.pdf', simplePdf([[ 'Synthetic Heights', prose, 'Apartments from 120 m2' ], [ prose, 'Amenities: pool, gym, mosque' ], [ 'Contact the sales office' ]])],
    ['scanned-plan.pdf', simplePdf([[], [ 'Ground floor plan 3.40 4.20 2.10 5.00 scale 1:100' ]])],
    ['handover.docx', writeZip([{ name: 'word/document.xml', data: `<w:document><w:body><w:p><w:r><w:t>Synthetic Heights handover schedule</w:t></w:r></w:p><w:p><w:r><w:t>${prose}</w:t></w:r></w:p></w:body></w:document>` }])],
    ['units.pptx', writeZip([
      { name: 'ppt/slides/slide1.xml', data: `<p:sld><a:p><a:r><a:t>Synthetic Heights unit types</a:t></a:r></a:p><a:p><a:r><a:t>${prose}</a:t></a:r></a:p></p:sld>` },
      { name: 'ppt/slides/slide2.xml', data: '<p:sld><a:blip r:embed="rId1"/></p:sld>' },
      { name: 'ppt/slides/_rels/slide2.xml.rels', data: '<Relationships><Relationship Id="rId1" Target="../media/plan.png"/></Relationships>' },
      { name: 'ppt/media/plan.png', data: await sharp({ create: { width: 900, height: 700, channels: 3, background: '#ffffff' } }).png().toBuffer() },
    ])],
    ['facade.jpg', await sharp({ create: { width: 1200, height: 800, channels: 3, background: '#c9b28f' } }).jpeg().toBuffer()],
  ];
  for (const [name, data] of files) await writeFile(join(dir, name), data);
  const expected: Expected[] = [
    { file: 'brochure.pdf', kind: 'pdf', primary_category: 'brochure', names: ['Synthetic Heights'] },
    { file: 'scanned-plan.pdf', kind: 'pdf', primary_category: 'unit_plan', asset_nature: 'graphic_design' },
    { file: 'handover.docx', kind: 'document', primary_category: 'design', names: ['Synthetic Heights'] },
    { file: 'units.pptx', kind: 'document', primary_category: 'unit_plan', names: ['Synthetic Heights'] },
    { file: 'facade.jpg', kind: 'image', primary_category: 'raw_photo', asset_nature: 'real' },
  ];
  await writeFile(join(dir, 'expected.json'), JSON.stringify(expected, null, 2));
  return expected;
}
