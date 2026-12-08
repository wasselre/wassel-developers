import { describe, expect, it, vi } from 'vitest';
import type { PmPaper } from '@/lib/files/reach';
import { pmPaperFilters, pmPaperKey, pmPaperMatches, pmPapersPage, pmPapersServer, pmPapersUpTo, type PmPapersApi, type PmPapersFilters } from './papersDesign';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', async (original) => ({ ...(await original<Record<string, unknown>>()), supabase: { rpc } }));

const paper = (n: number, entity: string, record: string, added: string, extra: Partial<PmPaper> = {}): PmPaper => ({
  file_id: `f${n}`, name: `Paper ${n}.pdf`, mime_type: 'application/pdf', kind: 'pdf', document_type: null, reach: 'internal',
  entity, entity_id: record, role: 'document', added_at: added, label: `Record ${record}`, ...extra,
});
const PAPERS = [
  paper(1, 'unit', 'u1', '2026-11-03T10:00:00Z'),
  paper(2, 'lease', 'l1', '2026-11-05T10:00:00Z', { name: 'Signed LEASE.pdf' }),
  paper(3, 'unit', 'u2', '2026-11-04T10:00:00Z', { label: 'الأرز 2' }),
  paper(4, 'unit', 'u1', '2026-11-04T10:00:00Z'),
  paper(5, 'request', 'r1', '2026-11-01T10:00:00Z', { label: null }),
];
const standIn = (rows = PAPERS): PmPapersApi => ({ read: vi.fn(async () => rows), view: vi.fn(), download: vi.fn() } as unknown as PmPapersApi);

describe('pmPapersPage for a stand-in with only read (app_pm_papers_page rules)', () => {
  it('pages newest first, keeping read order for equal times, with the total and the kinds', async () => {
    const page = await pmPapersPage(standIn(), {}, 2, 1);
    expect(page.rows.map((p) => p.file_id)).toEqual(['f3', 'f4']);
    expect(page.total).toBe(5);
    expect(page.kinds).toEqual({ unit: 3, lease: 1, request: 1 });
    expect((await pmPapersPage(standIn(), { order: 'oldest' }, 10)).rows.map((p) => p.file_id)).toEqual(['f5', 'f1', 'f3', 'f4', 'f2']);
  });

  it('filters by kind (rows and total only), by record and file (kinds too) and by words in the name or «يخص»', async () => {
    const units = await pmPapersPage(standIn(), { entity: 'unit' }, 10);
    expect(units.rows.map((p) => p.file_id)).toEqual(['f3', 'f4', 'f1']);
    expect(units.total).toBe(3);
    expect(units.kinds).toEqual({ unit: 3, lease: 1, request: 1 });
    const record = await pmPapersPage(standIn(), { entity: 'unit', entity_id: 'u1' }, 10);
    expect(record.rows.map((p) => p.file_id)).toEqual(['f4', 'f1']);
    expect(record.kinds).toEqual({ unit: 2 });
    expect((await pmPapersPage(standIn(), { entity: 'unit', entity_id: 'u1', file_id: 'f1' }, 1)).rows.map((p) => p.file_id)).toEqual(['f1']);
    expect((await pmPapersPage(standIn(), { q: '  lease ' }, 10)).rows.map((p) => p.file_id)).toEqual(['f2']);
    expect((await pmPapersPage(standIn(), { q: 'الأرز' }, 10)).rows.map((p) => p.file_id)).toEqual(['f3']);
    expect((await pmPapersPage(standIn(), { q: 'record u1' }, 10)).total).toBe(2);
  });

  it('keeps the server bounds: 1 to 500 rows, no negative offset', async () => {
    expect((await pmPapersPage(standIn(), {}, 0)).rows).toHaveLength(1);
    expect((await pmPapersPage(standIn(), {}, 10, -3)).rows).toHaveLength(5);
    const many = Array.from({ length: 600 }, (_, i) => paper(i, 'unit', 'u1', '2026-11-01T10:00:00Z'));
    expect((await pmPapersPage(standIn(many), {}, 9999)).rows).toHaveLength(500);
  });

  it('asks the server when the api has page, with empty filters left out and the bounds applied', async () => {
    const page = vi.fn(async () => ({ rows: [], total: 0, kinds: {} }));
    const api = { ...standIn(), page } as PmPapersApi;
    await pmPapersPage(api, { entity: '', q: 'deed', order: 'newest' }, 11, 0);
    expect(page).toHaveBeenCalledWith({ q: 'deed', order: 'newest' }, 11, 0);
    expect(api.read).not.toHaveBeenCalled();
    await pmPapersPage(api, {}, 100000, -1);
    expect(page).toHaveBeenLastCalledWith({}, 500, 0);
  });
});

