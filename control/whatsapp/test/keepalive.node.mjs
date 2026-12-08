// The keep-alive for a linked Wassel line whose phone is kept off (keepalive.mjs). No provider is contacted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { keepAliveSettings, planKeepAlive, runKeepAlive, KEEPALIVE_DEFAULTS } from '../keepalive.mjs';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const NOW = Date.parse('2026-12-20T09:00:00Z');
const on = (overrides = {}) => keepAliveSettings({ enabled: true, phones: ['sCNkG'], ...overrides });

test('off by default, with checked settings', () => {
  assert.equal(KEEPALIVE_DEFAULTS.enabled, false);
  assert.deepEqual(keepAliveSettings({}), { enabled: false, everyDays: 7, windowMinutes: 15, phones: [] });
  for (const bad of [{ enabled: 'yes' }, { every_days: 14 }, { every_days: 0 }, { window_minutes: 2 }, { window_minutes: 500 }, { phones: ['a b'] }, { phones: 'sCNkG' }, null, []]) {
    assert.throws(() => keepAliveSettings(bad), undefined, JSON.stringify(bad));
  }
});

test('a due phone that is off, ADB off, is powered on; one not due, on, starting or with ADB on is not', () => {
  const settings = on({ phones: ['A', 'B', 'C', 'D', 'E', 'F'] });
  const phones = [
    { id: 'A', status: 2, adb_status: 0 },
    { id: 'B', status: 2, adb_status: 0 },
    { id: 'C', status: 1, adb_status: 0 },
    { id: 'D', status: 11, adb_status: 0 },
    { id: 'E', status: 2, adb_status: 1 },
  ];
  const memory = { B: { last_window_at: new Date(NOW - 2 * DAY).toISOString() }, A: { last_window_at: new Date(NOW - 8 * DAY).toISOString() } };
  assert.deepEqual(planKeepAlive({ settings, phones, memory, now: NOW }), [
    { type: 'power_on', id: 'A', tries: 1, triesDay: '2026-12-20' },
    { type: 'skip', id: 'B', reason: 'not_due' },
    { type: 'mark_online', id: 'C' },
    { type: 'skip', id: 'D', reason: 'status_11' },
    { type: 'skip', id: 'E', reason: 'adb_on' },
    { type: 'skip', id: 'F', reason: 'not_listed' },
  ]);
  assert.deepEqual(planKeepAlive({ settings: keepAliveSettings({ phones: ['A'] }), phones, now: NOW }), [{ type: 'skip', id: 'A', reason: 'off' }]);
});

test('an open window logs the exit once, then powers off when it is over, even if the switch was turned off meanwhile', () => {
  const started = new Date(NOW - 5 * MIN).toISOString();
  const phones = [{ id: 'sCNkG', status: 1 }];
  assert.deepEqual(planKeepAlive({ settings: on(), phones, memory: { sCNkG: { started_at: started } }, now: NOW }), [{ type: 'log_exit', id: 'sCNkG' }]);
  assert.deepEqual(planKeepAlive({ settings: on(), phones, memory: { sCNkG: { started_at: started, exit_logged: true } }, now: NOW }), [{ type: 'wait', id: 'sCNkG' }]);
  const over = new Date(NOW - 16 * MIN).toISOString();
  assert.deepEqual(planKeepAlive({ settings: keepAliveSettings({ phones: ['sCNkG'] }), phones, memory: { sCNkG: { started_at: over, exit_logged: true } }, now: NOW }),
    [{ type: 'power_off', id: 'sCNkG', reason: 'window_over' }]);
  // A phone that never came up is switched off after the window plus 30 minutes; one already off just closes.
  const long = new Date(NOW - 50 * MIN).toISOString();
  assert.deepEqual(planKeepAlive({ settings: on(), phones: [{ id: 'sCNkG', status: 10 }], memory: { sCNkG: { started_at: long } }, now: NOW }),
    [{ type: 'power_off', id: 'sCNkG', reason: 'window_stuck' }]);
  assert.deepEqual(planKeepAlive({ settings: on(), phones: [{ id: 'sCNkG', status: 2 }], memory: { sCNkG: { started_at: long, exit_logged: true } }, now: NOW }), [{ type: 'close', id: 'sCNkG' }]);
  // Off and never seen on: a power-on that did not take is tried again, not counted as a window.
  assert.deepEqual(planKeepAlive({ settings: on(), phones: [{ id: 'sCNkG', status: 2 }], memory: { sCNkG: { started_at: long } }, now: NOW }), [{ type: 'reset', id: 'sCNkG', reason: 'never_came_up' }]);
  assert.deepEqual(planKeepAlive({ settings: on(), phones: [{ id: 'sCNkG', status: 2 }], memory: { sCNkG: { started_at: new Date(NOW - 4 * MIN).toISOString() } }, now: NOW }), [{ type: 'wait', id: 'sCNkG' }]);
});

