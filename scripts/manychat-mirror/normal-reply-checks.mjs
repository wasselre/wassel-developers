import test from 'node:test';
import assert from 'node:assert/strict';
import { normalReplyIntent, normalReplyBody, assertReplyPage, validateNativeReply, installReplyRehearsalBarrier, rehearseNormalReply } from './normal-reply.mjs';
const now = 1791383334000;
const input = { accountId: '1569714', contactId: '123', requestId: '11111111-1111-4111-8111-111111111111', text: 'مرحبا\nرد تجريبي' };
const details = { state: true, user: { user_id: '123', wa_id: '966500000000', ts_wa_customer_service_window_until: now / 1000 + 60 } };
const url = 'https://app.manychat.com/fb1569714/im/sendWhatsAppMessage?clear_question_context=true';
const candidate = () => ({ method: 'POST', url, body: normalReplyBody(input, details, now) });

test('one reply preserves operator text and excludes local app request ID from provider body', () => {
  const intent = normalReplyIntent(input), body = normalReplyBody(intent, details, now);
  assert.equal(body.text, input.text); assert.equal(body.pause_automation, true);
  assert.ok(!Object.hasOwn(body, 'requestId')); assert.ok(Object.isFrozen(intent));
  assert.equal(validateNativeReply(intent, details, candidate(), now).requestId, input.requestId);
});
test('bulk, templates, media, scheduling, foreign accounts and invalid recipients are rejected', () => {
  for (const value of [null, [], { ...input, accountId: '999' }, { ...input, contactId: ['123','456'] },
    { ...input, recipients: ['123','456'] }, { ...input, channel: 'instagram' }, { ...input, type: 'template' },
    { ...input, file: 'https://example.test/file' }, { ...input, schedule: now + 60 }, { ...input, contactId: '../123' },
    { ...input, requestId: 'reuse-me' }, { ...input, text: ' ' }, { ...input, text: 'x'.repeat(4097) }]) {
    assert.throws(() => normalReplyIntent(value), /Invalid/);
  }
});
test('recipient mismatch, missing WhatsApp identity and expired or unknown windows block preparation', () => {
  for (const value of [{ ...details, state: false }, { ...details, user: { ...details.user, user_id: '456' } },
    { ...details, user: { ...details.user, wa_id: null } },
    { ...details, user: { ...details.user, ts_wa_customer_service_window_until: now / 1000 } },
    { ...details, user: { ...details.user, ts_wa_customer_service_window_until: null } }]) {
    assert.throws(() => normalReplyBody(input, value, now));
  }
});
test('reply page must match exact account, contact and trusted origin', () => {
  assert.doesNotThrow(() => assertReplyPage('https://app.manychat.com/fb1569714/chat/123', input));
  for (const page of ['https://app.manychat.com/fb1569714/chat/456', 'https://app.manychat.com/fb999/chat/123',
    'https://app.manychat.com.evil.test/fb1569714/chat/123', 'https://user@app.manychat.com/fb1569714/chat/123',
    'https://app.manychat.com/fb1569714/chat/123?contact=456']) assert.throws(() => assertReplyPage(page, input));
});
test('captured native request cannot change target, text, timestamp, action, method or query', () => {
  for (const value of [{ ...candidate(), method: 'GET' }, { ...candidate(), url: url.replace('123','456').replace('1569714','999') },
    { ...candidate(), url: url.replace('sendWhatsAppMessage','sendBroadcast') }, { ...candidate(), url: url + '&recipients=456' },
    { ...candidate(), url: url.split('?')[0] }, { ...candidate(), url: url.replace('=true','=false') },
    { ...candidate(), url: url + '&clear_question_context=false' },
    ...[{ user_id: '456' }, { text: 'changed' }, { type: 'template' }, { pause_automation: false },
      { timestamp: now / 1000 - 120 }, { targets: ['123','456'] }].map(change => ({ ...candidate(), body: { ...candidate().body, ...change } }))]) {
    assert.throws(() => validateNativeReply(input, details, value, now));
  }
});

