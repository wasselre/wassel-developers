import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReaderFileState } from './rows';

const store = new Map<string, string>();
vi.mock('@/lib/isolation/storage', () => ({
  appLocalStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } },
}));
const { forgetPauses, notePauses, withPauses } = await import('./pauseCheckpoint');
const { resumePlan, RETRY_MARGIN_MS } = await import('./resume');

const RETRY = '2026-11-18T06:36:39.367Z';
const at = (iso: string, ms = 0) => Date.parse(iso) + ms;
const file = (name: string, over: Partial<ReaderFileState>): ReaderFileState => ({ name, kind: 'pdf', pages: 0, done: 0, aiPages: 0, failed: [], status: 'reading', ...over });
// What the screen showed at the pause, and what the server still held because the last draft save had not landed.
const paused = [file('brochure.pdf', { pages: 2, done: 2, aiPages: 2, status: 'read' }), file('plans.pdf', { pages: 2, done: 1, aiPages: 1, pending: 1, retryAt: RETRY, status: 'partial' })];
const serverStale = [file('brochure.pdf', { pages: 2, done: 2, aiPages: 2, status: 'read' }), file('plans.pdf', { status: 'stopped' })];

describe('a known pause survives a refresh before its draft save lands (release, TEST 18 Nov)', () => {
  beforeEach(() => store.clear());

  it('restores the pause and continues only after the retry time, not at once', () => {
    notePauses('u1', 'p1', paused, 'File reading reached its limit for this hour.');
    const restored = withPauses('u1', 'p1', serverStale);
    expect(restored[1]).toMatchObject({ status: 'partial', done: 1, pages: 2, pending: 1, retryAt: RETRY });
    const refreshAt = at('2026-11-18T06:36:22.219Z'); // the moment the early AI request happened on TEST
    expect(resumePlan(restored, refreshAt)).toEqual({ now: [], later: [{ name: 'plans.pdf', at: at(RETRY, RETRY_MARGIN_MS) }], manual: [] });
    // Without the kept pause, the same server state was taken for a cut-off and read again at once (the defect).
    expect(resumePlan(serverStale, refreshAt).now).toEqual(['plans.pdf']);
  });

  it('also when the server still holds the partly read state from before the run (a legacy draft)', () => {
    notePauses('u1', 'p1', paused, null);
    const legacy = [paused[0]!, file('plans.pdf', { pages: 2, done: 2, aiPages: 0, status: 'partial', saved: 1 })];
    const restored = withPauses('u1', 'p1', legacy)[1]!;
    expect(restored).toMatchObject({ status: 'partial', done: 1, pending: 1, retryAt: RETRY, saved: 1 });
    expect(resumePlan([restored], at('2026-11-18T06:36:22.219Z')).later).toHaveLength(1);
  });

  it('a pause whose time has passed continues at once, so nothing is stranded', () => {
    notePauses('u1', 'p1', paused, null);
    expect(resumePlan(withPauses('u1', 'p1', serverStale), at(RETRY, RETRY_MARGIN_MS + 1)).now).toEqual(['plans.pdf']);
  });

  it('another person or another project does not inherit the pause', () => {
    notePauses('u1', 'p1', paused, null);
    expect(withPauses('u2', 'p1', serverStale)[1]!.status).toBe('stopped');
    expect(withPauses('u1', 'p2', serverStale)[1]!.status).toBe('stopped');
  });

  it('the server state wins once it has the pause or a finished file', () => {
    notePauses('u1', 'p1', paused, null);
    const serverNewer = [paused[0]!, file('plans.pdf', { pages: 2, done: 2, aiPages: 2, status: 'read' })];
    expect(withPauses('u1', 'p1', serverNewer)[1]).toMatchObject({ status: 'read', done: 2 });
  });

  it('reading the file again, removing it, discarding or saving everything lets the pause go; a later pause is kept', () => {
    notePauses('u1', 'p1', paused, null);
    forgetPauses('u1', 'p1', ['plans.pdf']); // read again or removed
    expect(withPauses('u1', 'p1', serverStale)[1]!.status).toBe('stopped');
    notePauses('u1', 'p1', paused, null);
    forgetPauses('u1', 'p1'); // discard, or the last unit saved
    expect(store.size).toBe(0);
    notePauses('u1', 'p1', [file('new.pdf', { pages: 3, done: 1, pending: 2, retryAt: RETRY, status: 'partial' })], null); // a new reading after the discard
    expect(withPauses('u1', 'p1', [file('new.pdf', {})])[0]).toMatchObject({ pending: 2, retryAt: RETRY });
  });

  it('a file that finishes after resuming drops its old pause', () => {
    notePauses('u1', 'p1', paused, null);
    notePauses('u1', 'p1', [file('plans.pdf', { pages: 2, done: 2, status: 'read' })], null);
    expect(store.size).toBe(0);
  });
});
