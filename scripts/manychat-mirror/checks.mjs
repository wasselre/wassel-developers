import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, realpathSync, existsSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { Archive, mergeSnapshots, assertOutsideCheckout } from './archive.mjs';
import { BrowserbaseConnection, configuration, configurationFromFiles } from './browserbase.mjs';
import { capture, assertSourceUrl, ACCOUNT_ID } from './collector.mjs';
import { scopedManyChatCookies, parseManyChatCookieExport } from './cookie-scope.mjs';
import { readSpec, validatePage, advanceCursor, normalizeEvents, threadChanged } from './transport.mjs';
import { TransportArchive } from './transport-archive.mjs';
import { itemRow, targetConfiguration, publishArchive } from './publish.mjs';
import { originalMedia } from './media-source.mjs';

test('mirror publisher cannot target another project or publish while disabled', () => {
  const binding = { supabaseProjectRef: 'bcarvwvdwybriatohjoz' };
  const env = { SUPABASE_URL: 'https://bcarvwvdwybriatohjoz.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'synthetic', MANYCHAT_MIRROR_WRITE_ENABLED: 'true' };
  assert.equal(targetConfiguration(env, binding).origin, env.SUPABASE_URL);
  assert.throws(() => targetConfiguration({ ...env, SUPABASE_URL: 'https://another-project.supabase.co' }, binding), /independent/);
  assert.throws(() => targetConfiguration({ ...env, SUPABASE_URL: env.SUPABASE_URL + '.evil.test' }, binding), /independent/);
  assert.throws(() => targetConfiguration({ ...env, MANYCHAT_MIRROR_WRITE_ENABLED: 'false' }, binding), /disabled/);
});
test('publisher uses stable source keys and rejects foreign archive items', () => {
  const fixture = { accountId: ACCOUNT_ID, conversationId: '123', channel: 'whatsapp', key: 'fixture-source-identity',
    sortId: 1, sourceEventId: '1', sourceId: 'wamid.fixture', timestampUtc: '2026-10-07T00:00:00Z' };
  const row = itemRow(fixture, 'message');
  assert.equal(row.source_key.length, 64); assert.equal(itemRow(fixture, 'message').source_key, row.source_key);
  assert.throws(() => itemRow({ ...fixture, accountId: '999' }, 'message'), /Invalid/);
});

test('internal Inbox reads reject arbitrary paths, actions, contacts and channels', () => {
  assert.throws(() => readSpec('send', {}), /Unapproved/);
  assert.throws(() => readSpec('messages', { user_id: '123', type: 'whatsapp', limit: '50', send: true }), /Unapproved/);
  assert.throws(() => readSpec('messages', { user_id: '../999', type: 'whatsapp', limit: '50' }), /contact/);
  assert.throws(() => readSpec('messages', { user_id: '123', type: 'unknown', limit: '50' }), /parameters/);
  assert.equal(readSpec('details', { user_id: '123' }).method, 'GET');
});
const transportEvent = (id, extra = {}) => ({ page_id: ACCOUNT_ID, user_id: '123', message_id: id,
  sort_id: Number(id), timestamp: 1791298800, type: 'msgin_whatsapp', model: { type: 'text', text: 'same', _mid: `wamid.${id}` }, ...extra });
const transportPage = (messages, limiter = null) => ({ state: true, messages, limiter });
test('list/template bodies and incoming captions remain readable without dropping rich models', () => {
  const models = [{ type: 'wa_list_message', content: { body: 'List body' }, sections: [] },
    { type: 'template', content: { body: 'Template body' }, keyboard: [] }, { type: 'image', caption: 'Caption', url: 'https://example.test/fixture' }];
  const result = normalizeEvents(models.map((model, i) => transportEvent(String(i + 1), { model })), 'whatsapp');
  assert.deepEqual(result.messages.map(m => m.text), ['List body', 'Template body', 'Caption']);
  assert.deepEqual(result.messages.map(m => m.model), models);
});
test('media originals use known file fields and hosts, never arbitrary links or thumbnail hosts', () => {
  assert.equal(originalMedia({ kind: 'image', model: { url: 'https://manybot-files.manychat.io/fixture.jpg', mime_type: 'image/jpeg' } }).mime, 'image/jpeg');
  assert.ok(originalMedia({ kind: 'template', model: { content: { header: { url: 'https://manybot-files.s3.eu-central-1.amazonaws.com/fixture.pdf' } } } }).url);
  assert.equal(originalMedia({ kind: 'text', model: { url: 'https://example.test/fixture' } }), null);
  assert.ok(originalMedia({ kind: 'image', model: { url: 'https://manybot-thumbnails.s3.eu-central-1.amazonaws.com/fixture' } }).failure);
  assert.ok(originalMedia({ kind: 'image', model: { url: 'https://manybot-files.manychat.io.evil.test/fixture' } }).failure);
});
test('structured responses fail closed on account, contact and cursor drift', () => {
  assert.throws(() => validatePage('messages', transportPage([transportEvent('1', { page_id: '999' })]), '123'), /mismatch/);
  assert.throws(() => validatePage('messages', transportPage([transportEvent('1')]), '456'), /mismatch/);
  assert.throws(() => validatePage('messages', { state: true, messages: [] }), /schema/);
  assert.throws(() => validatePage('details', { state: true, user: { user_id: '999' } }, '123'), /mismatch/);
  assert.throws(() => advanceCursor(100, 100), /backwards/);
  assert.deepEqual(advanceCursor(100, null), { complete: true, cursor: null });
});
test('event parts retain repeated texts, missing channel IDs and system activity separately', () => {
  const result = normalizeEvents([transportEvent('1'), transportEvent('2'), transportEvent('3', { type: 'tag_added', model: { tag_id: 1 } }),
    transportEvent('4', { type: 'msgout_whatsapp', model: { messages: [{ type: 'text', content: { text: 'same' } }, { type: 'text', content: { text: 'same' } }] } })], 'whatsapp');
  assert.equal(result.messages.length, 4); assert.equal(result.system.length, 1);
  assert.equal(new Set(result.messages.map(m => m.key)).size, 4);
  assert.equal(result.messages[2].identityBasis, 'source_event_part_index');
  assert.equal(result.messages[2].bot, null);
});
test('source identities remain stable when numeric JSON IDs change representation', () => {
  const string = transportEvent('1', { model: { type: 'text', text: 'same', _mid: '17' } });
  const numeric = { ...string, user_id: 123, message_id: 1, model: { ...string.model, _mid: 17 } };
  assert.equal(normalizeEvents([string], 'sms').messages[0].key, normalizeEvents([numeric], 'sms').messages[0].key);
  assert.equal(normalizeEvents([{ ...string, type: 'tag_added' }], 'sms').system[0].key, normalizeEvents([{ ...numeric, type: 'tag_added' }], 'sms').system[0].key);
});
test('transport archive survives restart, deduplicates overlaps and retains terminal history after watch', () => temporary(dir => {
  const first = new TransportArchive(dir);
  first.save('messages', transportPage([transportEvent('1'), transportEvent('2')]), { contactId: '123', channel: 'whatsapp' });
  const historicalCheckpoint = first.manifest.conversations['123'].channels.whatsapp;
  first.save('messages', transportPage([transportEvent('2'), transportEvent('3')], 2), { contactId: '123', channel: 'whatsapp', historicalCheckpoint });
  first.close();
  const second = new TransportArchive(dir);
  try {
    assert.equal(second.export().uniqueMessages, 3);
    assert.equal(second.manifest.conversations['123'].channels.whatsapp.retainedHistoryComplete, true);
    assert.deepEqual(second.knownEvents('123', 'whatsapp'), new Set(['1', '2', '3']));
  } finally { second.close(); }
}));

test('completion requires every enabled source channel, including a channel not yet started', () => temporary(dir => {
  const archive = new TransportArchive(dir);
  try {
    archive.save('threads', { state: true, limiter: null, threads: [{ page_id: ACCOUNT_ID, user_id: '123',
      channels: [{ type: 'whatsapp', enabled: true }, { type: 'instagram', enabled: true }], timestamp: 1791298800, sort_id: 2 }] });
    archive.save('details', { state: true, user: { user_id: '123' } }, { contactId: '123' });
    archive.save('messages', transportPage([transportEvent('1')]), { contactId: '123', channel: 'whatsapp' });
    assert.equal(archive.export().conversationsCompleted, 0);
    archive.save('messages', transportPage([]), { contactId: '123', channel: 'instagram' });
    assert.equal(archive.export().retainedHistoryCompleteForInboxInventory, true);
  } finally { archive.close(); }
}));

test('discovered watcher activity stays pending across restarts until its history is reconciled', () => temporary(dir => {
  const thread = { page_id: ACCOUNT_ID, user_id: '123', channels: [{ type: 'whatsapp', enabled: true }], timestamp: 1791298800, sort_id: 1, last_lc_event: { message_id: '1' } };
  const first = new TransportArchive(dir);
  first.save('threads', { state: true, limiter: null, threads: [thread] });
  const changed = { ...thread, timestamp: thread.timestamp + 1, last_lc_event: { message_id: '2' } };
  first.save('threads', { state: true, limiter: 1, threads: [changed] }, { inventoryCheckpoint: first.manifest.inventory });
  first.close();
  const resumed = new TransportArchive(dir);
  assert.equal(resumed.manifest.conversations['123'].reconciliationPending, true);
  assert.equal(threadChanged(resumed.manifest.threads['123'], changed), false);
  resumed.markReconciled('123'); resumed.close();
  const reconciled = new TransportArchive(dir);
  try { assert.equal(reconciled.manifest.conversations['123'].reconciliationPending, false); }
  finally { reconciled.close(); }
  assert.equal(threadChanged(undefined, { ...thread, last_lc_event: {} }), true);
}));

test('indexed recovery replays a page saved before a crash and still recognizes older checkpointed event IDs', () => temporary(dir => {
  const first = new TransportArchive(dir);
  first.save('messages', transportPage([transportEvent('1')], 100), { contactId: '123', channel: 'whatsapp' });
  first.flush(true); first.close();
  writeFileSync(join(dir, 'raw-transport', 'messages-123-crash.json'), JSON.stringify({ accountId: ACCOUNT_ID, kind: 'messages',
    contactId: '123', channel: 'whatsapp', previousCursor: 100, observedAt: new Date(Date.now() + 1000).toISOString(), response: transportPage([transportEvent('2')], 50) }));
  const resumed = new TransportArchive(dir);
  try {
    assert.equal(resumed.manifest.conversations['123'].channels.whatsapp.cursor, 50);
    assert.deepEqual(resumed.knownEvents('123', 'whatsapp'), new Set(['1', '2']));
    assert.equal(resumed.export().uniqueMessages, 2);
  } finally { resumed.close(); }
}));

test('publisher and collector exclude each other and release the lease after a failed or dry publication', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'manychat-check-'));
  try {
    const archive = new TransportArchive(dir);
    await assert.rejects(publishArchive(dir, null), /still being collected/);
    archive.export(); archive.close();
    const dry = await publishArchive(dir, null);
    assert.equal(dry.dryRun, true);
    await assert.rejects(publishArchive(dir, null, { dryRun: false }));
    const resumed = new TransportArchive(dir); resumed.close();
  } finally {
    assert.equal(dirname(realpathSync(dir)), realpathSync(tmpdir()));
    assert.ok(basename(dir).startsWith('manychat-check-'));
    rmSync(dir, { recursive: true, force: true });
  }
});

