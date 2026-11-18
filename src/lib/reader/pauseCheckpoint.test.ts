import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReaderFileState, ReaderRow } from './rows';

const store = new Map<string, string>();
vi.mock('@/lib/isolation/storage', () => ({
  appLocalStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } },
}));
const { forgetPauses, keepPauseSnapshot, restoreReview } = await import('./pauseCheckpoint');
const { resumePlan, RETRY_MARGIN_MS } = await import('./resume');

const RETRY = '2026-11-18T06:36:39.367Z';
const EARLY = Date.parse('2026-11-18T06:36:22.219Z'); // when TEST asked the AI too early
const file = (name: string, over: Partial<ReaderFileState>): ReaderFileState => ({ name, kind: 'pdf', pages: 0, done: 0, aiPages: 0, failed: [], status: 'reading', ...over });
const row = (key: string, values: Record<string, unknown>, fileName: string, over: Partial<ReaderRow> = {}) =>
  ({ key, values, calculated: [], sources: { row: { fileName, page: 1, box: null, approximate: false, printed: '', route: 'ai' } }, washrooms: null, notes: [], flags: [], unitId: null, ambiguousMatch: false, changes: {}, include: true, edits: {}, ...over }) as unknown as ReaderRow;

// The review on screen at the pause: the brochure finished, the drawings paused on page 2, a correction on A101.
const brochure = file('brochure.pdf', { id: 'brochure.pdf|900|1', run: 100, pages: 2, done: 2, aiPages: 2, status: 'read' });
const drawings = file('plan-A103.png', { id: 'plan-A103.png|2048|7', run: 100, kind: 'image', pages: 2, done: 1, aiPages: 1, pending: 1, retryAt: RETRY, status: 'partial' });
const rows = [row('b1-uA101', { code: 'A101', price: 950000, bedrooms: 3 }, 'brochure.pdf', { edits: { building: '9' } }), row('b1-uA103', { code: 'A103', model: 'B3' }, 'plan-A103.png')];
const later = (files: ReaderFileState[]) => resumePlan(files, EARLY);

