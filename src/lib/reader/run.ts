/**
 * Reads a set of uploaded files into review rows, in the browser. Code reads every page it can
 * (pdf.js text, drawings, Excel); only pages code cannot read go to the AI, one at a time, and
 * one-home plans get a room count by kind. Progress is reported after every page, so a long
 * file fills the table as it goes. A refusal from the company's switch, plan or AI budget stops
 * the AI steps for the rest of the run; the pages code read are still proposed.
 */
import { fuse, type SourcePage } from './core/fuse';
import { withPriceColumn } from './core/priceColumn';
import { withAreaCheck } from './core/areaCheck';
import { readPdf, type PageResult, type VisionCounts, type VisionUnit } from './core/pipeline';
import { pageJpeg, readerStep, ReaderStepError } from './api';
import { proposalsToRows, type ReadContext } from './apply';
import { loadSheets, sheetPreview, sheetRows, type Grid, type SheetMapping } from './sheet';
import { fileKey, keepAnswer, keptAnswer } from './localStore';
import { UNREAD_EXTENSIONS, type ReaderFileState, type ReaderRow } from './rows';
import type { WashroomCounts } from './rules';

interface PageReadAnswer {
  document_type: string;
  summary: string;
  fields: { field_name: string; printed_label: string; value: string; confidence: string }[];
  units: (VisionUnit & { price_includes_tax: boolean | null })[];
}
interface RoomCountAnswer {
  is_floor_plan: boolean; bedrooms: number; full_bathrooms: number; ensuite_bathrooms: number; guest_toilets: number; maid_bathrooms: number;
  kitchens: number; living_rooms: number; maid_rooms: number; balconies: number; notes: string;
}

export interface RunProgress { files: ReaderFileState[]; rows: ReaderRow[]; stopped: string | null; retryAt?: string | null }
export interface RunResult extends RunProgress {
  /** Page pictures for the evidence close-ups, by `file name:page`. */
  pictures: Map<string, Blob>;
  /** What the AI read off licences and other papers, by file name. */
  documents: { fileName: string; page: number; type: string; fields: PageReadAnswer['fields'] }[];
}

const KIND_OF_DOCUMENT: Record<string, PageResult['kind']> = { price_list: 'price_list', brochure: 'brochure', floor_plan: 'floor_plan', availability: 'price_list', other: 'unknown' };
const IMAGE = /\.(jpe?g|png|webp)$/i;
const SHEET = /\.(xlsx|xls|csv)$/i;
const PDF = /\.pdf$/i;
const MM_PER_POINT = 25.4 / 72;

const extOf = (name: string): string => (name.match(/\.[^.]+$/)?.[0] ?? '').toLowerCase();

/** One home's plan: a unit layout, or a floor plan of one level that names at most one unit. */
const oneHome = (p: PageResult): boolean => p.kind === 'unit_layout' || (p.kind === 'floor_plan' && p.floor?.level !== 'all' && (p.units?.length ?? 0) <= 1 && (p.visionUnits?.length ?? 0) <= 1);

