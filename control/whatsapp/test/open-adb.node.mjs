import test from 'node:test';
import assert from 'node:assert/strict';
import { createDuoPlusClient, DUOPLUS_BASE_URL } from '../lib/duoplus.mjs';
import { openPhoneAdb } from '../lineService/index.mjs';

const key = 'synthetic-duoplus-key';

test('openAdb dry-run names only the documented path and the phone, never the key', async () => {
  let called = false;
  const client = createDuoPlusClient({ apiKey: key, fetchImpl: async () => { called = true; } });
  const result = await client.openAdb(['P1']);
  assert.equal(called, false);
  assert.equal(result.dryRun, true);
  assert.equal(result.request.url, `${DUOPLUS_BASE_URL}/api/v1/cloudPhone/openAdb`);
  assert.deepEqual(result.request.body, { image_ids: ['P1'] });
  assert.equal(result.request.headers['DuoPlus-API-Key'], '[redacted]');
});

test('openAdb applies one POST and refuses a bad or oversized batch before any request', async () => {
  const seen = [];
  const client = createDuoPlusClient({
    apiKey: key,
    fetchImpl: async (url, init) => { seen.push({ url, body: JSON.parse(init.body) }); return Response.json({ code: 200, data: { success: ['P1'], fail: [] }, message: 'Success' }); },
  });
  await client.openAdb(['P1'], { apply: true });
  assert.deepEqual(seen, [{ url: `${DUOPLUS_BASE_URL}/api/v1/cloudPhone/openAdb`, body: { image_ids: ['P1'] } }]);
  assert.throws(() => client.openAdb([]), /between 1 and 20/);
  assert.throws(() => client.openAdb(Array.from({ length: 21 }, (_, i) => `p${i}`)), /between 1 and 20/);
  assert.throws(() => client.openAdb(['P1', 'P1']), /duplicates/);
});

test('openAdb reports a per-phone failure inside a successful envelope as an error', async () => {
  const client = createDuoPlusClient({
    apiKey: key,
    fetchImpl: async () => Response.json({ code: 200, data: { success: [], fail: ['P1'], fail_reason: { P1: 'not running' } }, message: 'Success' }),
  });
  await assert.rejects(client.openAdb(['P1'], { apply: true }), /failed item/);
});

function fakeDuoPlus({ adb = 0, openError = null, afterOpen = 1, infoError = null } = {}) {
  const calls = [];
  let state = adb;
  return {
    calls,
    async info(id) { calls.push(['info', id]); if (infoError) throw infoError; return { id, adb_status: state }; },
    async openAdb(ids, control) { calls.push(['openAdb', ids, control]); if (openError) throw openError; state = afterOpen; return { success: ids, fail: [] }; },
  };
}

test('a phone with ADB already on is left alone', async () => {
  const duoplus = fakeDuoPlus({ adb: 1 });
  assert.equal(await openPhoneAdb(duoplus, 'P1'), 'on');
  assert.deepEqual(duoplus.calls, [['info', 'P1']]);
});

test('a phone with ADB off gets exactly one applied openAdb for that phone, then a re-read', async () => {
  const duoplus = fakeDuoPlus({ adb: 0 });
  assert.equal(await openPhoneAdb(duoplus, 'P1'), 'opened');
  assert.deepEqual(duoplus.calls, [['info', 'P1'], ['openAdb', ['P1'], { apply: true }], ['info', 'P1']]);
});

test('ADB that stays off, a refused call, an unreadable phone or no client is "unavailable", never a throw', async () => {
  assert.equal(await openPhoneAdb(fakeDuoPlus({ adb: 0, afterOpen: 0 }), 'P1'), 'unavailable');
  assert.equal(await openPhoneAdb(fakeDuoPlus({ adb: 0, openError: new Error('DuoPlus request failed (500)') }), 'P1'), 'unavailable');
  assert.equal(await openPhoneAdb(fakeDuoPlus({ infoError: new Error('timeout') }), 'P1'), 'unavailable');
  assert.equal(await openPhoneAdb(undefined, 'P1'), 'unavailable');
  assert.equal(await openPhoneAdb({ info: async () => ({ adb_status: 0 }) }, 'P1'), 'unavailable');
});
