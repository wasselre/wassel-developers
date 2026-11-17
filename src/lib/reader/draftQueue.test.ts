import { describe, expect, it } from 'vitest';
import { draftWriter, type DraftIo } from './draftQueue';
import type { ReaderFileState, ReaderRow } from './rows';

/** A kept-draft store whose saves take as long as each test says, like a slow network. */
function slowStore() {
  const drafts = new Map<string, { rows: string[] }>();
  let delays: number[] = [];
  const io: DraftIo = {
    save: async (p, _f, rows) => { await new Promise((r) => setTimeout(r, delays.shift() ?? 0)); drafts.set(p, { rows: rows.map((r) => r.key) }); },
    discard: async (p) => { drafts.delete(p); },
  };
  return { io, drafts, delay: (...ms: number[]) => { delays = ms; } };
}
const rows = (...keys: string[]) => keys.map((key) => ({ key }) as ReaderRow);
const files: ReaderFileState[] = [];

describe('kept draft writes and clears (release recheck 2)', () => {
  it('a discard after slow saves stays discarded when the project is reopened', async () => {
    const store = slowStore();
    const writer = draftWriter('p', store.io);
    store.delay(40, 40);
    const first = writer.save(files, rows('A101'));
    const second = writer.save(files, rows('A101', 'A103'));
    await writer.clear();
    await Promise.all([first, second]);
    await new Promise((r) => setTimeout(r, 60));
    expect(store.drafts.has('p')).toBe(false); // reopening finds nothing to restore
  });

  it('a save already running when the person discards ends before the discard removes the draft', async () => {
    const store = slowStore();
    const writer = draftWriter('p', store.io);
    store.delay(50);
    const running = writer.save(files, rows('A101'));
    await new Promise((r) => setTimeout(r, 10));
    const cleared = writer.clear();
    await Promise.all([running, cleared]);
    expect(store.drafts.has('p')).toBe(false);
  });

  it('a new reading started after the discard is kept, and a later clear does not wait on stale work', async () => {
    const store = slowStore();
    const writer = draftWriter('p', store.io);
    store.delay(40, 0);
    void writer.save(files, rows('old'));
    void writer.clear();
    await writer.save(files, rows('new-A201'));
    expect(store.drafts.get('p')).toEqual({ rows: ['new-A201'] });
  });

  it('clearing after the last units are saved (empty review) is not undone by an earlier progress save', async () => {
    const store = slowStore();
    const writer = draftWriter('p', store.io);
    store.delay(30);
    void writer.save(files, rows('A101', 'A102'));
    await writer.clear();
    await new Promise((r) => setTimeout(r, 50));
    expect(store.drafts.has('p')).toBe(false);
  });

  it('a failed save does not stop the next write or a clear', async () => {
    const store = slowStore();
    let fail = true;
    const writer = draftWriter('p', { ...store.io, save: async (...a) => { if (fail) { fail = false; throw new Error('offline'); } return store.io.save(...a); } });
    const original = console.error; console.error = () => undefined;
    await writer.save(files, rows('A101'));
    console.error = original;
    await writer.save(files, rows('A101', 'A102'));
    expect(store.drafts.get('p')).toEqual({ rows: ['A101', 'A102'] });
    await writer.clear();
    expect(store.drafts.has('p')).toBe(false);
  });
});
