import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReaderFileState, ReaderRow } from './rows';
import { keepReview, resumePlan } from './resume';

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

describe('keepReview', () => {
  it('keeps corrections and include choices for units read again', () => {
    const row = (key: string, over: Partial<ReaderRow> = {}) => ({ key, edits: {}, include: true, ...over }) as ReaderRow;
    const out = keepReview([row('A', { edits: { building: '7' }, include: false })], [row('A'), row('B')]);
    expect(out.map((r) => [r.key, r.edits, r.include])).toEqual([['A', { building: '7' }, false], ['B', {}, true]]);
  });
});
