// Watched contacts (alk_manychat_watch): contacts the Inbox thread list never
// shows are read by ID after the Inbox scan, once per run, and marked checked.
// Synthetic data only. Run: node --test scripts/manychat-mirror/watch-checks.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { runCollectorOnce, validateCheckpoint, watchedThread } from './cloud-runner.mjs';

const event = (id, contact) => ({ page_id: '1569714', user_id: contact, message_id: id, sort_id: Number(id), timestamp: 1791453000,
  type: 'msgin_whatsapp', model: { type: 'text', text: 'بيانات المشروع', reply: { _mid: 'wamid.t', type: 'template' } } });

function fixture({ due = ['555'], inboxThreads = [] } = {}) {
  const saved = { version: 1, scanCursor: null, scanActive: true, pending: [] };
  const calls = [], rows = [], checked = [], reads = [];
  let held = false, dueCalls = 0;
  const store = {
    state: async () => ({ enabled: true, checkpoint: structuredClone(saved) }),
    repliesPending: async () => false,
    lease: async (_, action) => { if (action === 'acquire') held = true; if (action === 'release') held = false; return true; },
    guard: async () => { assert.equal(held, true); },
    save: async (_, value) => { validateCheckpoint(value); Object.assign(saved, structuredClone(value)); },
    contacts: async () => new Map(), known: async () => [],
    profile: async (_, thread) => calls.push('profile:' + thread.user_id),
    messages: async (_, id, channel, events) => { rows.push(...events.map(e => id + ':' + e.message_id)); return events.length; },
    acknowledge: async (_, thread) => calls.push('ack:' + thread.user_id),
    finish: async () => ({ caughtUp: true }),
  };
  const watch = { due: async () => { dueCalls++; return due; }, checked: async id => { checked.push(id); } };
  const options = {
    browserFactory: () => ({ open: async () => ({}), close: async () => {} }), barrier: async () => {},
    transportFactory: () => ({ initialize: async () => {}, read: async (kind, params) => {
      reads.push(kind + (params?.user_id ? ':' + params.user_id : ''));
      if (kind === 'threads') return { state: true, threads: inboxThreads, limiter: null };
      if (kind === 'details') return { state: true, user: { user_id: params.user_id, name: 'Watched', wa_id: '966550000001' } };
      return { state: true, messages: [event('900', params.user_id)], limiter: null };
    } }),
    now: () => 0, watch,
  };
  return { store, options, calls, rows, checked, reads, dueCalls: () => dueCalls };
}
const config = { cycleBudgetMs: 25000, maxReadsPerCycle: 24 };

test('a watched contact the Inbox does not list is read by ID after the scan, and marked checked', async () => {
  const f = fixture();
  const result = await runCollectorOnce(f.store, {}, config, f.options);
  assert.equal(result.status, 'synced');
  assert.equal(result.watched, 1);
  assert.deepEqual(f.reads, ['threads', 'details:555', 'messages:555']);
  assert.deepEqual(f.rows, ['555:900']);
  assert.deepEqual(f.calls, ['profile:555', 'ack:555']);
  assert.deepEqual(f.checked, ['555']);
});

test('watched contacts are asked for once per run, after the Inbox, and nothing happens when none are due', async () => {
  const f = fixture({ due: [] });
  const result = await runCollectorOnce(f.store, {}, config, f.options);
  assert.equal(result.watched, 0);
  assert.equal(f.dueCalls(), 1);
  assert.deepEqual(f.reads, ['threads']);
});

test('a watched thread survives the checkpoint check (resumes after a restart)', () => {
  const checkpoint = { version: 1, scanCursor: null, scanActive: false, pending: [{ thread: watchedThread('1017509072'), prepared: false }] };
  assert.doesNotThrow(() => validateCheckpoint(checkpoint));
  assert.throws(() => validateCheckpoint({ ...checkpoint, pending: [{ thread: { ...watchedThread('1'), page_id: '999' }, prepared: false }] }));
});
