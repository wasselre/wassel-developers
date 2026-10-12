import { describe, expect, it } from 'vitest';
import { ReplyStore } from './store.mjs';
import { runReplyOnce } from './runner.mjs';
import { probeReplySource } from './preflight.mjs';
import { backoffMs, superviseReplies } from './supervisor.mjs';

// An in-memory outbox and browser lease with the same transitions as the SQL
// functions (20261007160012_alkhoyool_manychat_replies.sql). `down()` makes a
// call fail before it runs; `lose()` runs it and then loses the reply.
function fakeDb({ rows = 1, down = () => false, lose = () => false } = {}) {
  const db = { owner: null, enabled: true, sends: 0, rows: new Map(), down, lose };
  for (let i = 1; i <= rows; i++) {
    const id = `10000000-0000-4000-8000-00000000000${i}`;
    db.rows.set(id, { request_id: id, account_id: '1569714', contact_id: String(100 + i), recipient_wa_id: '96650000000' + i,
      text_content: 'synthetic ' + i, state: 'queued', worker_token: null, created_at: i, expires_at: new Date(Date.now() + 3600000).toISOString() });
  }
  const call = (name, fn) => {
    if (db.down(name)) throw new Error('queue_unavailable');
    const value = fn();
    if (db.lose(name)) throw new Error('queue_unavailable');
    return value;
  };
  const owned = token => { if (db.owner !== token) throw new Error('queue_unavailable'); };
  const rpc = {
    browser_lease: ({ p_token, p_action }) => {
      if (p_action === 'acquire') { if (db.owner && db.owner !== p_token) return false; db.owner = p_token; return true; }
      if (p_action === 'renew') return db.owner === p_token;
      if ([...db.rows.values()].some(row => row.worker_token === p_token && ['preparing', 'attempting'].includes(row.state))) throw new Error('queue_unavailable');
      if (db.owner !== p_token) return false; db.owner = null; return true;
    },
    reply_claim: ({ p_token }) => {
      owned(p_token);
      const row = [...db.rows.values()].filter(row => row.state === 'queued').sort((a, b) => a.created_at - b.created_at)[0];
      if (!row) return null;
      Object.assign(row, { state: 'preparing', worker_token: p_token }); return { ...row };
    },
    reply_begin: ({ p_token, p_request }) => {
      owned(p_token); const row = db.rows.get(p_request);
      if (row?.worker_token !== p_token || row.state !== 'preparing') throw new Error('queue_unavailable');
      row.state = 'attempting'; return true;
    },
    reply_finish: ({ p_token, p_request, p_state, p_code, p_event, p_message }) => {
      owned(p_token); const row = db.rows.get(p_request);
      if (row?.worker_token !== p_token) throw new Error('queue_unavailable');
      const valid = (row.state === 'preparing' && p_state === 'blocked') || (row.state === 'attempting' && p_state === 'uncertain') ||
        (['attempting', 'uncertain'].includes(row.state) && p_state === 'confirmed' && p_event && p_message);
      if (!valid) throw new Error('queue_unavailable');
      Object.assign(row, { state: p_state, error_code: p_code, source_event_id: p_event }); return true;
    },
  };
  const store = Object.create(ReplyStore.prototype);
  Object.assign(store, {
    rpc: async (name, params) => call(name, () => rpc[name](params)),
    read: async id => call('read', () => ({ ...db.rows.get(id) })),
    claimedBy: async token => call('claimed_by', () => [...db.rows.values()]
      .filter(row => row.worker_token === token && ['preparing', 'attempting'].includes(row.state)).map(row => ({ request_id: row.request_id, state: row.state }))),
    heartbeat: async () => call('heartbeat', () => { if (!db.enabled) throw new Error('worker_disabled'); }),
    enabled: async () => call('enabled', () => db.enabled && !db.gateLags),
    offline: async () => call('offline', () => {}),
    probeContact: async () => call('probe_contact', () => ({ contact_id: '101', whatsapp_id: '966500000001' })),
  });
  return { db, store };
}

// The sealed adapter's contract: the send is forwarded only after a durable
// begin returned true; otherwise it fails as preparation_failed, unsent.
function fakeSource(db, { closeFails = false, afterSend = () => {} } = {}) {
  return {
    browserFactory: () => ({ open: async () => ({}), close: async () => { if (closeFails) throw new Error('unknown'); } }),
    prepare: async (_page, job, begin) => ({
      read: async () => ({ state: true }),
      send: async () => {
        let ok; try { ok = await begin(Date.now() / 1000 + 3600, []); } catch { throw new Error('preparation_failed'); }
        if (ok !== true) throw new Error('preparation_failed');
        db.sends++; afterSend();
        return { state: 'confirmed', eventId: 'event-' + job.request_id.slice(-1), messageId: 'wamid.' + job.request_id.slice(-1) };
      },
    }),
  };
}