test('manual cookie imports normalize expiry and reject mixed-site exports', () => {
  const fixture = { name: 'fixture', value: 'synthetic', domain: '.manychat.com', path: '/', expirationDate: 12345,
    secure: true, httpOnly: true, sameSite: 'no_restriction', storeId: 'excluded' };
  const [cookie] = parseManyChatCookieExport(JSON.stringify([fixture]));
  assert.equal(cookie.expires, 12345); assert.equal(cookie.sameSite, 'None'); assert.equal(cookie.httpOnly, true);
  assert.ok(!('storeId' in cookie));
  assert.throws(() => parseManyChatCookieExport(JSON.stringify([fixture, { ...fixture, domain: '.facebook.com' }])), /another site/);
  assert.throws(() => parseManyChatCookieExport('{}'), /JSON cookie array/);
});

test('streamed publication drains concurrent failures and replays source identities before advancing the watermark', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'manychat-check-')), originalFetch = globalThis.fetch;
  let fail = true, active = 0, peak = 0, syncWrites = 0;
  const written = new Map();
  try {
    const archive = new TransportArchive(dir);
    archive.save('details', { state: true, user: { user_id: '123', name: 'Synthetic' } }, { contactId: '123' });
    archive.save('messages', transportPage(Array.from({ length: 2200 }, (_, i) => transportEvent(String(i + 1)))), { contactId: '123', channel: 'whatsapp' });
    archive.export(); archive.close();
    const configPath = join(dir, 'fixture.env');
    writeFileSync(configPath, 'SUPABASE_URL=https://bcarvwvdwybriatohjoz.supabase.co\nSUPABASE_SERVICE_ROLE_KEY=synthetic\nMANYCHAT_MIRROR_WRITE_ENABLED=true\n');
    globalThis.fetch = async (url, options) => {
      assert.ok(url.startsWith('https://bcarvwvdwybriatohjoz.supabase.co/rest/v1/alkhoyool_manychat_'));
      const rows = JSON.parse(options.body); assert.ok(rows.length <= 500);
      active++; peak = Math.max(peak, active);
      try {
        await new Promise(resolve => setTimeout(resolve, 2));
        if (url.endsWith('_items')) {
          if (fail && rows.some(row => row.sort_id === 1001)) return { ok: false, status: 400 };
          for (const row of rows) written.set(row.source_key, row);
        }
        if (url.endsWith('_sync')) syncWrites++;
        return { ok: true, status: 201 };
      } finally { active--; }
    };
    await assert.rejects(publishArchive(dir, configPath, { dryRun: false }), /HTTP 400/);
    assert.equal(active, 0); assert.equal(peak, 4); assert.equal(syncWrites, 0);
    assert.equal(existsSync(join(dir, 'publish-checkpoint.json')), false);
    assert.equal(existsSync(join(dir, '.transport.lock')), false);
    fail = false;
    assert.deepEqual(await publishArchive(dir, configPath, { dryRun: false }), { dryRun: false, contacts: 1, items: 2200 });
    assert.equal(written.size, 2200); assert.equal(syncWrites, 1);
    assert.ok(JSON.parse(readFileSync(join(dir, 'publish-checkpoint.json'), 'utf8')).observedThrough);
    assert.deepEqual(await publishArchive(dir, configPath, { dryRun: false }), { dryRun: false, contacts: 0, items: 0 });
  } finally {
    globalThis.fetch = originalFetch;
    assert.equal(dirname(realpathSync(dir)), realpathSync(tmpdir()));
    assert.ok(basename(dir).startsWith('manychat-check-'));
    rmSync(dir, { recursive: true, force: true });
  }
});

