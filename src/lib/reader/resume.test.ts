import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReaderFileState, ReaderRow } from './rows';
import { mergeReading, resumePlan } from './resume';

const kept = new Map<string, unknown>();
vi.mock('./localStore', () => ({
  fileKey: (f: File) => `${f.name}|${f.size}|${f.lastModified}`,
  keptAnswer: async (k: string) => kept.get(k) ?? null,
  keepAnswer: async (k: string, v: unknown) => { kept.set(k, v); },
}));
vi.mock('./core/fuse', () => ({ fuse: () => [] }));
const page = (n: number) => ({ pageNumber: n, kind: 'unit_layout', needsVision: true, floor: null, units: [], visionUnits: [], unit: null, inventory: { routes: ['vision'], imageCover: 1 } });
vi.mock('./core/pipeline', () => ({
  readPdf: async (_: Uint8Array, opts: { onImage: (n: number, b: Blob) => void }) => {
    const pages = [page(1), page(2), page(3)];
    for (const p of pages) opts.onImage(p.pageNumber, new Blob(['x']));
    return { pages, inventory: { pageCount: 3 } };
  },
}));
const calls: string[] = [];
let allowed = Infinity;
const RETRY = '2026-11-17T15:00:00.000Z';
vi.mock('./api', async () => {
  class ReaderStepError extends Error {
    constructor(m: string, readonly stopsRun: boolean, readonly reason: string | null = null, readonly retryAt: string | null = null) { super(m); }
  }
  return {
    ReaderStepError,
    pageJpeg: async () => ({ base64: 'x', width: 1, height: 1 }),
    readerStep: async (body: { action: string }) => {
      if (calls.length >= allowed) throw new ReaderStepError('File reading reached its limit for this hour.', true, 'hourly_cap', RETRY);
      calls.push(body.action);
      return body.action === 'read_page' ? { document_type: 'floor_plan', summary: '', fields: [], units: [] } : { is_floor_plan: false };
    },
  };
});

const { readFiles } = await import('./run');
const drawings = new File([new Uint8Array([1, 2, 3])], 'drawings.pdf', { lastModified: 1 });

describe('reader run under the hourly limit (owner, 17 Nov)', () => {
  beforeEach(() => { kept.clear(); calls.length = 0; allowed = Infinity; });

  it('counts only finished pages, keeps the rest pending with the retry time, and resumes without paying again', async () => {
    allowed = 3; // page 1 read + count, page 2 read; page 2's room count is refused
    const first = await readFiles({ projectId: 'p', files: [drawings], ar: false });
    const f = first.files[0]!;
    expect(f).toMatchObject({ pages: 3, done: 1, pending: 2, status: 'partial', retryAt: RETRY });
    expect(first.retryAt).toBe(RETRY);
    expect(calls).toEqual(['read_page', 'count_rooms', 'read_page']);

    // After a refresh the same draft continues: kept answers are not asked or paid for again.
    allowed = Infinity;
    calls.length = 0;
    const second = await readFiles({ projectId: 'p', files: [drawings], ar: false });
    expect(second.files[0]).toMatchObject({ done: 3, pending: 0, status: 'read' });
    expect(calls).toEqual(['count_rooms', 'read_page', 'count_rooms']);
  });
});

const file = (over: Partial<ReaderFileState>): ReaderFileState => ({ name: 'a.pdf', kind: 'pdf', pages: 55, done: 23, aiPages: 23, failed: [], status: 'partial', ...over });

describe('resumePlan', () => {
  const now = Date.parse('2026-11-17T14:52:00Z');
  it('continues a paused file at the retry time, at once after it, and a cut-off file at once', () => {
    expect(resumePlan([file({ pending: 32, retryAt: RETRY })], now).later).toEqual([{ name: 'a.pdf', at: Date.parse(RETRY) + 5000 }]);
    expect(resumePlan([file({ pending: 32, retryAt: RETRY })], Date.parse(RETRY) + 6000).now).toEqual(['a.pdf']);
    expect(resumePlan([file({ status: 'stopped' })], now).now).toEqual(['a.pdf']);
  });
  it('asks the person for legacy partial drafts and refusals with no time, never retrying them by itself', () => {
    expect(resumePlan([file({})], now)).toEqual({ now: [], later: [], manual: ['a.pdf'] });
    expect(resumePlan([file({ pending: 3, retryAt: null })], now).manual).toEqual(['a.pdf']);
    expect(resumePlan([file({ status: 'read' }), file({ status: 'partial', saved: 3 })], now)).toEqual({ now: [], later: [], manual: [] });
  });
});

