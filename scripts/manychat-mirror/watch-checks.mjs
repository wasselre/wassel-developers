// Watched contacts (alk_manychat_watch): contacts the Inbox thread list never
// shows are read by ID at the start of each run (a small fixed share, so an
// Inbox backlog never starves them), and marked checked. Also ManyChat's
// broadcast status lists (sent / delivered / read / clicked), read in a bounded
// step each run. Synthetic data only.
// Synthetic data only. Run: node --test scripts/manychat-mirror/watch-checks.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { runCollectorOnce, validateCheckpoint, watchedThread, broadcastStatusStep, targetedTags } from './cloud-runner.mjs';
import { readRequest, readSpec, validatePage } from './transport.mjs';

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

test('a watched contact the Inbox does not list is read by ID before the scan, and marked checked', async () => {
  const f = fixture();
  const result = await runCollectorOnce(f.store, {}, config, f.options);
  assert.equal(result.status, 'synced');
  assert.equal(result.watched, 1);
  assert.deepEqual(f.reads, ['details:555', 'messages:555', 'threads']);
  assert.deepEqual(f.rows, ['555:900']);
  assert.deepEqual(f.calls, ['profile:555', 'ack:555']);
  assert.deepEqual(f.checked, ['555']);
});

test('watched contacts are asked for once per run, and nothing happens when none are due', async () => {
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

test('an Inbox backlog does not starve watched contacts', async () => {
  // Thirty changed conversations wait in the Inbox queue; a watched contact still gets read this run.
  const backlog = Array.from({ length: 30 }, (_, i) => ({ page_id: '1569714', user_id: String(1000 + i), channels: [{ type: 'whatsapp', enabled: true }], timestamp: 1791453000, last_lc_event: { message_id: String(i) } }));
  const f = fixture({ inboxThreads: backlog });
  await runCollectorOnce(f.store, {}, { cycleBudgetMs: 25000, maxReadsPerCycle: 10 }, f.options);
  assert.deepEqual(f.checked, ['555']);
  assert.ok(f.reads.indexOf('details:555') < f.reads.indexOf('threads'));
});

test('ManyChat broadcast status: requests are exact, and responses are validated', () => {
  const r = readRequest('search', { state: 'delivered', content_id: '1293170400', holder: 'post20261011150425_395310', limiter: '40' });
  assert.equal(r.method, 'POST'); assert.equal(r.path, '/fb1569714/subscribers/search');
  assert.deepEqual(r.body, { filter: { operator: 'OR', groups: [{ operator: 'OR', items: [{ item: 'content:delivered_1293170400|post20261011150425_395310' }] }] }, limiter: 40 });
  assert.throws(() => readSpec('search', { state: 'tag', content_id: '1', holder: 'post20261011150425_1' }), /status list/);
  assert.throws(() => readSpec('search', { state: 'sent', content_id: '1', holder: 'x|content:sent_2' }), /status list/);
  assert.throws(() => readSpec('history', { limiter: '1;drop' }), /cursor/);
  // ManyChat's contact-search cursors are long integers (16+ digits).
  assert.equal(readRequest('search', { state: 'sent', content_id: '1294742238', holder: 'post20261014142352_082403', limiter: '1792074953123456' }).body.limiter, 1792074953123456);
  assert.equal(readRequest('history', { limiter: '1738859400:27343819' }).method, 'GET');
  assert.throws(() => validatePage('search', { state: true, users: [{ user_id: 'x' }], limiter: null }), /identity/);
  assert.throws(() => validatePage('history', { state: true, posts: [{ post_id: 1, timestamp: 2, flow: { page_id: '999' } }], limiter: null }), /identity/);
  assert.deepEqual(targetedTags({ operator: 'AND', groups: [
    { operator: 'AND', items: [{ type: 'suf', field: 'optin_whatsapp', operator: 'TRUE' }] },
    { operator: 'AND', items: [{ type: 'tag', operator: 'IS', value: 777 }, { type: 'tag', operator: 'IS_NOT', value: 5 }] }] }), [777]);
});

test('the status step finds the ManyChat broadcast by tag, then pages a list until it ends', async () => {
  const reads = [], found = [], saves = [];
  const pages = { history: [{ state: true, limiter: '100:1', posts: [
      { post_id: 9, timestamp: 2000, content_holder: 'post20261014142352_082403', flow: { name: 'Samma - BC-x', root_content_id: 55 },
        filter: { groups: [{ items: [{ type: 'tag', operator: 'IS', value: 777 }] }] }, stats: { sent: 3 } },
      { post_id: 8, timestamp: 900, flow: {}, filter: { groups: [] } }] }],
    search: [{ state: true, users: [{ user_id: 1, ts_last_wa_user_interaction: 2100 }, { user_id: 2 }], limiter: 40 }, { state: true, users: [{ user_id: 3 }], limiter: null }] };
  const read = async (kind, params) => { reads.push(kind + JSON.stringify(params)); return pages[kind].shift(); };
  let next = { kind: 'discover', since: 1000, broadcasts: [{ id: 'b', tag_id: 777 }] };
  const status = { next: async () => next, found: async (ids, posts) => { found.push({ ids, posts }); },
    save: async (job, rows, cursor, done) => { saves.push({ state: job.state, rows, cursor, done }); return { state: done ? 'delivered' : job.state }; } };
  assert.equal(await broadcastStatusStep(read, status, 6), 1); // the oldest post on the page predates the broadcast: stop
  assert.deepEqual(found[0].posts.map((p) => [p.post_id, p.content_id, p.tags]), [[9, 55, [777]]]);
  next = { kind: 'states', broadcast_id: 'b', post_id: 9, content_id: 55, content_holder: 'post20261014142352_082403', state: 'sent', cursor: null };
  pages.search.push({ state: true, users: [], limiter: null });
  assert.equal(await broadcastStatusStep(read, status, 3), 3);
  assert.deepEqual(saves.map((s) => [s.state, s.rows.map((r) => r.contact_id), s.cursor, s.done]),
    [['sent', ['1', '2'], '40', false], ['sent', ['3'], null, true], ['delivered', [], null, true]]);
  assert.equal(saves[0].rows[0].last_interaction, 2100);
});

test('a status list that fails is set aside, never stopping message collection', async () => {
  const saves = [];
  const status = { next: async () => ({ kind: 'states', broadcast_id: 'b', post_id: 9, content_id: 55, content_holder: 'post20261014142352_082403', state: 'read', cursor: '80' }),
    save: async (job, rows, cursor, done, error) => { saves.push(error); return {}; } };
  const used = await broadcastStatusStep(async () => { throw new Error('ManyChat read failure (HTTP 403)'); }, status, 4);
  assert.equal(used, 0); assert.match(saves[0], /403/);
});