test('saved-context configuration selects only Browserbase settings and rejects another account', () => temporary(dir => {
  const configPath = join(dir, 'fixture.env'), statePath = join(dir, 'state.json');
  writeFileSync(configPath, 'BROWSERBASE_API_KEY=fixture\nBROWSERBASE_PROJECT_ID=ours\nUNRELATED_PRIVATE_SETTING=excluded\n');
  writeFileSync(statePath, JSON.stringify({ accountId: ACCOUNT_ID, projectId: 'ours', contextId: 'fixture-context' }));
  assert.deepEqual(configurationFromFiles(configPath, statePath, ACCOUNT_ID), { apiKey: 'fixture', projectId: 'ours', contextId: 'fixture-context' });
  assert.throws(() => configurationFromFiles(configPath, statePath, 'other-account'), /mismatch/);
}));

test('session transfer excludes other sites and deceptive ManyChat suffixes', () => {
  const cookies = ['.manychat.com', 'app.manychat.com', '.facebook.com', '.google.com', 'notmanychat.com', 'manychat.com.evil.test']
    .map(domain => ({ domain, name: 'fixture', value: 'synthetic', path: '/', extraPrivateState: 'excluded' }));
  const scoped = scopedManyChatCookies(cookies);
  assert.deepEqual(scoped.map(cookie => cookie.domain), ['.manychat.com', 'app.manychat.com']);
  assert.ok(scoped.every(cookie => !('extraPrivateState' in cookie)));
  assert.throws(() => scopedManyChatCookies(cookies.slice(2)), /No ManyChat cookies/);
});

