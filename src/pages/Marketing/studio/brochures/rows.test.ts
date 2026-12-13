// What each person may do with a brochure in each state, which ones come first, and which one opens first.
import { describe, expect, it } from 'vitest';
import type { BrochureRow } from '@/lib/studioBrochures/client';
import { brochureActions, brochureStatus, firstOpen, listBrochures, matchesFilter, mayDo, styleExample, type ActionKey, type Listed } from './rows';

const row = (id: string, patch: Partial<BrochureRow> = {}): BrochureRow => ({
  id, brochure_no: 1, project_id: 'p', profile_id: null, profile_version: null, orientation: 'portrait', language: 'ar', is_sample: false, note: null, status: 'ready', stage: null, progress: {},
  pages: [{ page: 1, path: `${id}/1`, layout: 'photo' }], issues: [], pdf_file_id: 'f', error_kind: null, released_at: null, created_at: '2026-12-01T00:00:00Z', finished_at: null, blocked: null, ...patch,
});
const both = { canMake: true, canRelease: true }, maker = { canMake: true, canRelease: false }, releaser = { canMake: false, canRelease: true };
const KEYS: ActionKey[] = ['release', 'unrelease', 'again', 'cancel', 'pdf'];
const allowed = (b: BrochureRow, rights: typeof both) => KEYS.filter((key) => mayDo(b, key, rights));
const STATES: Record<string, BrochureRow> = {
  ready: row('a'), released: row('a', { released_at: 'x' }), queued: row('a', { status: 'queued' }), running: row('a', { status: 'running' }),
  failed: row('a', { status: 'failed' }), cancelled: row('a', { status: 'cancelled' }), noContact: row('a', { blocked: 'no_contact' }), oldMaker: row('a', { blocked: 'old_maker' }),
};

describe('what may be done with a brochure', () => {
  it('follows the permission and the state, as the page always has', () => {
    const table = Object.fromEntries(Object.entries(STATES).map(([name, b]) => [name, [both, maker, releaser].map((rights) => allowed(b, rights).join(' '))]));
    expect(table).toEqual({
      ready: ['release pdf', 'pdf', 'release pdf'],
      released: ['unrelease pdf', 'pdf', 'unrelease pdf'],
      queued: ['cancel', 'cancel', ''],
      running: ['cancel', 'cancel', ''],
      failed: ['again', 'again', ''],
      cancelled: ['', '', ''],
      noContact: ['again pdf', 'again pdf', 'pdf'],
      oldMaker: ['again pdf', 'again pdf', 'pdf'],
    });
  });
  it('offers one next step, and it can always be used', () => {
    for (const b of Object.values(STATES)) for (const rights of [both, maker, releaser]) {
      const { next, rest } = brochureActions(b, rights);
      if (next) expect(mayDo(b, next, rights)).toBe(true);
      else expect(rest.every((a) => a.why)).toBe(true);
      expect(rest.some((a) => a.key === next)).toBe(false);
    }
    expect(brochureActions(STATES.ready!, both).next).toBe('release');
    expect(brochureActions(STATES.released!, both).next).toBe('pdf');
    expect(brochureActions(STATES.cancelled!, both).next).toBeNull();
  });
  it('leaves out what a permission refuses and greys what the state refuses, with words in both languages', () => {
    const keys = (b: BrochureRow, rights: typeof both) => { const { next, rest } = brochureActions(b, rights); return [next, ...rest.map((a) => a.key)]; };
    expect(keys(STATES.running!, maker)).not.toContain('release');
    expect(keys(STATES.ready!, releaser)).not.toContain('again');
    for (const a of Object.values(STATES).flatMap((b) => brochureActions(b, both).rest)) if (a.why) expect(a.why.every(Boolean)).toBe(true);
  });
  it('a job being tried again is not called failed or queued', () => {
    expect(brochureStatus(row('a', { status: 'queued', stage: 'retrying' })).en).toBe('Trying again');
    expect(brochureStatus(row('a', { status: 'queued' })).en).toBe('Queued');
  });
});

describe('the list', () => {
  const made = [row('new', { status: 'running', created_at: '2026-12-09' }), row('w', { created_at: '2026-12-05' }), row('old', { released_at: 'x', created_at: '2026-12-02' })];
  it('puts the ones waiting to be released first and shows each brochure once, with its cover', () => {
    const list = listBrochures({ brochures: made, covers: { 'old/1': 'c-old' } }, { brochures: [made[1]!], covers: { 'w/1': 'c-w' } });
    expect(list.map((x) => [x.row.id, x.waiting, x.cover])).toEqual([['w', true, 'c-w'], ['new', false, undefined], ['old', false, 'c-old']]);
  });
  it('opens the newest ready one, or the first when none is ready', () => {
    expect(firstOpen(listBrochures({ brochures: made, covers: {} }, null))?.row.id).toBe('w');
    expect(firstOpen(listBrochures({ brochures: [made[0]!], covers: {} }, null))?.row.id).toBe('new');
    expect(firstOpen([])).toBeUndefined();
  });
  it('counts as waiting what the server lists for a releaser, and what is ready for a maker', () => {
    const sample: Listed = { row: row('s', { is_sample: true }), waiting: false };
    expect(matchesFilter(sample, 'waiting', true)).toBe(false);
    expect(matchesFilter(sample, 'waiting', false)).toBe(true);
  });
  it('shows a style by a brochure made in it, its own sample first, in the page shape asked for', () => {
    const list: Listed[] = [
      { row: row('plain'), waiting: false, cover: 'a' }, { row: row('made', { profile_id: 'x' }), waiting: false, cover: 'b' },
      { row: row('sample', { profile_id: 'x', is_sample: true }), waiting: false, cover: 'c' }, { row: row('wide', { profile_id: 'x', orientation: 'landscape' }), waiting: false, cover: 'd' },
    ];
    expect([styleExample(list, null), styleExample(list, 'x'), styleExample(list, 'x', 'landscape'), styleExample(list, 'y')].map((x) => x?.row.id)).toEqual(['plain', 'sample', 'wide', undefined]);
  });
});
