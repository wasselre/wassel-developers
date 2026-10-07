import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, realpathSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { Archive, mergeSnapshots, assertOutsideCheckout } from './archive.mjs';
import { BrowserbaseConnection, configuration } from './browserbase.mjs';
import { capture, assertSourceUrl, ACCOUNT_ID } from './collector.mjs';
import { scopedManyChatCookies, parseManyChatCookieExport } from './cookie-scope.mjs';

test('manual cookie imports normalize expiry and reject mixed-site exports', () => {
  const fixture = { name: 'fixture', value: 'synthetic', domain: '.manychat.com', path: '/', expirationDate: 12345,
    secure: true, httpOnly: true, sameSite: 'no_restriction', storeId: 'excluded' };
  const [cookie] = parseManyChatCookieExport(JSON.stringify([fixture]));
  assert.equal(cookie.expires, 12345); assert.equal(cookie.sameSite, 'None'); assert.equal(cookie.httpOnly, true);
  assert.ok(!('storeId' in cookie));
  assert.throws(() => parseManyChatCookieExport(JSON.stringify([fixture, { ...fixture, domain: '.facebook.com' }])), /another site/);
  assert.throws(() => parseManyChatCookieExport('{}'), /JSON cookie array/);
});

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
        { id: 'fixture-session', projectId: 'ours', connectUrl: 'wss://example.test/fixture' } };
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