describe('mergeReading: the owner\'s brochure plus drawings', () => {
  const src = (fileName: string, page: number, printed: string) => ({ fileName, page, box: null, approximate: false, printed, route: 'ai' as const });
  const row = (key: string, values: Record<string, unknown>, sources: Record<string, ReturnType<typeof src>>, over: Partial<ReaderRow> = {}) =>
    ({ key, values, calculated: [], sources, washrooms: null, notes: [], flags: [], unitId: null, ambiguousMatch: false, changes: {}, include: true, edits: {}, ...over }) as unknown as ReaderRow;
  const B = 'brochure.pdf';
  const D = 'drawings.pdf';
  // Held review after the hourly limit: the brochure was read completely, the drawings up to page 23.
  const held = [
    row('b1-uA101', { code: 'A101', building: '1', price: 950000, area: 180, model: 'B2' },
      { row: src(B, 2, 'A101 … 950,000'), price: src(B, 2, '950,000'), area: src(B, 2, '180 م²'), model: src(D, 3, 'Type B2') },
      { edits: { building: '7' } }),
    row('b1-uA102', { code: 'A102', building: '1', price: 990000, model: 'B3' },
      { row: src(B, 2, 'A102 … 990,000'), price: src(B, 2, '990,000'), model: src(D, 4, 'Type B3') }, { include: false }),
    row('b1-uA105', { code: 'A105', building: '1', model: 'C1' }, { row: src(D, 20, 'A105'), model: src(D, 20, 'Type C1') }),
  ];
  // Re-reading the drawings alone: room counts now done, a measured area, no prices, and page 24 onwards.
  const drawingsAgain = [
    row('b1-uA101', { code: 'A101', building: '1', area: 175, model: 'B2', bedrooms: 4 },
      { row: src(D, 3, 'A101'), area: src(D, 3, 'measured'), model: src(D, 3, 'Type B2'), bedrooms: src(D, 3, '4 bedrooms') }),
    row('b1-uA130', { code: 'A130', building: '1', model: 'D1', bedrooms: 2 }, { row: src(D, 31, 'A130'), model: src(D, 31, 'Type D1') }),
  ];

  it('keeps the brochure\'s values and evidence, the person\'s edits and choices, and every held row on resume', () => {
    const out = mergeReading(held, drawingsAgain, new Set([D]), true);
    const a101 = out.find((r) => r.key === 'b1-uA101')!;
    expect(a101.values).toMatchObject({ price: 950000, area: 180, model: 'B2', bedrooms: 4 });
    expect(a101.sources.price).toMatchObject({ fileName: B, page: 2 });
    expect(a101.sources.area).toMatchObject({ fileName: B, printed: '180 م²' });
    expect(a101.sources.bedrooms).toMatchObject({ fileName: D, page: 3 });
    expect(a101.edits).toEqual({ building: '7' });
    const a102 = out.find((r) => r.key === 'b1-uA102')!;
    expect(a102).toMatchObject({ include: false, values: { price: 990000, model: 'B3' } });
    expect(out.map((r) => r.key).sort()).toEqual(['b1-uA101', 'b1-uA102', 'b1-uA105', 'b1-uA130']);
  });

  it('when the person adds the drawings again, only rows that came from the drawings alone are replaced', () => {
    const out = mergeReading(held, drawingsAgain, new Set([D]), false);
    expect(out.map((r) => r.key).sort()).toEqual(['b1-uA101', 'b1-uA102', 'b1-uA130']);
    expect(out.find((r) => r.key === 'b1-uA101')!).toMatchObject({ values: { price: 950000, bedrooms: 4 }, edits: { building: '7' } });
  });

  it('matches a re-read unit by building and code when its key changed', () => {
    const out = mergeReading(held, [row('p3-0', { code: 'A101', building: '1', bedrooms: 4 }, { row: src(D, 3, 'A101') })], new Set([D]), true);
    expect(out[0]).toMatchObject({ key: 'b1-uA101', values: { price: 950000, bedrooms: 4 }, edits: { building: '7' } });
  });
});
