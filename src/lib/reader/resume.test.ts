import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReaderFileState, ReaderRow } from './rows';
import { combineReading, keepDecisions, resumePlan } from './resume';
import { applyRules } from './apply';
import { DEFAULT_RULES } from './rules';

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
    expect(resumePlan([file({ status: 'read' })], now)).toEqual({ now: [], later: [], manual: [] });
    // Units saved from a partly read file do not take its Continue away (release review, manual-saved).
    expect(resumePlan([file({ status: 'partial', saved: 1 })], now).manual).toEqual(['a.pdf']);
  });
});

describe('combineReading: the whole review when the drawings are read again (review Q-1)', () => {
  const src = (fileName: string, page: number, printed: string) => ({ fileName, page, box: null, approximate: false, printed, route: 'ai' as const });
  const row = (key: string, values: Record<string, unknown>, sources: Record<string, ReturnType<typeof src>>, over: Partial<ReaderRow> = {}) =>
    ({ key, values, calculated: [], sources, washrooms: null, notes: [], flags: [], unitId: null, ambiguousMatch: false, changes: {}, include: true, edits: {}, ...over }) as unknown as ReaderRow;
  const B = 'brochure.pdf';
  const D = 'drawings.pdf';
  // The review exactly as the screen holds it after the hourly limit: every row, from both files.
  const review = () => [
    row('b1-uA101', { code: 'A101', building: '1', price: 950000, area: 180, model: 'B2' },
      { row: src(B, 2, 'A101 … 950,000'), price: src(B, 2, '950,000'), area: src(B, 2, '180 م²'), model: src(D, 3, 'Type B2') }, { edits: { building: '7' } }),
    row('b1-uA102', { code: 'A102', building: '1', price: 990000, model: 'B3' }, { row: src(B, 2, 'A102'), price: src(B, 2, '990,000'), model: src(D, 4, 'Type B3') }, { include: false }),
    // Read from the brochure only: the drawings' page for it was still pending.
    row('b1-uA103', { code: 'A103', building: '1', price: 975000, area: 185, status: 'reserved' }, { row: src(B, 2, 'A103'), price: src(B, 2, '975,000'), status: src(B, 2, 'محجوزة') }),
    row('b1-uA105', { code: 'A105', building: '1', model: 'C1' }, { row: src(D, 20, 'A105'), model: src(D, 20, 'Type C1') }),
    row('m-loose', { model: 'S1' }, { row: src(D, 21, 'Studio S1') }),
  ];
  const drawings = [
    row('b1-uA101', { code: 'A101', building: '1', area: 175, model: 'B2', bedrooms: 4 }, { row: src(D, 3, 'A101'), area: src(D, 3, 'measured'), bedrooms: src(D, 3, '4 bedrooms') }),
    row('b1-uA103', { code: 'A103', building: '1', model: 'B3', bedrooms: 3, bathrooms: 3, status: 'unknown' }, { row: src(D, 24, 'A103'), model: src(D, 24, 'Type B3'), bedrooms: src(D, 24, '3') }),
    row('b1-uA130', { code: 'A130', building: '1', model: 'D1' }, { row: src(D, 31, 'A130') }),
  ];

  it('a brochure-only unit gets the drawings facts in one row, keeping the brochure price, area, status and evidence', () => {
    const out = combineReading(review(), drawings, new Set([D]), true);
    expect(out.filter((r) => r.values.code === 'A103')).toHaveLength(1);
    const a103 = out.find((r) => r.values.code === 'A103')!;
    expect(a103.values).toMatchObject({ price: 975000, area: 185, status: 'reserved', model: 'B3', bedrooms: 3, bathrooms: 3 });
    expect(a103.sources).toMatchObject({ price: { fileName: B }, bedrooms: { fileName: D, page: 24 } });
    const a101 = out.find((r) => r.key === 'b1-uA101')!;
    expect(a101).toMatchObject({ values: { price: 950000, area: 180, bedrooms: 4 }, edits: { building: '7' }, sources: { area: { fileName: B } } });
    expect(out.find((r) => r.key === 'b1-uA102')!.include).toBe(false);
    expect(out.map((r) => r.key)).toEqual(['b1-uA101', 'b1-uA102', 'b1-uA103', 'b1-uA105', 'm-loose', 'b1-uA130']);
  });

  it('reading the same pages twice changes nothing more', () => {
    const once = combineReading(review(), drawings, new Set([D]), true);
    expect(combineReading(once, drawings, new Set([D]), true)).toEqual(once);
  });

  it('finds a unit by the building or code the person corrected', () => {
    const held = [row('p9-0', { code: 'X1', building: '1' }, { row: src(B, 2, 'X1') }, { edits: { code: 'A140', building: '2' } })];
    const out = combineReading(held, [row('b2-uA140', { code: 'A140', building: '2', bedrooms: 2 }, { row: src(D, 40, 'A140') })], new Set([D]), true);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ key: 'p9-0', values: { bedrooms: 2 }, edits: { code: 'A140' } });
  });

  it('a file added again replaces only rows that came from it alone; a resume keeps them', () => {
    expect(combineReading(review(), drawings, new Set([D]), false).map((r) => r.key)).toEqual(['b1-uA101', 'b1-uA102', 'b1-uA103', 'b1-uA130']);
    expect(combineReading(review(), [], new Set([D]), true)).toHaveLength(5);
  });

  it('a unit saved before the reading continues is matched to the saved unit, not added again', () => {
    const [again] = combineReading([], [drawings[1]!], new Set([D]), true);
    const [checked] = applyRules([again!], DEFAULT_RULES, [{ id: 'unit-a103', code: 'A103', building: '1', data: { developer_unit_code: 'A103', building_number: '1', project_id: 'p' } }], { importStatus: true });
    expect(checked!.unitId).toBe('unit-a103');
  });
});

