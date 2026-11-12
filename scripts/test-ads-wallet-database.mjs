// Local PGlite checks of the advertising holds against the REAL wallet migrations (contract v1),
// in shadow mode and in a charging mode. Synthetic rows only: no environment files, remote databases,
// providers or network calls. Run: node scripts/test-ads-wallet-database.mjs
//
// The wallet's own fixtures (the tables its migrations expect from earlier parts of the chain) are read
// from scripts/test-wallet-database.mjs so there is one copy of them.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { bootAssistantDatabase } from './lib/assistant-database.mjs';

const walletTest = readFileSync('scripts/test-wallet-database.mjs', 'utf8');
const fixtureSql = walletTest.match(/const fixtureSql = `([\s\S]*?)\n`;/)?.[1];
if (!fixtureSql) throw new Error('Could not read the wallet test fixtures from scripts/test-wallet-database.mjs');
const listed = (name) => [...(walletTest.match(new RegExp(`const ${name} = \\[([\\s\\S]*?)\\]`))?.[1] ?? '').matchAll(/'([^']+\.sql)'/g)].map((m) => m[1]);
const migrations = readdirSync('supabase/migrations');
const find = (suffix) => {
  const name = migrations.find((n) => n.endsWith(suffix));
  if (!name) throw new Error(`No migration ${suffix}`);
  return name;
};
const aiNames = listed('aiMigrationNames').map(find);
const walletNames = listed('walletMigrationNames');
assert.ok(aiNames.length > 0 && walletNames.length > 0, 'wallet test migration lists not found');

