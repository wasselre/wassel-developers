import { describe, expect, it } from 'vitest';
import { backoffMs, failureCode, superviseCollector } from './cloud-retry.mjs';
import { runCollectorOnce } from './cloud-runner.mjs';

const dbDown = () => new Error('database_unavailable');

// A fake clock: sleeping advances time, and the run stops after `cycles` successes.
function harness({ outcomes, failed = async () => {}, lease = async () => true, cycles = 1 }) {
  let clock = 0, successes = 0;
  const waits = [], logs = [], failures = [], leaseCalls = [];
  const store = {
    failed: async code => { failures.push(code); await failed(code); },
    lease: async (token, action) => { leaseCalls.push([token, action]); return lease(token, action); },
  };
  const runOnce = async () => {
    const next = outcomes.shift();
    if (next instanceof Error) throw next;
    successes++;
    return next || { status: 'synced' };
  };
  const options = { mode: 'watch', store, runOnce, pollIntervalMs: 1000, now: () => clock,
    stopped: () => successes >= cycles, log: entry => logs.push(entry),
    sleep: async ms => { waits.push(ms); clock += ms; } };
  return { options, waits, logs, failures, leaseCalls };
}

describe('collector retry supervisor', () => {
  it('backs off 5s, 10s, 20s … and caps at 5 minutes', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 12].map(attempt => backoffMs(attempt)))
      .toEqual([5000, 10000, 20000, 40000, 80000, 160000, 300000, 300000, 300000]);
  });

  it('classifies unknown errors as source failures and keeps known codes', () => {
    expect(failureCode(dbDown())).toBe('database_unavailable');
    expect(failureCode(new Error('fetch failed'))).toBe('source_unavailable');
    expect(failureCode(undefined)).toBe('source_unavailable');
  });

  it('retries database_unavailable inside the process instead of exiting', async () => {
    const h = harness({ outcomes: [dbDown(), dbDown(), dbDown(), { status: 'synced' }] });
    const result = await superviseCollector(h.options);
    expect(result.status).toBe('shutdown');
    expect(h.waits).toEqual([5000, 10000, 20000]);
    expect(h.logs.filter(entry => entry.status === 'retrying').map(entry => entry.code)).toEqual(Array(3).fill('database_unavailable'));
    expect(h.logs.find(entry => entry.status === 'recovered')).toMatchObject({ attempts: 3, downMs: 35000 });
    // A blip shorter than two minutes never marks the collector failed (no alert).
    expect(h.failures).toEqual([]);
  });

  it('survives a 16-hour outage and reports it once after two minutes', async () => {
    const outage = Array.from({ length: 200 }, dbDown); // 200 attempts ≈ 16 h at the 5 min cap
    const h = harness({ outcomes: [...outage, { status: 'synced' }] });
    const result = await superviseCollector(h.options);
    expect(result.status).toBe('shutdown');
    expect(Math.max(...h.waits)).toBe(300000);
    expect(h.waits.reduce((sum, ms) => sum + ms, 0)).toBeGreaterThan(16 * 3600 * 1000);
    expect(h.failures).toEqual(['database_unavailable']);
  });

  it('keeps trying to report the failure while the database itself is down', async () => {
    let reachable = false;
    const h = harness({ outcomes: [...Array.from({ length: 8 }, dbDown), { status: 'synced' }],
      failed: async () => { if (!reachable) { reachable = true; throw dbDown(); } } });
    await superviseCollector(h.options);
    // 5+10+20+40 = 75s (<2 min, no report); then one failed write and one success.
    expect(h.failures).toEqual(['database_unavailable', 'database_unavailable']);
  });

  it('resets the backoff after a successful cycle', async () => {
    const h = harness({ cycles: 2, outcomes: [dbDown(), dbDown(), { status: 'synced' }, dbDown(), { status: 'synced' }] });
    await superviseCollector(h.options);
    expect(h.waits).toEqual([5000, 10000, 1000, 5000]);
  });

  it('waits for the database gate while disabled instead of exiting', async () => {
    const h = harness({ cycles: 2, outcomes: [{ status: 'disabled' }, { status: 'synced' }] });
    const result = await superviseCollector({ ...h.options, disabledPollMs: 60000 });
    expect(result.status).toBe('shutdown');
    expect(h.waits).toEqual([60000]);
  });

  it('stops only when a browser may still be running, keeping the lease', async () => {
    const h = harness({ outcomes: [new Error('browser_release_unconfirmed'), { status: 'synced' }] });
    const result = await superviseCollector(h.options);
    expect(result).toMatchObject({ status: 'stopped', code: 'browser_release_unconfirmed', leaseHeld: true });
    expect(h.failures).toEqual(['browser_release_unconfirmed']);
    expect(h.leaseCalls).toEqual([]);
  });

  it('once mode still reports and stops on the first failure', async () => {
    const h = harness({ outcomes: [dbDown()] });
    const result = await superviseCollector({ ...h.options, mode: 'once' });
    expect(result).toMatchObject({ status: 'stopped', code: 'database_unavailable' });
    expect(h.failures).toEqual(['database_unavailable']);
  });

  it('frees a lease a failed cycle left behind before the next cycle', async () => {
    const leaseError = Object.assign(dbDown(), { leaseToken: 'token-1' });
    const h = harness({ outcomes: [leaseError, { status: 'synced' }] });
    await superviseCollector(h.options);
    expect(h.leaseCalls).toEqual([['token-1', 'release']]);
    expect(h.logs.find(entry => entry.status === 'lease_released')).toMatchObject({ released: true });
  });

  it('keeps retrying the release while the database is down, then frees it', async () => {
    let down = 2;
    const leaseError = Object.assign(dbDown(), { leaseToken: 'token-1' });
    const h = harness({ outcomes: [leaseError, { status: 'synced' }],
      lease: async () => { if (down-- > 0) throw dbDown(); return true; } });
    await superviseCollector(h.options);
    expect(h.leaseCalls.map(call => call[1])).toEqual(['release', 'release', 'release']);
    expect(h.waits).toEqual([5000, 10000, 20000]);
  });

  it('tries once more to free the lease on shutdown', async () => {
    let stop = false;
    const leaseError = Object.assign(dbDown(), { leaseToken: 'token-9' });
    const h = harness({ outcomes: [leaseError] });
    const result = await superviseCollector({ ...h.options, stopped: () => stop,
      sleep: async () => { stop = true; } });
    expect(result).toMatchObject({ status: 'shutdown', leaseHeld: false });
    expect(h.leaseCalls).toEqual([['token-9', 'release']]);
  });
});

