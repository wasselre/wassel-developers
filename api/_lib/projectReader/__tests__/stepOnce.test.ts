import { describe, expect, it, vi } from 'vitest';
import { requestKeyOf, stepKey, stepOnce, type ClaimState, type StepStore } from '../stepOnce';

/** An in-memory copy of app_reader_step_claim / app_reader_step_finish. */
function memoryStore(): StepStore & { rows: Map<string, { status: 'running' | 'done'; result?: unknown }> } {
  const rows = new Map<string, { status: 'running' | 'done'; result?: unknown }>();
  return {
    rows,
    async claim(key): Promise<ClaimState> {
      const row = rows.get(key);
      if (!row) { rows.set(key, { status: 'running' }); return { state: 'claimed' }; }
      return row.status === 'done' ? { state: 'done', result: row.result } : { state: 'running' };
    },
    async finish(key, result) {
      if (result === null) { if (rows.get(key)?.status === 'running') rows.delete(key); return; }
      rows.set(key, { status: 'done', result });
    },
  };
}

const noSleep = (): Promise<void> => Promise.resolve();

describe('stepOnce (board B10: one paid call per reader step)', () => {
  it('calls the model once and keeps the answer for the same step asked again', async () => {
    const store = memoryStore();
    const call = vi.fn(async () => ({ units: [1] }));
    const first = await stepOnce(store, 'k', 'read_page', call);
    const second = await stepOnce(store, 'k', 'read_page', call);
    expect(call).toHaveBeenCalledTimes(1);
    expect(first).toEqual({ result: { units: [1] }, reused: false });
    expect(second).toEqual({ result: { units: [1] }, reused: true });
  });

  it('a refresh while the call runs: the second request waits for the first call instead of paying again', async () => {
    const store = memoryStore();
    let release!: (v: unknown) => void;
    const firstCall = vi.fn(() => new Promise((resolve) => { release = resolve; }));
    const secondCall = vi.fn(async () => 'paid twice');
    const first = stepOnce(store, 'k', 'read_page', firstCall);
    await Promise.resolve();
    let polls = 0;
    const sleep = async (): Promise<void> => { polls += 1; if (polls === 2) release({ page: 7 }); await new Promise((r) => setTimeout(r, 0)); };
    const second = await stepOnce(store, 'k', 'read_page', secondCall, { sleep });
    expect(secondCall).not.toHaveBeenCalled();
    expect(second).toEqual({ result: { page: 7 }, reused: true });
    expect(await first).toEqual({ result: { page: 7 }, reused: false });
  });

  it('a failed call lets the step go, so the next request asks again', async () => {
    const store = memoryStore();
    await expect(stepOnce(store, 'k', 'read_page', async () => { throw new Error('boom'); })).rejects.toThrow('boom');
    expect(store.rows.has('k')).toBe(false);
    const retry = await stepOnce(store, 'k', 'read_page', async () => 'ok');
    expect(retry).toEqual({ result: 'ok', reused: false });
  });

  it('stops waiting after the wait limit and says busy, without calling', async () => {
    const store = memoryStore();
    store.rows.set('k', { status: 'running' });
    let t = 0;
    const call = vi.fn(async () => 'x');
    const out = await stepOnce(store, 'k', 'read_page', call, { now: () => t, sleep: async () => { t += 60_000; }, waitMs: 150_000 });
    expect(out).toEqual({ busy: true });
    expect(call).not.toHaveBeenCalled();
  });

  it('asks as before when the store cannot be reached (an older database)', async () => {
    const store: StepStore = { claim: async () => { throw new Error('function does not exist'); }, finish: async () => undefined };
    const out = await stepOnce(store, 'k', 'read_page', async () => 'read', { sleep: noSleep });
    expect(out).toEqual({ result: 'read', reused: false });
  });

  it('a failure to save the answer does not lose the answer just paid for', async () => {
    const store = memoryStore();
    store.finish = async () => { throw new Error('network'); };
    expect(await stepOnce(store, 'k', 'count_rooms', async () => 7)).toEqual({ result: 7, reused: false });
  });

  it('keys are hashed per step and only usable strings are accepted', () => {
    expect(stepKey('read_page', 'p|f.pdf|1|1|3|read_page')).toMatch(/^[0-9a-f]{64}$/);
    expect(stepKey('read_page', 'a')).not.toBe(stepKey('count_rooms', 'a'));
    expect(requestKeyOf('x')).toBe('x');
    expect(requestKeyOf('')).toBeNull();
    expect(requestKeyOf(5)).toBeNull();
    expect(requestKeyOf('x'.repeat(601))).toBeNull();
  });
});