function run(db, store, { mode = 'watch', source = fakeSource(db), stopWhen = () => false, onSleep = () => {}, maxSleeps = 200, disabledPollMs } = {}) {
  let clock = 0, sleeps = 0, done = false;
  const waits = [], logs = [];
  const finished = () => [...db.rows.values()].every(row => !['queued', 'preparing', 'attempting'].includes(row.state)) && db.owner === null;
  const promise = superviseReplies({ mode, store, now: () => clock, log: entry => logs.push(entry), disabledPollMs,
    stopped: () => done || sleeps >= maxSleeps,
    probe: () => probeReplySource(store, {}, source),
    runOnce: () => runReplyOnce(store, {}, { ...source, ready: () => store.heartbeat() }),
    sleep: async ms => { waits.push(ms); clock += ms; sleeps++; onSleep({ clock, sleeps, db }); if (stopWhen({ db, finished })) done = true; } });
  return promise.then(result => ({ result, waits, logs, clock }));
}
const terminal = ({ finished }) => finished();
const states = db => [...db.rows.values()].map(row => row.state);

describe('reply sender supervisor', () => {
  it('backs off 5s … 5 min', () => {
    expect([1, 2, 3, 7, 20].map(n => backoffMs(n))).toEqual([5000, 10000, 20000, 300000, 300000]);
  });

  it('retries a database outage at startup and before a claim, then sends each reply once', async () => {
    const { db, store } = fakeDb({ rows: 2 });
    let now = 0; db.down = () => now < 60000;
    const { result, waits, logs } = await run(db, store, { onSleep: ({ clock }) => { now = clock; }, stopWhen: terminal });
    expect(result.status).toBe('shutdown');
    expect(waits.slice(0, 4)).toEqual([5000, 10000, 20000, 40000]);
    expect(logs.filter(entry => entry.status === 'retrying').every(entry => entry.code === 'queue_unavailable')).toBe(true);
    expect(logs.some(entry => entry.status === 'source_ready')).toBe(true);
    expect(states(db)).toEqual(['confirmed', 'confirmed']);
    expect(db.sends).toBe(2);
    expect(db.owner).toBe(null);
  });

  it('waits out the collector holding the shared lease at startup', async () => {
    const { db, store } = fakeDb();
    db.owner = 'collector-token';
    const { result, logs } = await run(db, store, { onSleep: ({ sleeps }) => { if (sleeps === 2) db.owner = null; }, stopWhen: terminal });
    expect(result.status).toBe('shutdown');
    expect(logs.filter(entry => entry.status === 'retrying').map(entry => entry.code)).toEqual(['browser_busy', 'browser_busy']);
    expect(db.sends).toBe(1);
  });

  it('frees a lease whose acquire reply was lost, then continues', async () => {
    const { db, store } = fakeDb();
    let lost = 0; db.lose = name => name === 'browser_lease' && db.owner && lost++ === 1; // the run's acquire, after the probe's
    const { result, logs } = await run(db, store, { stopWhen: terminal });
    expect(result.status).toBe('shutdown');
    expect(logs.find(entry => entry.status === 'recovered_lease')).toMatchObject({ phase: 'preflight' });
    expect(db.sends).toBe(1);
    expect(db.owner).toBe(null);
  });

  it('blocks a reply whose claim reply was lost, without opening a browser, and keeps sending others', async () => {
    const { db, store } = fakeDb({ rows: 2 });
    let lost = false; db.lose = name => name === 'reply_claim' && !lost && (lost = true);
    const { result } = await run(db, store, { stopWhen: terminal });
    expect(result.status).toBe('shutdown');
    const [first, second] = [...db.rows.values()];
    expect(first).toMatchObject({ state: 'blocked', error_code: 'preparation_failed' });
    expect(second.state).toBe('confirmed');
    expect(db.sends).toBe(1);
  });

  it('records a confirmed send whose result could not be written, once, and continues', async () => {
    const { db, store } = fakeDb({ rows: 2 });
    let outage = false;
    db.down = () => outage;
    const source = fakeSource(db, { afterSend: () => { if (db.sends === 1) outage = true; } });
    const { result, logs } = await run(db, store, { source, onSleep: ({ sleeps }) => { if (sleeps === 3) outage = false; }, stopWhen: terminal });
    expect(result.status).toBe('shutdown');
    const [first, second] = [...db.rows.values()];
    expect(first).toMatchObject({ state: 'confirmed', source_event_id: 'event-1' });
    expect(second.state).toBe('confirmed');
    expect(db.sends).toBe(2);
    expect(logs.filter(entry => entry.status === 'retrying').length).toBeGreaterThanOrEqual(2);
    expect(logs.find(entry => entry.status === 'recovered_lease')).toMatchObject({ phase: 'job' });
  });

  it('still stops after a claimed reply fails before its send, once it is recorded and the lease is free', async () => {
    const { db, store } = fakeDb({ rows: 2 });
    let outage = false; db.down = name => outage || (name === 'reply_begin' && (outage = true));
    const { result } = await run(db, store, { onSleep: ({ sleeps }) => { if (sleeps === 2) outage = false; } });
    expect(result).toMatchObject({ status: 'stopped', code: 'reply_requires_review' });
    expect(states(db)).toEqual(['blocked', 'queued']);
    expect(db.sends).toBe(0);
    expect(db.owner).toBe(null);
  });

  it('marks uncertain, never re-sends, when a begin committed but its reply was lost', async () => {
    const { db, store } = fakeDb();
    let outage = false; db.down = () => outage;
    db.lose = name => name === 'reply_begin' && (outage = true);
    const { result } = await run(db, store, { onSleep: ({ sleeps }) => { if (sleeps === 2) outage = false; } });
    expect(result.status).toBe('stopped');
    expect(states(db)).toEqual(['uncertain']);
    expect(db.sends).toBe(0);
    expect(db.owner).toBe(null);
  });

  it('stops at once and keeps the lease when the browser close is unconfirmed', async () => {
    const { db, store } = fakeDb();
    let probing = true;
    const base = fakeSource(db), broken = fakeSource(db, { closeFails: true });
    const source = { prepare: base.prepare, browserFactory: () => (probing ? (probing = false, base) : broken).browserFactory() };
    const { result, waits } = await run(db, store, { source });
    expect(result).toMatchObject({ status: 'stopped', code: 'browser_release_unconfirmed_lease_retained', leaseHeld: true });
    expect(db.owner).not.toBe(null);
    expect(waits).toEqual([]);
  });

  it('waits while switched off without a browser or the lease, then probes and sends', async () => {
    const { db, store } = fakeDb();
    db.enabled = false;
    let opened = 0, leased = 0;
    const base = fakeSource(db);
    const source = { prepare: base.prepare, browserFactory: () => { opened++; return base.browserFactory(); } };
    const rpc = store.rpc; store.rpc = async (name, params) => { if (name === 'browser_lease') leased++; return rpc(name, params); };
    const { result, waits, logs } = await run(db, store, { source, disabledPollMs: 60000,
      onSleep: ({ sleeps }) => { if (sleeps === 2) { expect([opened, leased]).toEqual([0, 0]); db.enabled = true; } }, stopWhen: terminal });
    expect(result.status).toBe('shutdown');
    expect(waits.slice(0, 2)).toEqual([60000, 60000]);
    expect(logs.filter(entry => entry.status === 'disabled')).toHaveLength(1);
    expect(logs.some(entry => entry.status === 'source_ready')).toBe(true);
    expect(db.sends).toBe(1);
    expect(db.owner).toBe(null);
  });

  it('switched off mid-run: frees the lease and waits for the gates again', async () => {
    const { db, store } = fakeDb({ rows: 0 });
    let cycles = 0;
    const { result, waits } = await run(db, store, { maxSleeps: 4, onSleep: () => { if (++cycles === 1) db.enabled = false; } });
    expect(result.status).toBe('shutdown');
    expect(waits).toEqual([3000, 60000, 60000, 60000]);
    expect(db.owner).toBe(null);
  });

  it('once mode reports a switched-off sender without a browser', async () => {
    const { db, store } = fakeDb();
    db.enabled = false;
    const { result } = await run(db, store, { mode: 'once' });
    expect(result.status).toBe('disabled');
    expect(db.owner).toBe(null);
  });

  it('frees a lease left by a failed release when shutting down', async () => {
    const { db, store } = fakeDb();
    let releases = 0; db.down = name => name === 'browser_lease' && db.owner && db.rows.values().next().value.state === 'confirmed' && releases++ === 0;
    const { result } = await run(db, store, { stopWhen: () => true });
    expect(result).toMatchObject({ status: 'shutdown', leaseHeld: false });
    expect(db.owner).toBe(null);
    expect(db.sends).toBe(1);
  });

  it('once mode stops on the first failure', async () => {
    const { db, store } = fakeDb();
    db.down = name => name === 'heartbeat';
    const { result } = await run(db, store, { mode: 'once' });
    expect(result).toMatchObject({ status: 'stopped', code: 'queue_unavailable', leaseHeld: false });
    expect(db.owner).toBe(null);
  });
});