// The real runner against a store whose release fails while the database is down.
function leaseStore() {
  let owner = null, releaseFailures = 1;
  const saved = { version: 1, scanCursor: null, scanActive: false, pending: [] };
  return {
    owner: () => owner,
    state: async () => ({ enabled: true, checkpoint: structuredClone(saved) }),
    repliesPending: async () => false,
    lease: async (token, action) => {
      if (action === 'acquire') { if (owner && owner !== token) return false; owner = token; return true; }
      if (action === 'renew') return owner === token;
      if (releaseFailures > 0) { releaseFailures--; throw dbDown(); }
      const mine = owner === token; if (mine) owner = null; return mine;
    },
    guard: async token => { if (owner !== token) throw new Error('lease_lost'); },
    save: async () => {}, contacts: async () => new Map(),
    finish: async () => { throw dbDown(); },
    failed: async () => {},
  };
}

describe('collector lease after a database outage', () => {
  it('tags the lease token when release fails and the supervisor frees it', async () => {
    const store = leaseStore();
    const options = { browserFactory: () => ({ open: async () => ({}), close: async () => {} }), barrier: async () => {},
      transportFactory: () => ({ initialize: async () => {}, read: async () => ({ state: true, threads: [], limiter: null }) }) };
    const config = { cycleBudgetMs: 25000, maxReadsPerCycle: 24 };
    const error = await runCollectorOnce(store, {}, config, options).catch(caught => caught);
    expect(error.message).toBe('database_unavailable');
    expect(error.leaseToken).toBe(store.owner());

    let cycles = 0;
    const logs = [];
    store.finish = async () => ({ caughtUp: true });
    await superviseCollector({ mode: 'watch', store, pollIntervalMs: 1000, sleep: async () => {}, log: entry => logs.push(entry),
      stopped: () => cycles >= 1, runOnce: async () => { cycles++; throw error; } });
    expect(store.owner()).toBe(null);

    // With the lease free, a fresh cycle acquires it and releases it again.
    const result = await runCollectorOnce(store, {}, config, options);
    expect(result.status).toBe('synced');
    expect(store.owner()).toBe(null);
  }, 15000);
});