describe('a known pause survives a refresh before its draft save lands (release, TEST 18 Nov)', () => {
  beforeEach(() => store.clear());

  it('no server draft yet: the whole review comes back, paused until the retry time', () => {
    keepPauseSnapshot('u1', 'p1', [brochure, drawings], rows);
    const review = restoreReview('u1', 'p1', null)!;
    expect(review.rows.find((r) => r.key === 'b1-uA101')).toMatchObject({ values: { price: 950000 }, edits: { building: '9' } });
    expect(review.files.map((f) => f.status)).toEqual(['read', 'partial']);
    expect(later(review.files)).toEqual({ now: [], later: [{ name: 'plan-A103.png', at: Date.parse(RETRY) + RETRY_MARGIN_MS }], manual: [] });
  });

  it('an empty server draft, and the first file paused before any save reached the server', () => {
    keepPauseSnapshot('u1', 'p1', [drawings, file('plan-A104.png', { id: 'plan-A104.png|1|1', status: 'waiting' })], [rows[1]!]);
    const review = restoreReview('u1', 'p1', { files: [], rows: [] })!;
    // The run's file not reached yet waits for the same time, instead of reading again at once.
    expect(review.files[1]).toMatchObject({ status: 'partial', pending: 1, retryAt: RETRY });
    expect(later(review.files).now).toEqual([]);
    expect(later(review.files).later.map((l) => l.name)).toEqual(['plan-A103.png', 'plan-A104.png']);
  });

  it('an older server draft (the run\'s first save, "reading 0/0", rows without the correction) loses to the kept review', () => {
    keepPauseSnapshot('u1', 'p1', [brochure, drawings], rows);
    const review = restoreReview('u1', 'p1', { files: [brochure, file('plan-A103.png', { id: drawings.id })], rows: [row('b1-uA101', { code: 'A101', price: 950000 }, 'brochure.pdf')] })!;
    expect(review.rows[0]!.edits).toEqual({ building: '9' });
    expect(later(review.files).later).toHaveLength(1);
  });

  it('a finished reading of an earlier same-name upload does not outrank the pause of the changed file', () => {
    keepPauseSnapshot('u1', 'p1', [brochure, drawings], rows);
    const older = file('plan-A103.png', { id: 'plan-A103.png|1500|3', kind: 'image', pages: 1, done: 1, status: 'read' });
    expect(later(restoreReview('u1', 'p1', { files: [brochure, older], rows })!.files).later).toHaveLength(1);
    // Nor does one from before file identities were kept.
    const legacy = { ...older, id: undefined };
    expect(later(restoreReview('u1', 'p1', { files: [brochure, legacy], rows })!.files).later).toHaveLength(1);
  });

  it('the same file\'s state from before the paused run (an older partly read draft) does not outrank the pause', () => {
    keepPauseSnapshot('u1', 'p1', [brochure, drawings], rows);
    const before = file('plan-A103.png', { id: drawings.id, run: 40, kind: 'image', pages: 1, done: 1, status: 'partial' });
    expect(later(restoreReview('u1', 'p1', { files: [brochure, before], rows })!.files).later).toHaveLength(1);
    // A later run of the same file (another tab finished it) does.
    const newerRun = { ...drawings, run: 200, pending: 0, retryAt: null, done: 2, status: 'read' as const };
    expect(restoreReview('u1', 'p1', { files: [brochure, newerRun], rows })!.files[1]).toBe(newerRun);
  });

  it('a genuinely newer server state of the same file wins, and the kept snapshot is let go', () => {
    keepPauseSnapshot('u1', 'p1', [brochure, drawings], rows);
    const finished = { ...drawings, done: 2, pending: 0, retryAt: null, status: 'read' as const };
    const serverRows = [row('b1-uA103', { code: 'A103', model: 'B3', bedrooms: 2 }, 'plan-A103.png')];
    expect(restoreReview('u1', 'p1', { files: [brochure, finished], rows: serverRows })).toEqual({ files: [brochure, finished], rows: serverRows });
    expect(store.size).toBe(0);
    // A later pause of the same file on the server also wins.
    keepPauseSnapshot('u1', 'p1', [brochure, drawings], rows);
    const pausedLater = { ...drawings, retryAt: '2026-11-18T07:36:39.367Z' };
    expect(restoreReview('u1', 'p1', { files: [brochure, pausedLater], rows })!.files[1]!.retryAt).toBe(pausedLater.retryAt);
  });

  it('the server holding the same pause does not outrank corrections and exclusions made after it (release P1)', () => {
    const excluded = { ...rows[1]!, include: false };
    keepPauseSnapshot('u1', 'p1', [brochure, drawings], [{ ...rows[0]!, edits: { building: '9' } }, excluded]);
    // The server's draft: the identical pause (same file, run and retry time), rows from before the corrections.
    const review = restoreReview('u1', 'p1', { files: [brochure, { ...drawings }], rows: [{ ...rows[0]!, edits: {} }, rows[1]!] })!;
    expect(review.rows[0]!.edits).toEqual({ building: '9' });
    expect(review.rows[1]!.include).toBe(false);
    expect(later(review.files).later).toHaveLength(1);
    expect(store.size).toBe(1);
  });

  it('a pause whose time has passed continues at once, so nothing is stranded', () => {
    keepPauseSnapshot('u1', 'p1', [brochure, drawings], rows);
    expect(resumePlan(restoreReview('u1', 'p1', null)!.files, Date.parse(RETRY) + RETRY_MARGIN_MS + 1).now).toEqual(['plan-A103.png']);
  });

  it('another person or another project restores only its own server draft', () => {
    keepPauseSnapshot('u1', 'p1', [brochure, drawings], rows);
    expect(restoreReview('u2', 'p1', null)).toBeNull();
    expect(restoreReview('u1', 'p2', { files: [brochure], rows: [] })!.files).toEqual([brochure]);
  });

  it('corrections made after the pause are kept in the snapshot; reading again, removing, discarding or saving all lets it go; a new reading after a discard keeps its own pause', () => {
    keepPauseSnapshot('u1', 'p1', [brochure, drawings], rows);
    keepPauseSnapshot('u1', 'p1', [brochure, drawings], [{ ...rows[0]!, edits: { building: '11' } }, rows[1]!]);
    expect(restoreReview('u1', 'p1', null)!.rows[0]!.edits).toEqual({ building: '11' });
    forgetPauses('u1', 'p1', ['plan-A103.png']); // read again, or removed
    expect(restoreReview('u1', 'p1', null)).toBeNull();
    keepPauseSnapshot('u1', 'p1', [brochure, drawings], rows);
    forgetPauses('u1', 'p1'); // discard, or the last unit saved
    expect(store.size).toBe(0);
    const fresh = file('new.pdf', { id: 'new.pdf|5|5', pages: 3, done: 1, pending: 2, retryAt: RETRY, status: 'partial' });
    keepPauseSnapshot('u1', 'p1', [fresh], []);
    expect(restoreReview('u1', 'p1', null)!.files).toEqual([fresh]);
    keepPauseSnapshot('u1', 'p1', [{ ...fresh, pending: 0, retryAt: null, done: 3, status: 'read' }], []); // it finishes
    expect(store.size).toBe(0);
  });
});
