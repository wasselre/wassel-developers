// Power-on retries and waiting for a phone that was just switched on (seen live 6 Dec 2026: DuoPlus refused the first
// power-on right after a proxy change, the same call worked a minute later, and the phone took about 90 s to start).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { powerPhoneOn, phoneAnswers } from '../lineService/index.mjs';
import { createDuoPlusClient, DUOPLUS_BASE_URL } from '../lib/duoplus.mjs';
import { createDuoPlusDevice } from '../lineService/device.mjs';
import { withTimeBudget } from '../../supabase/functions/line-orders/handler.mjs';

const phone = { duoplus_id: 'SYN-PWR' };
const fast = { sleep: async () => {}, retryDelayMs: 0 };

function fakeDuoPlus({ refusals = 0, error = () => new Error('DuoPlus reported 1 failed item(s) for /api/v1/cloudPhone/powerOn'), status = null } = {}) {
  const calls = [];
  let left = refusals;
  return {
    calls,
    async powerOn(ids, control) {
      calls.push({ call: 'powerOn', ids, control });
      if (left > 0) { left -= 1; throw error(); }
      return { success: ids, fail: [], fail_reason: {} };
    },
    ...(status === null ? {} : { async status(ids) { calls.push({ call: 'status', ids }); return { list: [{ id: ids[0], status }] }; } }),
  };
}

test('a provider refusal is tried again, and the price ceiling still goes with every try', async () => {
  const duoplus = fakeDuoPlus({ refusals: 1 });
  const power = { ...fast, priceCeilingUsd: 1.2, estimatedPriceUsd: 1.2 };
  assert.deepEqual(await powerPhoneOn({ duoplus, phone, power }), { ok: true, starting: true });
  assert.equal(duoplus.calls.length, 2);
  for (const call of duoplus.calls) assert.deepEqual(call.control, { apply: true, priceCeilingUsd: 1.2, estimatedPriceUsd: 1.2 });
});

test('three provider refusals go to a person as power_on_failed, with the waits between them', async () => {
  const waits = [];
  const duoplus = fakeDuoPlus({ refusals: 5 });
  const result = await powerPhoneOn({ duoplus, phone, power: { sleep: async (ms) => { waits.push(ms); } } });
  assert.deepEqual(result, { ok: false, reason: 'power_on_failed' });
  assert.equal(duoplus.calls.length, 3);
  assert.deepEqual(waits, [10_000, 10_000], 'two 10 s waits, none after the last try');
});

test('our own price guard is final: no retry, power_on_not_allowed', async () => {
  for (const message of [
    'A positive /api/v1/cloudPhone/powerOn price ceiling must be configured',
    'The requested price ceiling is missing or exceeds the control-plane setting',
    'The estimated price exceeds the approved ceiling',
    'Paid and power calls require an audit database client',
  ]) {
    const duoplus = fakeDuoPlus({ refusals: 5, error: () => new Error(message) });
    assert.deepEqual(await powerPhoneOn({ duoplus, phone, power: fast }), { ok: false, reason: 'power_on_not_allowed' }, message);
    assert.equal(duoplus.calls.length, 1, message);
  }
  assert.deepEqual(await powerPhoneOn({ duoplus: {}, phone, power: fast }), { ok: false, reason: 'power_on_not_allowed' });
});

test('a phone already on (1) or starting (10) is not powered on again; off (2) is', async () => {
  for (const [status, powered, starting] of [[1, false, false], [10, false, true], [2, true, true]]) {
    const duoplus = fakeDuoPlus({ status });
    assert.deepEqual(await powerPhoneOn({ duoplus, phone, power: fast }), { ok: true, starting }, `status ${status}`);
    assert.equal(duoplus.calls.some((call) => call.call === 'powerOn'), powered, `status ${status}`);
  }
});

