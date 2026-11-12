import test from 'node:test';
import assert from 'node:assert/strict';
import { planStock } from '../stock.mjs';
import { planUsageAlerts, planUsagePush, usageRowsForPhone } from '../usage.mjs';
import { planPower } from '../power.mjs';
import { planWipe } from '../wipe.mjs';

test('stock tops up to three and renews only in-use phones inside the seven-day window', () => {
  const actions = planStock({
    phones: [
      { id: 'stock', state: 'stock' },
      { id: 'due', state: 'in_use', duoplus_id: 'D1', renew_on: '2026-11-18' },
      { id: 'later', state: 'in_use', duoplus_id: 'D2', renew_on: '2026-11-30' },
      { id: 'retired', state: 'retired', duoplus_id: 'D3', renew_on: '2026-11-13' },
    ],
    now: new Date('2026-11-12T00:00:00Z'),
    settings: { stock_unit_price_usd: 2, renewal_unit_price_usd: 2 },
  });
  assert.equal(actions[0].type, 'purchase');
  assert.equal(actions[0].quantity, 2);
  assert.equal(actions[0].apply, false);
  assert.deepEqual(actions.filter(action => action.type === 'renewal').map(action => action.duoplus_id), ['D1']);
});

test('undocumented DataImpulse traffic stays raw with unit unknown and no GB conversion', () => {
  const rows = usageRowsForPhone({ id: 'phone', company: 'alpha' }, { usage: [{ traffic: 0.02782154083251953, request: 12, d_usage: '2023-09-15' }] });
  assert.equal(rows[0].proxy_unit, 'unknown');
  assert.equal(rows[0].proxy_raw, 0.02782154083251953);
  assert.equal(rows[0].proxy_bytes, null);
  const payload = planUsagePush(rows)[0];
  assert.equal(payload.proxy_gb, null);
  assert.equal(payload.proxy_unit, 'unknown');
  assert.equal(planUsageAlerts(rows, { expected_proxy_gb_per_day: 0.001 }).length, 0);
});

test('explicit byte readings alert at twice expected and push per-company GB', () => {
  const rows = usageRowsForPhone({ id: 'phone', company: 'alpha' }, { usage: [{ traffic: 12 * 1073741824, d_usage: '2026-11-12' }] }, { trafficUnit: 'bytes' });
  const alerts = planUsageAlerts(rows, { expected_proxy_gb_per_day: 5 });
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].detail.proxy_gb, 12);
  assert.equal(planUsagePush(rows)[0].proxy_gb, 12);
});

test('sleep mode is off by default and always-on phones only report phone_seen_at', () => {
  const actions = planPower({ phones: [{ id: 'p', duoplus_id: 'D', power_mode: 'always_on', power_status: 'on' }], now: new Date('2026-11-12T00:00:00Z') });
  assert.deepEqual(actions.map(action => action.type), ['record_phone_seen']);
  const sleep = planPower({
    phones: [{ id: 'p', duoplus_id: 'D', power_mode: 'sleep', power_status: 'on', last_power_on_at: '2026-11-11T00:00:00Z', order_state: 'live' }],
    now: new Date('2026-11-12T00:00:00Z'),
  });
  assert.equal(sleep.some(action => action.type === 'power_off'), false);
});

test('sleep never powers off during setup, re-link or 24 hours after restriction', () => {
  const base = { id: 'p', duoplus_id: 'D', power_mode: 'sleep', power_status: 'on', last_power_on_at: '2026-11-11T00:00:00Z' };
  for (const phone of [{ ...base, order_state: 'linking' }, { ...base, order_state: 'live', relink: true }, { ...base, order_state: 'live', restricted_at: '2026-11-11T23:00:00Z' }]) {
    const actions = planPower({ phones: [phone], now: new Date('2026-11-12T00:00:00Z'), settings: { sleep_mode_enabled: true, sleep_on_minutes: 30 } });
    assert.equal(actions.some(action => action.type === 'power_off'), false);
  }
});

test('a missed sleep cycle is scheduled for the next hour and records seen phones', () => {
  const actions = planPower({
    phones: [{ id: 'p', duoplus_id: 'D', power_mode: 'sleep', power_status: 'off', next_power_on_at: '2026-11-12T00:00:00Z', order_state: 'live' }],
    now: new Date('2026-11-12T02:15:00Z'), settings: { sleep_mode_enabled: true },
  });
  assert.equal(actions[0].type, 'power_on');
  assert.equal(actions[0].at, '2026-11-12T03:00:00.000Z');
  assert.equal(actions[0].reason, 'missed_cycle_retry');
});

test('wipe plans the required ADB and proxy steps and retires banned phones', () => {
  const reusable = planWipe({ id: 'p', duoplus_id: 'D', state: 'in_use', proxy_subuser_id: 7 });
  assert.deepEqual(reusable.statePath, ['in_use', 'wiping', 'stock']);
  assert.equal(reusable.steps.some(step => step.command === 'pm clear com.whatsapp.w4b'), true);
  assert.equal(reusable.steps.find(step => step.type === 'adb_logout').blindTap, false);
  const banned = planWipe({ id: 'b', state: 'in_use', banned_at: '2026-11-12T00:00:00Z' });
  assert.deepEqual(banned.statePath, ['in_use', 'wiping', 'retired']);
});