const block = (sourceId, text = 'same text', extra = {}) => ({ sourceId, text, direction: 'in',
  timestampRaw: '06 Oct 2026, 18:00', bot: false, html: '<div>fixture</div>', ordinal: 0, media: [], ...extra });
const snapshot = (blocks, extra = {}) => ({ version: 1, accountId: ACCOUNT_ID, conversationId: '123',
  channel: 'WhatsApp', observedAt: '2026-10-07T10:00:00.000Z', sequence: 0, blocks, ...extra });
function temporary(action) {
  const dir = mkdtempSync(join(tmpdir(), 'manychat-check-'));
  try { return action(dir); } finally {
    assert.equal(dirname(realpathSync(dir)), realpathSync(tmpdir()));
    assert.ok(basename(dir).startsWith('manychat-check-'));
    rmSync(dir, { recursive: true, force: true });
  }
}

test('same-minute identical messages retain distinct IDs; unidentified records remain raw', () => {
  const merged = mergeSnapshots([snapshot([block('one'), block('two'), block(null), block(null)])]);
  assert.equal(merged.messages.length, 2); assert.equal(merged.unidentifiedObservations, 2);
  assert.equal(merged.messages[0].timestampUtc, null);
});
test('overlapping pages update one source ID and retain media references without claiming bytes', () => {
  const merged = mergeSnapshots([snapshot([block('one')]), snapshot([block('one', 'edited',
    { media: [{ tag: 'img', url: 'https://example.test/fixture.jpg' }] })], { observedAt: '2026-10-07T10:01:00.000Z' })]);
  assert.equal(merged.messages.length, 1); assert.equal(merged.messages[0].text, 'edited');
  assert.equal(merged.messages[0].firstSeenAt, '2026-10-07T10:00:00.000Z');
  assert.equal(merged.messages[0].mediaBytesArchived, false);
});
test('channel and conversation identities do not collide', () => {
  const result = mergeSnapshots([snapshot([block('1')]), snapshot([block('1')], { channel: 'Instagram' }),
    snapshot([block('1')], { conversationId: '456' })]);
  assert.equal(result.messages.length, 3);
});
test('crash after raw save recovers on restart; replay is idempotent', () => temporary(dir => {
  const archive = new Archive(dir, ACCOUNT_ID);
  archive.save(snapshot([block('1')])); archive.close();
  writeFileSync(join(dir, 'raw', '123-crash.jsonl'), JSON.stringify(snapshot([block('1'), block('2')])) + '\n');
  const resumed = new Archive(dir, ACCOUNT_ID);
  try {
    resumed.save(snapshot([block('1'), block('2')]));
    assert.equal(resumed.export().uniqueMessages, 2);
    assert.equal(resumed.knownIds('123', 'WhatsApp').size, 2);
    assert.equal(readFileSync(join(dir, 'messages.jsonl'), 'utf8').trim().split('\n').length, 2);
  } finally { resumed.close(); }
}));
test('exclusive writer lock and account mismatch fail closed', () => temporary(dir => {
  const archive = new Archive(dir, ACCOUNT_ID);
  try {
    assert.throws(() => new Archive(dir, ACCOUNT_ID), /lock/);
    assert.throws(() => archive.save(snapshot([], { accountId: '999' })), /mismatch/);
  } finally { archive.close(); }
  assert.throws(() => new Archive(dir, '999'), /another account/);
  assert.equal(readdirSync(dir).includes('.collector.lock'), false);
}));
test('tracked archive paths and invalid source routes are rejected', () => temporary(dir => {
  assert.throws(() => assertOutsideCheckout(join(dir, 'archive'), dir), /outside/);
  assert.throws(() => assertOutsideCheckout(join(dir, '..still-inside'), dir), /outside/);
  assert.throws(() => configuration({}), /Missing/);
  assert.throws(() => assertSourceUrl('https://app.manychat.com/fb999/chat/123', '123'), /account/);
  assert.throws(() => assertSourceUrl(`https://app.manychat.com/fb${ACCOUNT_ID}/chat/1234`, '123'), /account/);
  assert.throws(() => assertSourceUrl('https://app.manychat.com/login'), /login/);
  assertSourceUrl(`https://app.manychat.com/fb${ACCOUNT_ID}/chat/123`, '123');
}));
test('Browserbase refuses another project Context before creating a session', async () => {
  const calls = [];
  const connection = new BrowserbaseConnection({ apiKey: 'fixture', projectId: 'ours', contextId: 'ctx' }, async url => {
    calls.push(url); return { ok: true, json: async () => ({ projectId: 'other' }) };
  });
  await assert.rejects(connection.connect(), /another project/); assert.equal(calls.length, 1);
});