test("the robot waits for DuoPlus status 1 and a real screen, not for the agent's ready()", async () => {
  // Recorded 6 Dec 2026: ready() answered true one second after power-on while the status was still 10 (starting).
  const screens = { launcher: { nodes: [{ text: 'Chrome', resourceId: '', contentDesc: '', className: 'TextView', clickable: true }], app: 'com.android.launcher3' } };
  const statuses = [10, 10, 1];
  const duoplus = { async status(ids) { return { list: [{ id: ids[0], status: statuses.length > 1 ? statuses.shift() : statuses[0] }] }; } };
  let reads = 0;
  const device = { async ready() { return true; }, async readScreen() { reads += 1; return screens.launcher; } };
  const waits = [];
  assert.equal(await phoneAnswers(device, { sleep: async (ms) => { waits.push(ms); } }, { duoplus, imageId: 'SYN-PWR' }), true);
  assert.deepEqual(waits, [5_000, 5_000], 'two polls at status 10, then on');
  assert.equal(reads, 1, 'the screen is read only once the phone is on');

  // On, but the screen has no elements yet: wait; never there: not ready after the limit.
  const empty = { async readScreen() { return { nodes: [], app: null }; } };
  const on = { async status(ids) { return { list: [{ id: ids[0], status: 1 }] }; } };
  assert.equal(await phoneAnswers(empty, { sleep: async () => {}, readyPollMs: 0, readyTries: 4 }, { duoplus: on, imageId: 'SYN-PWR' }), false);
  const starting = { async status(ids) { return { list: [{ id: ids[0], status: 10 }] }; } };
  assert.equal(await phoneAnswers(device, { sleep: async () => {}, readyPollMs: 0, readyTries: 4 }, { duoplus: starting, imageId: 'SYN-PWR' }), false);

  // "Not ready" from the agent waits; the time budget ends the wait; any other agent answer goes on to the step.
  let polls = 0;
  const flaky = { async readScreen() { polls += 1; if (polls < 3) throw Object.assign(new Error('The DuoPlus agent is not ready'), { reason: 'not_ready' }); return screens.launcher; } };
  assert.equal(await phoneAnswers(flaky, { sleep: async () => {}, readyPollMs: 0, readyTries: 5 }, { duoplus: on, imageId: 'SYN-PWR' }), true);
  const broken = { async readScreen() { throw Object.assign(new Error('The phone screen could not be read'), { reason: 'screen_unreadable' }); } };
  assert.equal(await phoneAnswers(broken, { sleep: async () => { throw new Error('must not wait'); } }, { duoplus: on, imageId: 'SYN-PWR' }), true);
  const late = { async readScreen() { throw Object.assign(new Error('The phone run used its time'), { reason: 'time_budget' }); } };
  assert.equal(await phoneAnswers(late, { sleep: async () => {}, readyPollMs: 0, readyTries: 5 }, { duoplus: on, imageId: 'SYN-PWR' }), false);

  // No readable status (an older client): the screen alone decides; a device that cannot read is taken as up.
  assert.equal(await phoneAnswers(device, { sleep: async () => {} }), true);
  assert.equal(await phoneAnswers({}, {}), true);
});

test('the real device and the time-budget wrapper pass ready() through to the agent', async () => {
  const agent = { async uiState() { return {}; }, async act() { return {}; }, async ready() { return true; } };
  const device = createDuoPlusDevice({ agent, phoneId: 'SYN-PWR' });
  assert.equal(await device.ready(), true);
  const budgeted = withTimeBudget(device, { deadline: Date.now() + 60_000, now: () => Date.now() });
  assert.equal(await budgeted.ready(), true);
  const spent = withTimeBudget(device, { deadline: Date.now(), now: () => Date.now() });
  await assert.rejects(spent.ready());
});

test("DuoPlus's own fail_reason reaches the error message, except for proxy calls", async () => {
  const client = createDuoPlusClient({
    apiKey: 'synthetic-duoplus-key', sleep: async () => {}, db: { async query() { return { rows: [] }; } },
    settings: { priceCeilingUsd: 2 },
    fetchImpl: async (url) => (url === `${DUOPLUS_BASE_URL}/api/v1/proxy/check`
      ? Response.json({ code: 200, data: { success: false, fail: ['x'], fail_reason: { x: 'user secret-login refused' } }, message: 'Success' })
      : Response.json({ code: 200, data: { success: [], fail: ['SYN-PWR'], fail_reason: { 'SYN-PWR': 'The cloud phone is being updated' } }, message: 'Success' })),
  });
  await assert.rejects(client.powerOn(['SYN-PWR'], { apply: true, estimatedPriceUsd: 1, priceCeilingUsd: 1 }),
    (error) => /failed item\(s\) for \/api\/v1\/cloudPhone\/powerOn: SYN-PWR: The cloud phone is being updated$/.test(error.message)
      && error.failReasons === 'SYN-PWR: The cloud phone is being updated');
  await assert.rejects(client.checkProxy({ proxy_id: 'p' }), (error) => !/secret-login/.test(error.message));
});