describe('a correction made while a reading runs (release recheck 1)', () => {
  const src = (fileName: string, page: number) => ({ fileName, page, box: null, approximate: false, printed: '', route: 'ai' as const });
  const row = (key: string, values: Record<string, unknown>, fileName: string, over: Partial<ReaderRow> = {}) =>
    ({ key, values, calculated: [], sources: { row: src(fileName, 1) }, washrooms: null, notes: [], flags: [], unitId: null, ambiguousMatch: false, changes: {}, include: true, edits: {}, ...over }) as unknown as ReaderRow;
  const D = 'plan.png';

  it('survives every later progress callback and the final result, as start() applies them', () => {
    // The review when the reading began: A101 corrected to building 7, A102 left out.
    let review: ReaderRow[] = [row('b1-uA101', { code: 'A101', building: '1', price: 950000 }, 'brochure.png', { edits: { building: '7' } }),
      row('b1-uA102', { code: 'A102', building: '1' }, 'brochure.png', { include: false })];
    const held = review;
    const again = new Set([D]);
    const progress = (fresh: ReaderRow[]): void => { review = keepDecisions(combineReading(held, fresh, again, true), review); };
    const p1 = [row('b1-uA101', { code: 'A101', building: '1', bedrooms: 3 }, D)];
    progress(p1);
    // The person opens A101 while the reading runs: building 9, a note on the model, and A102 put back in.
    review = review.map((r) => (r.key === 'b1-uA101' ? { ...r, edits: { building: '9', model: 'B2-corner' } } : r.key === 'b1-uA102' ? { ...r, include: true } : r));
    const p2 = [...p1, row('b1-uA103', { code: 'A103', building: '1', bedrooms: 2 }, D)];
    progress(p2);
    progress([...p2, row('b1-uA104', { code: 'A104', building: '1' }, D)]); // the final result
    const a101 = review.find((r) => r.key === 'b1-uA101')!;
    expect(a101.edits).toEqual({ building: '9', model: 'B2-corner' });
    expect(a101.values).toMatchObject({ price: 950000, bedrooms: 3 });
    expect(review.find((r) => r.key === 'b1-uA102')!.include).toBe(true);
    expect(review.map((r) => r.key)).toEqual(['b1-uA101', 'b1-uA102', 'b1-uA103', 'b1-uA104']);
    // Without the decisions laid back on, the stale snapshot would bring building 7 back (the defect).
    expect(combineReading(held, p2, again, true).find((r) => r.key === 'b1-uA101')!.edits).toEqual({ building: '7' });
  });
});