test('collector and manual-login sessions use distinct persistence settings and release their session', async () => {
  for (const persist of [false, true]) {
    const calls = [];
    const connection = new BrowserbaseConnection({ apiKey: 'fixture', projectId: 'ours', contextId: `fixture-${persist}` }, async (url, options) => {
      calls.push({ url, body: options.body ? JSON.parse(options.body) : null });
      return { ok: true, json: async () => url.includes('/contexts/') ? { projectId: 'ours' } :
        { id: 'fixture-session', projectId: 'ours', status: 'COMPLETED', connectUrl: 'wss://example.test/fixture' } };
    }, async () => ({ close: async () => {} }));
    try {
      await connection.connect({ persist, keepAlive: persist });
      assert.equal(calls[1].body.browserSettings.context.persist, persist);
      assert.equal(calls[1].body.keepAlive, persist);
      assert.equal(calls[1].body.browserSettings.solveCaptchas, false);
    } finally { await connection.close(); }
    assert.equal(calls[2].body.status, 'REQUEST_RELEASE');
  }
});

function fakePage(frames, url) {
  let cursor = 0;
  const history = { waitFor: async () => {},
    evaluate: async fn => fn.name === 'readHistoryDom' ? frames[Math.min(cursor++, frames.length - 1)] : undefined };
  const tab = { getAttribute: async () => 'true' };
  return { goto: async target => { url ||= target; }, url: () => url,
    locator: () => history, waitForTimeout: async () => {},
    getByRole: (role, args) => args ? tab : { allTextContents: async () => ['WhatsApp', 'Reply', 'Note'] } };
}
const frame = ids => ({ blocks: ids.map(id => block(id)), loading: false, scroll: { top: 0, height: 500, client: 250 } });
test('older-page loading survives a delay and reports a heuristic boundary honestly', async () => {
  const frames = [frame(['3']), frame(['3']), frame(['1','2','3'])];
  const saved = [], boundaries = [];
  const archive = { save: s => saved.push(s), boundary: (...args) => boundaries.push(args) };
  await capture(fakePage(frames), archive, '123');
  assert.equal(mergeSnapshots(saved).messages.length, 3);
  assert.equal(boundaries[0][2].boundary, 'stable_top_unverified');
  assert.equal(boundaries[0][2].fullHistoryVerified, false);
});
test('watcher archives new messages and stops at a known source ID', async () => {
  const saved = [], boundaries = [];
  const archive = { knownIds: () => new Set(['old']), save: s => saved.push(s), boundary: (...args) => boundaries.push(args) };
  await capture(fakePage([frame(['new','old'])]), archive, '123', { stopOnOverlap: true });
  assert.equal(saved.length, 1); assert.equal(saved[0].blocks[0].sourceId, 'new');
  assert.equal(boundaries[0][2].boundary, 'previous_message_overlap');
});
test('account redirect never writes foreign-account messages', async () => {
  let saves = 0;
  await assert.rejects(capture(fakePage([frame(['1'])], 'https://app.manychat.com/fb999/chat/123'),
    { save: () => saves++, boundary: () => {} }, '123'), /account/);
  assert.equal(saves, 0);
});
