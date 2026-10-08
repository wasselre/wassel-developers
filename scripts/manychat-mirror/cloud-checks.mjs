import test from 'node:test';
import assert from 'node:assert/strict';
import { runCollectorOnce, activityChanged } from './cloud-runner.mjs';

const thread = (id = '123', channelTypes = ['whatsapp']) => ({ page_id: '1569714', user_id: id,
  channels: channelTypes.map(type => ({ type, enabled: true })), timestamp: 1791453000, last_lc_event: { message_id: '300' } });
const event = (id, contact = '123') => ({ page_id: '1569714', user_id: contact, message_id: id, sort_id: Number(id),
  timestamp: 1791453000, type: 'msgin_whatsapp', model: { type: 'text', text: 'synthetic', _mid: 'wamid.' + id } });
function fixture({ pages = [{ state: true, messages: [event('300'), event('100')], limiter: null }], channels, failure, pendingReply = false, extraThreads = [] } = {}) {
  const saved = { version: 1, scanCursor: null, scanActive: true, pending: [] };
  const calls = [], rows = new Map(); let readCount = 0, held = false, messages = 0;
  const sourceThread = thread('123', channels);
  const old = { history_complete: true, last_source_event_id: '100', last_activity_at: new Date(1791452000000).toISOString() };
  const store = {
    state: async () => ({ enabled: true, checkpoint: structuredClone(saved) }),
    repliesPending: async () => pendingReply,
    lease: async (_, action) => { calls.push(action); if (action === 'acquire') { held = true; return true; } if (action === 'release') { held = false; return true; } return held; },
    guard: async () => { assert.equal(held, true); },
    save: async (_, value) => { calls.push('checkpoint'); Object.assign(saved, structuredClone(value)); },
    contacts: async () => new Map([['123', old]]), known: async () => ['100'],
    profile: async () => calls.push('profile'),
    messages: async (_, id, channel, events) => {
      calls.push('items'); messages++;
      if (failure && messages === 1) throw new Error('database_unavailable');
      for (const value of events) rows.set(channel + ':' + value.message_id, value);
    },
    acknowledge: async () => calls.push('acknowledge'),
    finish: async () => ({ caughtUp: saved.pending.length === 0 && !saved.scanActive }),
  };
  const options = {
    browserFactory: () => ({ open: async () => { calls.push('open'); return {}; }, close: async () => calls.push('close') }),
    barrier: async () => calls.push('sealed'),
    transportFactory: () => ({ initialize: async () => calls.push('initialize'), read: async (kind, params) => {
      readCount++;
      if (kind === 'threads') return { state: true, threads: [sourceThread, ...extraThreads], limiter: null };
      if (kind === 'details') return { state: true, user: { user_id: params.user_id, name: 'Fixture' } };
      return pages.shift() || { state: true, messages: [], limiter: null };
    } }),
    now: () => 0,
  };
  return { store, options, saved, calls, rows, readCount: () => readCount };
}
const config = { cycleBudgetMs: 25000, maxReadsPerCycle: 24 };
test('changed activity uses stable source ID and timestamp, never relative preview text', () => {
  const source = thread(), baseline = { history_complete: true, last_source_event_id: '300', last_activity_at: new Date(source.timestamp * 1000).toISOString() };
  assert.equal(activityChanged(baseline, source), false);
  assert.equal(activityChanged({ ...baseline, last_source_event_id: '299' }, source), true);
  assert.equal(activityChanged({ ...baseline, history_complete: false }, source), true);
});
test('queued replies and disabled capability never open a source session', async () => {
  const f = fixture({ pendingReply: true });
  assert.equal((await runCollectorOnce(f.store, {}, config, f.options)).status, 'reply_priority');
  assert.deepEqual(f.calls, []);
  f.store.state = async () => ({ enabled: false });
  assert.equal((await runCollectorOnce(f.store, {}, config, f.options)).status, 'disabled');
  assert.deepEqual(f.calls, []);
});
test('another lease owner is never bypassed or expired', async () => {
  const f = fixture(); f.store.lease = async () => false;
  assert.equal((await runCollectorOnce(f.store, {}, config, f.options)).status, 'browser_busy');
  assert.deepEqual(f.calls, []);
});
test('source reads are sealed, whole overlap pages persist, session closes before lease release', async () => {
  const f = fixture(); const result = await runCollectorOnce(f.store, {}, config, f.options);
  assert.equal(result.reconciled, 1); assert.equal(f.rows.size, 2);
  assert.ok(f.calls.indexOf('acquire') < f.calls.indexOf('open'));
  assert.ok(f.calls.indexOf('sealed') < f.calls.indexOf('initialize'));
  assert.ok(f.calls.indexOf('items') < f.calls.indexOf('acknowledge'));
  assert.ok(f.calls.indexOf('close') < f.calls.indexOf('release'));
});
test('a failed database write never advances cursor or acknowledges activity', async () => {
  const f = fixture({ failure: true, pages: [{ state: true, messages: [event('300')], limiter: 200 }] });
  await assert.rejects(runCollectorOnce(f.store, {}, config, f.options), /database_unavailable/);
  assert.equal(f.saved.pending[0].channels[0].cursor, null);
  assert.equal(f.saved.pending[0].channels[0].complete, false);
  assert.ok(!f.calls.includes('acknowledge')); assert.ok(f.calls.includes('release'));
});
test('budgeted pagination resumes durably and acknowledges only after every channel', async () => {
  const f = fixture({ channels: ['whatsapp', 'instagram'], pages: [
    { state: true, messages: [event('300')], limiter: 200 },
    { state: true, messages: [event('200'), event('100')], limiter: null },
    { state: true, messages: [event('300')], limiter: null },
  ] });
  const first = await runCollectorOnce(f.store, {}, { ...config, maxReadsPerCycle: 3 }, f.options);
  assert.equal(first.pending, 1); assert.equal(f.saved.pending[0].channels[0].cursor, 200);
  assert.ok(!f.calls.includes('acknowledge'));
  await runCollectorOnce(f.store, {}, config, f.options);
  assert.equal(f.saved.pending.length, 0); assert.equal(f.calls.filter(call => call === 'acknowledge').length, 1);
});
test('a long history yields to another changed conversation after each saved page', async () => {
  const f = fixture({ extraThreads: [thread('456')], pages: [
    { state: true, messages: [event('300')], limiter: 200 },
    { state: true, messages: [event('300', '456')], limiter: null },
  ] });
  await runCollectorOnce(f.store, {}, { ...config, maxReadsPerCycle: 5 }, f.options);
  assert.equal(f.saved.pending.length, 1);
  assert.equal(f.saved.pending[0].thread.user_id, '123');
  assert.equal(f.saved.pending[0].channels[0].cursor, 200);
  assert.equal(f.calls.filter(call => call === 'acknowledge').length, 1);
});
test('a reply arriving during collection yields before the next history read', async () => {
  const f = fixture(); f.store.repliesPending = async () => f.calls.includes('profile');
  const result = await runCollectorOnce(f.store, {}, config, f.options);
  assert.equal(result.pending, 1); assert.equal(f.saved.pending[0].prepared, true);
  assert.ok(!f.calls.includes('items')); assert.ok(f.calls.includes('release'));
});
test('uncertain browser release retains Postgres lease and does not permit another session', async () => {
  const f = fixture(); f.options.browserFactory = () => ({ open: async () => ({}), close: async () => { throw new Error('uncertain'); } });
  await assert.rejects(runCollectorOnce(f.store, {}, config, f.options), /browser_release_unconfirmed/);
  assert.ok(!f.calls.includes('release'));
});
test('foreign account data fails without updating mirror items', async () => {
  const f = fixture({ pages: [{ state: true, messages: [{ ...event('300'), page_id: '999' }], limiter: null }] });
  await assert.rejects(runCollectorOnce(f.store, {}, config, f.options), /mismatch/);
  assert.ok(!f.calls.includes('items')); assert.ok(f.calls.includes('release'));
});
