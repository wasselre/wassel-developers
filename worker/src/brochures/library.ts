/**
 * brochure_ingest: one PDF a person added to the brochure library (another company's brochure, a file in
 * Files) becomes page pictures the reading can look at (plan AI-24). No model is called: the pages are drawn
 * with pdftoppm (pdfToImages.ts), up to MAX_LIBRARY_PAGES spread over the brochure, and kept as JPEGs in the
 * private bucket brochure-library. The PDF's own text is not trusted (read.ts), so none is stored.
 */
import { pdfToImages } from '../pdfToImages.js';
import { downloadFile } from '../studioDesigner/context.js';
import { imageSize, toJpeg } from '../studioDesigner/img.js';
import { LIBRARY_BUCKET, type JobCtx } from './context.js';

export const MAX_LIBRARY_PAGES = 60;

export function orientationOf(w: number, h: number): 'portrait' | 'landscape' | 'square' | null {
  if (!w || !h) return null;
  const r = w / h;
  return r > 1.08 ? 'landscape' : r < 0.92 ? 'portrait' : 'square';
}

export async function runBrochureIngest(ctx: JobCtx): Promise<Record<string, unknown>> {
  const { sb, job } = ctx;
  const id = String(job.input.source_id ?? '');
  const r = await sb.from('mos_brochure_sources').select('id, file_id, status').eq('id', id).maybeSingle();
  if (r.error) throw new Error(`library brochure read failed: ${r.error.message}`);
  const src = r.data as { id: string; file_id: string; status: string } | null;
  if (!src) throw new Error(`library brochure ${id} not found`);
  if (src.status === 'archived') return { archived: true };
  await ctx.step('brochure:pages');
  const f = await downloadFile(sb, src.file_id);
  if (f.mime !== 'application/pdf') throw new Error('the library file is not a PDF');
  const pages = await pdfToImages(new Uint8Array(f.bytes), { dpi: 100, maxPages: MAX_LIBRARY_PAGES, oversampleStrategy: 'evenly' });
  if (!pages.length) throw new Error('the PDF has no pages that could be drawn');
  let orientation: string | null = null;
  for (const p of pages) {
    const jpeg = await toJpeg(Buffer.from(p.bytes), 84, 1600);
    const size = await imageSize(jpeg);
    orientation ??= orientationOf(size.w, size.h);
    const path = `${src.id}/p${String(p.pageNumber).padStart(3, '0')}.jpg`;
    const up = await sb.storage.from(LIBRARY_BUCKET).upload(path, jpeg, { contentType: 'image/jpeg', upsert: true });
    if (up.error) throw new Error(`page picture upload failed: ${up.error.message}`);
    const row = await sb.from('mos_brochure_source_pages').upsert({ source_id: src.id, page_no: p.pageNumber, image_path: path, width: size.w, height: size.h });
    if (row.error) throw new Error(`page row write failed: ${row.error.message}`);
  }
  const done = await sb.from('mos_brochure_sources').update({ status: 'ready', pages: pages.length, orientation, error: null, updated_at: new Date().toISOString() }).eq('id', src.id);
  if (done.error) throw new Error(`library brochure update failed: ${done.error.message}`);
  return { pages: pages.length };
}