describe('paper keys', () => {
  it('name the record and file to read one paper again', () => {
    expect(pmPaperFilters(pmPaperKey(PAPERS[0]!))).toEqual({ entity: 'unit', entity_id: 'u1', file_id: 'f1' });
    expect(pmPaperFilters('')).toBeNull();
    expect(pmPaperFilters('unit:u1')).toBeNull();
  });
  it('match words in the name or what the paper is attached to, in any case', () => {
    expect(pmPaperMatches(PAPERS[1]!, 'signed lease')).toBe(true);
    expect(pmPaperMatches(PAPERS[4]!, 'record')).toBe(false);
    expect(pmPaperMatches(PAPERS[4]!, '')).toBe(true);
  });
});

/** A stand-in server over `rows` with app_pm_papers_page's rules (newest first, total, bounds), recording each call. */
const server = (rows: PmPaper[]) => {
  const calls: Array<[PmPapersFilters, number, number]> = [];
  const page = vi.fn(async (filters: PmPapersFilters, limit: number, offset: number) => {
    calls.push([filters, limit, offset]);
    return pmPapersPage(standIn(rows), filters, limit, offset);
  });
  return { api: { ...standIn(rows), page } as PmPapersApi, calls };
};
const many = (n: number, at = (i: number) => `2026-11-01T10:${String(i % 60).padStart(2, '0')}:00Z`) =>
  Array.from({ length: n }, (_, i) => paper(i + 1, 'unit', `u${i}`, at(i)));

describe('pmPapersUpTo: more rows read after those loaded, so every paper stays reachable (BW-PP-1, RV-PP-1)', () => {
  it('reads past 500 a page at a time from the start, and stops when the server has no more', async () => {
    const { api, calls } = server(many(1239));
    const first = await pmPapersUpTo(api, {}, 1240);
    expect(first.rows).toHaveLength(1239);
    expect(new Set(first.rows.map(pmPaperKey)).size).toBe(1239);
    expect(first.total).toBe(1239);
    expect(calls.map(([, limit, offset]) => [limit, offset])).toEqual([[500, 0], [500, 500], [240, 1000]]);
  });

  it('asks only for the rows after those already loaded, keeping them', async () => {
    const { api, calls } = server(many(1239));
    const shown = await pmPapersUpTo(api, { order: 'newest' }, 461);
    calls.length = 0;
    const more = await pmPapersUpTo(api, { order: 'newest' }, 511, shown);
    expect(calls).toEqual([[{ order: 'newest' }, 50, 461]]);
    expect(more.rows.slice(0, 461)).toEqual(shown.rows);
    expect(more.rows).toHaveLength(511);
    const all = await pmPapersUpTo(api, {}, 1240);
    expect(more.rows).toEqual(all.rows.slice(0, 511));
    calls.length = 0;
    expect((await pmPapersUpTo(api, {}, 400, shown)).rows).toEqual(shown.rows);
    expect(calls).toEqual([]);
  });

  it('keeps a paper read twice once, and does not ask forever when the list moved', async () => {
    const rows = many(8);
    const { api } = server(rows);
    const shown = await pmPapersUpTo(api, {}, 4);
    rows.unshift(paper(99, 'lease', 'l9', '2026-12-01T10:00:00Z'));
    const more = await pmPapersUpTo(api, {}, 7, shown);
    expect(new Set(more.rows.map(pmPaperKey)).size).toBe(more.rows.length);
    expect(more.rows.slice(0, 4)).toEqual(shown.rows);
    expect(more.total).toBe(9);
    const stuck = { ...standIn(), page: vi.fn(async () => ({ rows: [PAPERS[0]!], total: 9, kinds: {} })) } as PmPapersApi;
    const once = await pmPapersUpTo(stuck, {}, 5, { rows: [PAPERS[0]!], total: 9, kinds: {} });
    expect(once.rows).toHaveLength(1);
    expect(stuck.page).toHaveBeenCalledTimes(1);
  });
});

describe('the real reader before the paging migration reaches a database (RV-PP-2)', () => {
  it('works the page out from app_pm_papers when app_pm_papers_page is missing, and fails on any other error', async () => {
    rpc.mockReset();
    rpc.mockImplementation(async (name: string) => name === 'app_pm_papers_page'
      ? { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.app_pm_papers_page(p_filters, p_limit, p_offset) in the schema cache' } }
      : { data: PAPERS, error: null });
    const page = await pmPapersPage(pmPapersServer, { entity: 'unit' }, 2, 0);
    expect(page.rows.map((p) => p.file_id)).toEqual(['f3', 'f4']);
    expect(page.total).toBe(3);
    expect(rpc).toHaveBeenCalledWith('app_pm_papers');
    rpc.mockReset();
    rpc.mockResolvedValue({ data: null, error: { code: 'WS403', message: 'not_allowed: Property papers need their permission' } });
    await expect(pmPapersPage(pmPapersServer, {}, 10)).rejects.toThrow(/not_allowed/);
    expect(rpc).not.toHaveBeenCalledWith('app_pm_papers');
  });
});