function fakes({ status = 2, adb = 0, memory = [] } = {}) {
  const calls = [];
  const db = {
    calls,
    async query(sql, params) {
      calls.push({ sql: sql.replace(/\s+/g, ' ').trim(), params });
      if (/^SELECT duoplus_id/.test(sql.trim())) return { rows: memory };
      return { rows: [] };
    },
  };
  const duoplus = {
    calls: [],
    async list(body) { this.calls.push(['list', body]); return { list: [{ id: 'sCNkG', status, adb_status: adb }] }; },
    async powerOn(ids, control) { this.calls.push(['powerOn', ids, control]); return { success: ids }; },
    async powerOff(ids, control) { this.calls.push(['powerOff', ids, control]); return { success: ids }; },
  };
  return { db, duoplus };
}

test('a run powers on through the price guard and remembers the window; nothing at all while it is off', async () => {
  const { db, duoplus } = fakes();
  const power = { priceCeilingUsd: 1.2, estimatedPriceUsd: 1.2 };
  const { actions } = await runKeepAlive({ db, duoplus, settings: { enabled: true, phones: ['sCNkG'] }, power, now: NOW });
  assert.deepEqual(actions.map(({ type, ok }) => [type, ok]), [['power_on', true]]);
  assert.deepEqual(duoplus.calls[1], ['powerOn', ['sCNkG'], { apply: true, priceCeilingUsd: 1.2, estimatedPriceUsd: 1.2 }]);
  assert.match(db.calls[1].sql, /INSERT INTO public\.wa_keepalive_state/);
  assert.equal(db.calls[1].params[1], new Date(NOW).toISOString());

  const off = fakes();
  const none = await runKeepAlive({ db: off.db, duoplus: off.duoplus, settings: {}, power, now: NOW });
  assert.deepEqual(none.actions, []);
  assert.equal(off.duoplus.calls.length, 0);
});

test('the exit is logged with IP, city and region only, and power-off costs nothing', async () => {
  const started = new Date(NOW - 3 * MIN).toISOString();
  const { db, duoplus } = fakes({ status: 1, memory: [{ duoplus_id: 'sCNkG', started_at: started, exit_logged: false }] });
  const exitOf = async () => ({ ip: '188.48.0.10', city: 'Riyadh', region: 'Ar Riyad', country: 'sa', user: 'login', password: 'pw' });
  const { actions } = await runKeepAlive({ db, duoplus, settings: { enabled: true, phones: ['sCNkG'] }, exitOf, now: NOW });
  assert.deepEqual(actions[0].exit, { ip: '188.48.0.10', city: 'Riyadh', region: 'Ar Riyad', country: 'sa' });
  assert.doesNotMatch(JSON.stringify(db.calls), /login|pw"/);

  const late = fakes({ status: 1, memory: [{ duoplus_id: 'sCNkG', started_at: new Date(NOW - 20 * MIN).toISOString(), exit_logged: true }] });
  const done = await runKeepAlive({ db: late.db, duoplus: late.duoplus, settings: { enabled: true, phones: ['sCNkG'] }, power: { priceCeilingUsd: 1.2 }, now: NOW });
  assert.deepEqual(done.actions.map(({ type, reason }) => [type, reason]), [['power_off', 'window_over']]);
  assert.deepEqual(late.duoplus.calls[1], ['powerOff', ['sCNkG'], { apply: true, priceCeilingUsd: 1.2, estimatedPriceUsd: 0 }]);
});

test('a refused power call is recorded and tried again on the next tick', async () => {
  const { db, duoplus } = fakes();
  duoplus.powerOn = async () => { throw new Error('A positive /api/v1/cloudPhone/powerOn price ceiling must be configured'); };
  const { actions } = await runKeepAlive({ db, duoplus, settings: { enabled: true, phones: ['sCNkG'] }, now: NOW });
  assert.equal(actions[0].ok, false);
  assert.match(actions[0].error, /price ceiling/);
  assert.match(db.calls.at(-1).params[4], /price ceiling/);
});
