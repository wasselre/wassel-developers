/**
 * The pipeline's local tools on the AI worker: poppler (pdfinfo, pdftotext, pdftoppm) for PDFs,
 * tesseract for OCR, sharp for pictures. None of them reaches the network. The image installs them
 * (infra/ai-worker/Dockerfile); elsewhere they are swapped through the interfaces in types.ts.
 */
import { spawn } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import type { ImageShrinker, OcrEngine, PdfTools } from './types.js';

export function run(cmd: string, args: string[], timeoutMs = 120_000, input?: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(`${cmd} timed out`)); }, timeoutMs);
    child.stdout.on('data', (d: Buffer) => out.push(d));
    child.stderr.on('data', (d: Buffer) => err.push(d));
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(Buffer.concat(out));
      else reject(new Error(`${cmd} exited ${code}: ${Buffer.concat(err).toString('utf8').slice(0, 300)}`));
    });
    if (input) child.stdin.end(input); else child.stdin.end();
  });
}

export const popplerTools: PdfTools = {
  name: 'poppler',
  async pageCount(pdf) {
    const info = (await run('pdfinfo', [pdf], 60_000)).toString('utf8');
    const n = Number(/^Pages:\s+(\d+)/m.exec(info)?.[1]);
    if (!Number.isFinite(n) || n < 1) throw new Error('pdfinfo found no pages');
    return n;
  },
  async pageTexts(pdf, first, last) {
    const text = (await run('pdftotext', ['-f', String(first), '-l', String(last), '-layout', '-enc', 'UTF-8', pdf, '-'])).toString('utf8');
    const pages = text.split('\f');
    return Array.from({ length: last - first + 1 }, (_, i) => (pages[i] ?? '').replace(/[ \t]+\n/g, '\n').trim());
  },
  async renderPages(pdf, first, last, dpi) {
    const dir = await mkdtemp(join(tmpdir(), 'fileai-pages-'));
    try {
      await run('pdftoppm', ['-f', String(first), '-l', String(last), '-r', String(dpi), '-jpeg', '-jpegopt', 'quality=70', pdf, join(dir, 'p')], 300_000);
      const names = (await readdir(dir)).filter((n) => n.endsWith('.jpg'))
        .sort((a, b) => Number(/-(\d+)\.jpg$/.exec(a)?.[1]) - Number(/-(\d+)\.jpg$/.exec(b)?.[1]));
      return Promise.all(names.map((n) => readFile(join(dir, n))));
    } finally { await rm(dir, { recursive: true, force: true }); }
  },
};

export const tesseractOcr: OcrEngine = {
  name: 'tesseract',
  async recognize(image, languages) {
    const dir = await mkdtemp(join(tmpdir(), 'fileai-ocr-'));
    try {
      const path = join(dir, 'page.jpg');
      await writeFile(path, image);
      return (await run('tesseract', [path, 'stdout', '-l', languages, '--psm', '3'], 120_000)).toString('utf8').trim();
    } catch (e) {
      console.warn(`[file-ai] OCR failed: ${e instanceof Error ? e.message : String(e)}`);
      return '';
    } finally { await rm(dir, { recursive: true, force: true }); }
  },
};

export const noOcr: OcrEngine = { name: 'none', recognize: async () => '' };

export const sharpShrinker: ImageShrinker = async (bytes, longEdgePx) => {
  try {
    const img = sharp(bytes, { failOn: 'none', limitInputPixels: 200_000_000 }).rotate();
    const meta = await img.metadata();
    const jpeg = await img.resize({ width: longEdgePx, height: longEdgePx, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' }).jpeg({ quality: 72 }).toBuffer();
    return { jpeg, width: meta.width ?? 0, height: meta.height ?? 0 };
  } catch { return null; }
};