const db = await bootAssistantDatabase();
await db.exec(fixtureSql);
const load = async (name) => {
  const sql = readFileSync('supabase/migrations/' + name, 'utf8');
  try { await db.exec(sql); }
  catch (e) { console.error('MIGRATION FAILED:', name, e.message); throw e; }
};
for (const name of [...aiNames, ...walletNames]) await load(name);
await load(find('_ad_spend_ledger.sql'));
await load(find('_ad_spend_billing.sql'));

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const one = async (sql, args = []) => (await q(sql, args))[0];
const value = (a) => (a !== null && typeof a === 'object' ? JSON.stringify(a) : a);
const server = async (fn, ...args) => (await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(',')}) as v`, args.map(value))).rows[0]?.v;
const near = (a, b, eps = 0.0001) => assert.ok(Math.abs(Number(a) - Number(b)) <= eps, `${a} is not ${b}`);
const wallet = () => one('select * from app_wallet where id');
let passed = 0;
const check = async (name, fn) => {
  try { await fn(); passed += 1; console.log('ok', name); }
  catch (e) { console.error('FAIL', name, '\n ', e.stack ?? e.message); process.exitCode = 1; }
};
let seq = 0;
const setBalance = async (target) => {
  const before = Number((await wallet()).balance_sar);
  if (Number(target) === before) return;
  seq += 1;
  await q(`insert into app_wallet_ledger(kind, amount_sar, pocket, ref, meta, balance_after)
    values ('adjust',$1,'main',$2,'{"test_setup":true}',$3)`, [Number(target) - before, `ads-test-setup-${seq}`, target]);
  await q('update app_wallet set balance_sar = $1, held_sar = 0, floor_sar = 0, state = \'active\' where id', [target]);
};
const past = new Date(Date.now() - 5 * 86400_000).toISOString();

await check('shadow mode: a hold opens, settles and closes with no money moving', async () => {
  const mode = (await wallet()).billing_mode;
  const opened = await server('app_ad_hold_open', 'meta', 'shadow-campaign', 100, past);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  if (mode === 'shadow') assert.equal(opened.mode, 'shadow');
  near(opened.amount_held, 130);
  const spent = await server('app_ad_spend_record', opened.hold_id, '2026-11-10', 40, 10, 1);
  assert.equal(spent.ok, true, JSON.stringify(spent)); near(spent.total_settled, 52);
  const closed = await server('app_ad_hold_close', opened.hold_id);
  assert.equal(closed.ok, true, JSON.stringify(closed)); near(closed.total_settled, 52);
  if (mode === 'shadow') assert.equal(await one(`select count(*)::int as n from app_wallet_ledger where ref like 'ads:%'`).then((r) => r.n), 0);
});

await check('charging mode: hold, cumulative daily settlement, downward revision and final close move the right money', async () => {
  await q(`update app_wallet set billing_mode='wallet' where id`);
  await setBalance(1000);
  const opened = await server('app_ad_hold_open', 'meta', 'paid-campaign', 100, past);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  near(opened.amount_held, 130);
  near((await wallet()).held_sar, 130);
  const day1 = await server('app_ad_spend_record', opened.hold_id, '2026-11-10', 40, 10, 1);
  assert.equal(day1.ok, true, JSON.stringify(day1)); near(day1.total_settled, 52);
  near((await wallet()).balance_sar, 1000 - 52);
  const again = await server('app_ad_spend_record', opened.hold_id, '2026-11-10', 40, 10, 1);
  near(again.amount_settled, 0); near((await wallet()).balance_sar, 1000 - 52);
  const lower = await server('app_ad_spend_record', opened.hold_id, '2026-11-10', 30, 10, 1);
  assert.equal(lower.ok, true, JSON.stringify(lower)); near(lower.revised_down_sar, 13);
  near((await one('select revised_down_sar from app_ad_holds where id=$1', [opened.hold_id])).revised_down_sar, 13);
  near((await wallet()).balance_sar, 1000 - 52);
  // Revised day 1 (30 -> 39) plus day 2 (20 -> 26) is 65, above the 52 already charged: only 13 more.
  const day2 = await server('app_ad_spend_record', opened.hold_id, '2026-11-11', 20, 10, 1);
  assert.equal(day2.ok, true, JSON.stringify(day2)); near(day2.total_settled, 65); near(day2.amount_settled, 13);
  near((await wallet()).balance_sar, 1000 - 65);
  const closed = await server('app_ad_hold_close', opened.hold_id);
  assert.equal(closed.ok, true, JSON.stringify(closed)); near(closed.total_settled, 65);
  near(closed.revised_down_sar, 0);
  near((await wallet()).held_sar, 0);
  near((await wallet()).balance_sar, 1000 - 65);
  assert.equal((await server('app_ad_hold_open', 'meta', 'paid-campaign', 100, past)).reason, 'hold_closed');
});

await check('charging mode: a revision after the last settled day is recorded as owed back at the close', async () => {
  await setBalance(1000);
  const opened = await server('app_ad_hold_open', 'meta', 'owed-campaign', 100, past);
  await server('app_ad_spend_record', opened.hold_id, '2026-11-10', 40, 10, 1);
  await server('app_ad_spend_record', opened.hold_id, '2026-11-10', 30, 10, 1);
  const closed = await server('app_ad_hold_close', opened.hold_id);
  assert.equal(closed.ok, true, JSON.stringify(closed));
  near(closed.total_settled, 52); near(closed.revised_down_sar, 13);
  near((await one('select revised_down_sar from app_ad_holds where id=$1', [opened.hold_id])).revised_down_sar, 13);
});

await check('charging mode: a zero-spend cancellation releases the whole hold', async () => {
  await setBalance(500);
  const opened = await server('app_ad_hold_open', 'meta', 'cancel-campaign', 100, null);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  near((await wallet()).held_sar, 130);
  const cancelled = await server('app_ad_hold_cancel', opened.hold_id);
  assert.equal(cancelled.ok, true, JSON.stringify(cancelled));
  near((await wallet()).held_sar, 0); near((await wallet()).balance_sar, 500);
});

await check('charging mode: an increase holds only the difference, and a short wallet refuses', async () => {
  await setBalance(300);
  const opened = await server('app_ad_hold_open', 'meta', 'raise-campaign', 100, null);
  near(opened.amount_held, 130);
  const raised = await server('app_ad_hold_increase', opened.hold_id, 150, null);
  assert.equal(raised.ok, true, JSON.stringify(raised)); near(raised.amount_held, 195);
  near((await wallet()).held_sar, 195);
  const short = await server('app_ad_hold_increase', opened.hold_id, 1000, null);
  assert.equal(short.ok, false); assert.equal(short.reason, 'wallet_insufficient', JSON.stringify(short));
});

console.log(`${passed} ads wallet checks passed`);
