/** Why each file of the test set gave what it gave: page kinds, units named, homes not proposed, the sheet mapping. */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'vitest';
import { Canvas, DOMMatrix, ImageData, Path2D } from '@napi-rs/canvas';

class NodeOffscreenCanvas extends Canvas {
  async convertToBlob(): Promise<Blob> { return new Blob([this.toBuffer('image/png')], { type: 'image/png' }); }
}
Object.assign(globalThis, { OffscreenCanvas: NodeOffscreenCanvas, DOMMatrix, ImageData, Path2D });
const SET = process.env.READER_EVAL_SET ?? join(__dirname, 'set');

it('explains each file', async () => {
  const { readPdf } = await import('../../src/lib/reader/core/pipeline');
  const { guessMapping } = await import('../../src/lib/reader/sheet');
  const XLSX = await import('xlsx');
  for (const name of (process.env.READER_EVAL_PDFS ?? '02-floor-plans.pdf,03-plans-scanned.pdf,04-brochure.pdf,07-tower-plans.pdf').split(',').filter(Boolean)) {
    const r = await readPdf(new Uint8Array(readFileSync(join(SET, name))), { pageRange: [1, 3], onImage: async (n, png) => { if (n === 1 && process.env.READER_EVAL_PICTURES) writeFileSync(join(process.env.READER_EVAL_PICTURES, name.replace('.pdf', '-p1.png')), Buffer.from(await png.arrayBuffer())); } });
    for (const p of r.pages) {
      console.log(name, p.pageNumber, p.kind, 'vision', p.needsVision, p.visionReason ?? '', 'units', p.units?.length ?? 0, 'code', p.unit?.code?.value ?? p.unit?.code ?? null,
        'unproposed', JSON.stringify((p.unproposed ?? []).map((u) => [u.reason, u.homes, u.printed.slice(0, 4)])), 'level', p.floor?.level ?? null, 'rooms', p.floor?.rooms.length ?? 0);
    }
  }
  for (const name of (process.env.READER_EVAL_SHEETS ?? '01-price-list.xlsx,06-tower-price-list.xlsx').split(',').filter(Boolean)) {
    const wb = XLSX.read(readFileSync(join(SET, name)), { type: 'buffer' });
    const sheets = Object.fromEntries(wb.SheetNames.map((n) => [n, (XLSX.utils.sheet_to_json(wb.Sheets[n]!, { header: 1, raw: false, defval: '' }) as unknown[][]).map((row) => row.map((c) => String(c ?? '')))]));
    const m = guessMapping(sheets);
    console.log(name, 'header row', m.header_row, JSON.stringify(m.columns), m.area_unit, JSON.stringify(m.status_values));
  }
});