function fakePage({ draft = '', note = false, disabled = false } = {}) {
  const actions = []; let value = draft, sealed = false, currentUrl = 'about:blank';
  const editor = { count: async () => 1, inputValue: async () => value, fill: async text => { value = text; actions.push(text ? 'fill' : 'clear'); } };
  const button = { count: async () => 1, isEnabled: async () => !disabled, click: async () => { assert.ok(sealed, 'Network must be sealed before click'); actions.push('click'); } };
  const page = { url: () => currentUrl,
    routeWebSocket: async (_pattern, callback) => callback({ close() {} }), route: async () => {},
    context: () => ({ newCDPSession: async () => ({ send: async () => {} }), setOffline: async () => { sealed = true; actions.push('seal'); } }),
    getByRole: (role, opts) => role === 'tab' ? { count: async () => 1, getAttribute: async () => opts.name === 'Reply' && note ? 'false' : 'true' } : button,
    getByPlaceholder: () => editor, waitForRequest: async () => ({ method: () => 'POST', url: () => url, postData: () => JSON.stringify(candidate().body) }) };
  return { page, actions, setup: async () => { const barrier = await installReplyRehearsalBarrier(page); currentUrl = 'https://app.manychat.com/fb1569714/chat/123'; return barrier; } };
}
test('rehearsal seals network before send control and clears the draft afterward', async () => {
  const fake = fakePage(); const result = await rehearseNormalReply(fake.page, await fake.setup(), input, details, now);
  assert.deepEqual(fake.actions, ['fill', 'seal', 'click', 'clear']);
  assert.equal(result.status, 'rehearsed_unsent'); assert.equal(result.customerMessagesSent, 0);
});
test('existing drafts, Note tab and disabled composer cannot reach the send control', async () => {
  for (const config of [{ draft: 'existing operator draft' }, { note: true }, { disabled: true }]) {
    const fake = fakePage(config); await assert.rejects(rehearseNormalReply(fake.page, await fake.setup(), input, details, now));
    assert.ok(!fake.actions.includes('click'));
  }
});
test('a fabricated or another-page barrier cannot turn rehearsal into a live click', async () => {
  const fake = fakePage(), other = fakePage();
  await assert.rejects(rehearseNormalReply(fake.page, { seal: async () => {} }, input, details, now), /network barrier/);
  await assert.rejects(rehearseNormalReply(fake.page, await other.setup(), input, details, now), /network barrier/);
  assert.ok(!fake.actions.includes('click'));
});
test('rehearsal barrier closes sockets, bypasses service workers, blocks writes and seals all requests', async () => {
  const actions = [], routes = [], context = { newCDPSession: async () => ({ send: async (...args) => actions.push(args) }), setOffline: async value => actions.push(['offline', value]) };
  const page = { url: () => 'about:blank', routeWebSocket: async (_pattern, cb) => cb({ close: () => actions.push(['closeSocket']) }),
    context: () => context, route: async (_pattern, cb) => routes.push(cb) };
  const barrier = await installReplyRehearsalBarrier(page);
  const simulate = async (method, path) => { let action; await routes[0]({ request: () => ({ method: () => method, url: () => 'https://app.manychat.com' + path }), abort: async () => { action='blocked'; }, continue: async () => { action='continued'; } }); return action; };
  assert.equal(await simulate('POST', '/fb1569714/im/sendWhatsAppMessage'), 'blocked');
  assert.equal(await simulate('POST', '/fb1569714/im/loadThreads'), 'continued');
  await barrier.seal(); assert.equal(await simulate('GET', '/fb1569714/im/sendWhatsAppMessage'), 'blocked');
  assert.deepEqual(actions, [['closeSocket'], ['Network.setBypassServiceWorker', { bypass: true }], ['offline', true]]);
});
