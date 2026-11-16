/**
 * A stand-in PDF tool for machines without poppler: reads the uncompressed text strings of each page
 * (the harness's own synthetic PDFs) and renders every page as a plain white picture. It is a
 * pluggable choice for the harness's tests only; real files need --pdf poppler.
 */
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import type { PdfTools } from '../../../worker/src/fileAi/reader/types.js';

const sharp = createRequire(new URL('../../../worker/package.json', import.meta.url))('sharp') as (input?: unknown) => any;

async function pages(path: string): Promise<string[]> {
  const pdf = (await readFile(path)).toString('latin1');
  const objects = new Map<number, string>();
  for (const m of pdf.matchAll(/(\d+) 0 obj\n([\s\S]*?)\nendobj/g)) objects.set(Number(m[1]), m[2]!);
  const kids = /\/Kids \[([^\]]*)\]/.exec(pdf)?.[1]?.match(/\d+(?= 0 R)/g)?.map(Number) ?? [];
  return kids.map((k) => {
    const content = Number(/\/Contents (\d+) 0 R/.exec(objects.get(k) ?? '')?.[1]);
    return [...(objects.get(content) ?? '').matchAll(/\(([^)]*)\) Tj/g)].map((m) => m[1]).join('\n');
  });
}

export const naivePdfTools: PdfTools = {
  name: 'naive-js',
  pageCount: async (path) => (await pages(path)).length,
  pageTexts: async (path, first, last) => (await pages(path)).slice(first - 1, last),
  renderPages: async (_path, first, last) => Promise.all(Array.from({ length: last - first + 1 },
    () => sharp({ create: { width: 612, height: 792, channels: 3, background: '#ffffff' } }).jpeg().toBuffer() as Promise<Buffer>)),
};