export async function readFiles(input: {
  projectId: string;
  files: File[];
  ar: boolean;
  signal?: AbortSignal;
  onProgress?: (progress: RunProgress) => void;
  /**
   * Import without the AI: spreadsheets are mapped by the person through this step, PDF text pages are
   * read by code, and a page or picture that needs the AI is left with a plain note. Null skips the file.
   */
  importMapping?: (fileName: string, sheets: Record<string, Grid>) => Promise<SheetMapping | null>;
}): Promise<RunResult> {
  const noAi = !!input.importMapping;
  const runStarted = Date.now();
  const { projectId, ar, signal } = input;
  const states: ReaderFileState[] = input.files.map((f) => ({ name: f.name, kind: UNREAD_EXTENSIONS.includes(extOf(f.name)) ? 'unread' : SHEET.test(f.name) ? 'sheet' : IMAGE.test(f.name) ? 'image' : PDF.test(f.name) ? 'pdf' : 'unread',
    pages: 0, done: 0, aiPages: 0, failed: [], status: 'waiting', id: fileKey(f), run: runStarted }));
  const pictures = new Map<string, Blob>();
  const documents: RunResult['documents'] = [];
  const sources: SourcePage[] = [];
  const sheetRowsAll: ReaderRow[] = [];
  const ctx: ReadContext = { files: [], washrooms: new Map(), taxIncluded: new Set() };
  let stopped: string | null = null;
  let retryAt: string | null = null;
  /** AI steps skipped on the page being read because the run stopped; the page is then pending, not done. */
  let skipped = 0;
  /** Files with a page the AI did not read because the run stopped (release review RV-9). */
  const leftUnread = new Set<ReaderFileState>();
  let rows: ReaderRow[] = [];

  const rebuild = (): void => {
    // Prices the AI left empty on some pages of a long table come from that table's price column (CEO, 16 Dec).
    // ...and an area the AI read is checked against the areas the page prints (CEO, 16 Dec).
    // the area check first, so the price check uses the checked area (business recheck, 5)
    const filled = withPriceColumn(withAreaCheck(sources));
    for (const { fileId, page } of filled) for (const u of page.visionUnits ?? []) if (u.price_from_column && u.price_includes_tax) ctx.taxIncluded.add(`${fileId}:${page.pageNumber}:${u.printed_row}`);
    rows = [...proposalsToRows(fuse(filled), ctx), ...sheetRowsAll];
    input.onProgress?.({ files: states.map((s) => ({ ...s, failed: [...s.failed] })), rows, stopped, retryAt });
  };

  /** One AI step; a refusal that stops the run is remembered, any other failure only skips the page. */
  /** The file each state reads, for the kept-answers key. */
  const fileOf = new Map<ReaderFileState, File>();
  const ai = async <T>(state: ReaderFileState, page: number | null, body: Record<string, unknown>): Promise<T | null> => {
    // A page the AI already read on this device (before a refresh) is not sent or paid for again (owner, 17 Nov).
    const file = fileOf.get(state);
    const cacheKey = file && !noAi ? `${projectId}|${fileKey(file)}|${page ?? 0}|${String(body.action)}` : null;
    // A kept answer is used even after a refusal: it costs nothing and its page is then really done.
    if (cacheKey) {
      const kept = await keptAnswer<T>(cacheKey);
      if (kept) return kept;
    }
    if (stopped) {
      // A step left undone because the run stopped makes its page pending and its file partly read (release review RV-9).
      // The run's one message says why; the file is only marked, never given the message again per page.
      leftUnread.add(state);
      skipped += 1;
      return null;
    }
    if (noAi) {
      if (body.action === 'read_page') state.failed.push({ page, message: ar ? 'تحتاج هذه الصفحة القراءة بالذكاء الاصطناعي، والاستيراد لا يستخدمه.' : 'This page needs AI reading, which import does not use.' });
      return null;
    }
    try {
      // The same key lets the server hand back (or wait for) a call a refresh cut off, instead of paying twice (board B10).
      const answer = await readerStep<T>({ projectId, ...body, ...(cacheKey ? { requestKey: cacheKey } : {}) }, ar, signal);
      if (cacheKey) void keepAnswer(cacheKey, answer);
      return answer;
    } catch (err) {
      if (signal?.aborted) throw err;
      const message = err instanceof Error ? err.message : String(err);
      if (err instanceof ReaderStepError && err.stopsRun) { stopped = message; retryAt = err.retryAt; leftUnread.add(state); skipped += 1; }
      else state.failed.push({ page, message });
      return null;
    }
  };

  const readPicture = async (state: ReaderFileState, fileId: string, page: PageResult, png: Blob): Promise<void> => {
    const jpeg = await pageJpeg(png);
    if (page.needsVision) {
      const read = await ai<PageReadAnswer>(state, page.pageNumber, { action: 'read_page', image: jpeg.base64, mediaType: 'image/jpeg' });
      if (read) {
        state.aiPages += 1;
        page.visionUnits = read.units;
        page.kind = KIND_OF_DOCUMENT[read.document_type] ?? 'legal';
        page.needsVision = false;
        for (const u of read.units) if (u.price_includes_tax) ctx.taxIncluded.add(`${fileId}:${page.pageNumber}:${u.printed_row}`);
        if (read.fields.length) documents.push({ fileName: state.name, page: page.pageNumber, type: read.document_type, fields: read.fields });
      }
    } else if (oneHome(page) && !page.unit?.model && page.inventory.routes.includes('text') && page.inventory.imageCover >= 0.2) {
      // A plan page with text and a large picture whose text gave no model name (owner's test, 16 Nov): the AI names it.
      const read = await ai<PageReadAnswer>(state, page.pageNumber, { action: 'read_page', image: jpeg.base64, mediaType: 'image/jpeg' });
      if (read) { state.aiPages += 1; page.visionUnits = read.units.slice(0, 1); }
    }
    if (oneHome(page)) {
      const count = await ai<RoomCountAnswer>(state, page.pageNumber, { action: 'count_rooms', image: jpeg.base64, mediaType: 'image/jpeg' });
      if (count?.is_floor_plan) {
        const washrooms: WashroomCounts = { full: count.full_bathrooms, ensuite: count.ensuite_bathrooms, guest: count.guest_toilets, maid: count.maid_bathrooms };
        ctx.washrooms.set(`${fileId}:${page.pageNumber}`, washrooms);
        const counts: VisionCounts = { bedrooms: count.bedrooms, bathrooms: washrooms.full + washrooms.guest, kitchens: count.kitchens, living_rooms: count.living_rooms,
          maid_rooms: count.maid_rooms, balconies: count.balconies, notes: count.notes };
        page.visionCounts = counts;
      }
    }
  };

  for (const [index, file] of input.files.entries()) {
    const state = states[index]!;
    if (state.kind === 'unread') { state.status = 'not_read'; rebuild(); continue; }
    const fileId = `f${String(index).padStart(3, '0')}`;
    fileOf.set(state, file);
    ctx.files.push({ fileId, fileName: file.name });
    state.status = 'reading';
    rebuild();
    try {
      if (state.kind === 'sheet') {
        const sheets = await loadSheets(file);
        state.pages = 1;
        const mapping = input.importMapping
          ? await input.importMapping(file.name, sheets)
          : await ai<SheetMapping>(state, null, { action: 'map_sheet', preview: sheetPreview(file.name, sheets) });
        if (!mapping && input.importMapping) { state.done = 1; state.status = 'stopped'; rebuild(); continue; }
        if (mapping) sheetRowsAll.push(...sheetRows(file.name, sheets, mapping));
        state.done = 1;
        // Without the column mapping nothing of the sheet can be read: the file failed, with the step's reason.
        if (!mapping) { if (stopped) { state.done = 0; state.pending = 1; state.retryAt = retryAt; state.status = 'partial'; } else state.status = 'failed'; rebuild(); continue; }
      } else if (state.kind === 'image') {
        const bitmap = await createImageBitmap(file);
        const page = { pageNumber: 1, kind: 'unknown', needsVision: true, visionReason: 'unknown_page', scale: null, layout: null, floor: null, site: null,
          inventory: { pageNumber: 1, widthMm: bitmap.width * MM_PER_POINT, heightMm: bitmap.height * MM_PER_POINT, chars: 0, arabicChars: 0, segments: 0, imageCover: 1, layerCount: 0, routes: ['vision'] } } as unknown as PageResult;
        bitmap.close();
        state.pages = 1;
        pictures.set(`${file.name}:1`, file);
        skipped = 0;
        await readPicture(state, fileId, page, file);
        sources.push({ fileId, page, fileName: file.name, pageCount: 1 });
        if (skipped) state.pending = 1; else state.done = 1;
      } else {
        const images = new Map<number, Blob>();
        const result = await readPdf(new Uint8Array(await file.arrayBuffer()), {
          onImage: (n, png) => { images.set(n, png); pictures.set(`${file.name}:${n}`, png); },
          onPage: (done, total) => { state.pages = total; state.done = Math.floor(done / 2); rebuild(); },
        });
        // Code has read every page; now the AI steps, page by page, with the table filling as they finish.
        // From here `done` counts pages whose every step finished; a page whose AI step the stop skipped is pending,
        // so the card never says 55 / 55 for a file the hourly limit cut short (owner, 17 Nov).
        state.pages = result.pages.length;
        state.done = 0;
        state.pending = 0;
        for (const page of result.pages) {
          if (signal?.aborted) throw new DOMException('stopped', 'AbortError');
          const png = images.get(page.pageNumber);
          skipped = 0;
          if (png) await readPicture(state, fileId, page, png);
          sources.push({ fileId, page, fileName: file.name, pageCount: result.inventory.pageCount });
          if (skipped) state.pending += 1; else state.done += 1;
          rebuild();
        }
      }
      // A file whose AI steps failed and that gave no unit is not "read" (business review r1, BW-2).
      const rowsFromFile = fuse(sources.filter((src) => src.fileId === fileId)).length;
      // A file with pages pending waits to continue: partly read, never failed, whatever it has given so far.
      state.status = state.pending ? 'partial' : state.failed.length || leftUnread.has(state) ? (rowsFromFile === 0 && state.kind !== 'sheet' ? 'failed' : 'partial') : 'read';
      if (state.pending) state.retryAt = retryAt;
    } catch (err) {
      if (signal?.aborted) throw err;
      state.status = 'failed';
      state.failed.push({ page: null, message: ar ? 'تعذرت قراءة هذا الملف. قد يكون تالفًا أو محميًا بكلمة مرور.' : 'This file could not be read. It may be damaged or password-protected.' });
      console.error('[reader] file failed', file.name, err);
    }
    rebuild();
  }
  rebuild();
  return { files: states, rows, stopped, retryAt, pictures, documents };
}
