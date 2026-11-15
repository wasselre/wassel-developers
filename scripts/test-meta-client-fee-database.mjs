// B23, Meta option (b): Wassel's fee on a client-owned account's real spend, against the REAL wallet and ad
// spend migrations plus 20261112301700_meta_client_billing.sql, in PGlite. Synthetic rows only: no environment
// files, remote databases, providers or network calls. Run: node scripts/test-meta-client-fee-database.mjs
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

const db = await bootAssistantDatabase();
await db.exec(fixtureSql);
const load = async (name) => {
  try { await db.exec(readFileSync('supabase/migrations/' + name, 'utf8')); }
  catch (e) { console.error('MIGRATION FAILED:', name, e.message); throw e; }
};
for (const name of [...listed('aiMigrationNames').map(find), ...listed('walletMigrationNames')]) await load(name);
await load(find('_ad_spend_ledger.sql'));
await load(find('_ad_spend_billing.sql'));
// The Insights tables this migration reads, reduced to the columns it uses (20261019230000, 20261112301500).
await db.exec(`
  CREATE TABLE IF NOT EXISTS public.app_meta_objects (meta_id text PRIMARY KEY, level text NOT NULL, name text, ad_account_id text);
  CREATE TABLE IF NOT EXISTS public.app_meta_insights_daily (level text, meta_id text, day date, impressions bigint NOT NULL DEFAULT 0,
    clicks bigint NOT NULL DEFAULT 0, PRIMARY KEY (level, meta_id, day));
  CREATE TABLE IF NOT EXISTS app_private.meta_insights_state (singleton boolean PRIMARY KEY DEFAULT true, currency text);
  INSERT INTO app_private.meta_insights_state(currency) VALUES ('SAR') ON CONFLICT DO NOTHING;
  INSERT INTO public.app_meta_objects VALUES ('120200000000001','campaign','Client spring','act_1234567890'),
    ('120200000000002','campaign','Other account','act_999'), ('120200000000003','campaign','Wassel paid','act_1234567890');
  INSERT INTO public.app_meta_insights_daily VALUES ('campaign','120200000000001','2026-11-10',1000,40);
  CREATE TABLE IF NOT EXISTS public.mos_campaigns (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL);
  CREATE TABLE IF NOT EXISTS public.app_meta_campaign_drafts (campaign_id uuid PRIMARY KEY, status text NOT NULL, provider_id text,
    updated_at timestamptz NOT NULL DEFAULT now());
  INSERT INTO public.mos_campaigns(id, name) VALUES ('00000000-0000-4000-8000-000000000101', 'Spring launch (Wassel)'),
    ('00000000-0000-4000-8000-000000000103', 'Held');
  INSERT INTO public.app_meta_campaign_drafts(campaign_id, status, provider_id) VALUES
    ('00000000-0000-4000-8000-000000000101', 'created', '120200000000001'),
    ('00000000-0000-4000-8000-000000000103', 'created', '120200000000003');
  INSERT INTO public.app_meta_objects VALUES ('120200000000004','campaign','Client runs it in Ads Manager','act_1234567890');
`);
await load('20261112301700_meta_client_billing.sql');

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const one = async (sql, args = []) => (await q(sql, args))[0];
const fee = async (campaign, day, spend, account = 'act_1234567890') =>
  (await one('select public.app_ad_client_fee_record($1,$2,$3,$4::date,$5) as v', ['meta', account, campaign, day, spend])).v;
const near = (a, b, eps = 0.0001) => assert.ok(Math.abs(Number(a) - Number(b)) <= eps, `${a} is not ${b}`);
const wallet = () => one('select * from app_wallet where id');
const feeLedger = () => q(`select amount_sar, ref from app_wallet_ledger where ref like 'ads_fee:%' order by ref`);
let passed = 0;
const check = async (name, fn) => {
  try { await fn(); passed += 1; console.log('ok', name); }
  catch (e) { console.error('FAIL', name, '\n ', e.stack ?? e.message); process.exitCode = 1; }
};
const setBalance = async (target) => {
  const before = Number((await wallet()).balance_sar);
  if (Number(target) === before) return;
  await q(`insert into app_wallet_ledger(kind, amount_sar, pocket, ref, meta, balance_after)
    values ('adjust',$1,'main',$2,'{"test_setup":true}',$3)`, [Number(target) - before, `fee-test-setup-${Date.now()}-${Math.random()}`, target]);
  await q('update app_wallet set balance_sar = $1, held_sar = 0, floor_sar = 0, state = \'active\' where id', [target]);
};

await check('only the service role may record or retry a fee', async () => {
  for (const name of ['app_ad_client_fee_record', 'app_ad_client_fee_retry']) {
    const grants = await q(`select grantee from information_schema.routine_privileges where routine_name = $1`, [name]);
    assert.deepEqual(grants.map((g) => g.grantee).filter((g) => ['anon', 'authenticated', 'PUBLIC'].includes(g)), [], name);
  }
  assert.equal(await one(`select count(*)::int as n from app_permission_catalog where key = 'ads.meta_billing'`).then((r) => r.n), 0);
});

await check('default scope: a campaign the client runs itself in Ads Manager is never charged', async () => {
  const r = await fee('120200000000004', '2026-11-10', 100);
  assert.equal(r.ok, false); assert.equal(r.reason, 'not_wassel_campaign');
  assert.equal(await one(`select count(*)::int as n from app_ad_client_fee_daily where external_campaign_id='120200000000004'`).then((x) => x.n), 0);
});

await check('shadow mode: the fee is recorded and marked, no money moves', async () => {
  // Every mode but 'wallet' is a shadow for the wallet's charge function.
  assert.notEqual((await wallet()).billing_mode, 'wallet');
  const r = await fee('120200000000001', '2026-11-09', 100);
  assert.equal(r.ok, true, JSON.stringify(r)); near(r.fee_sar, 30); assert.equal(r.mode, 'shadow');
  assert.equal((await feeLedger()).length, 0);
  // Switching to wallet mode later never bills a day that passed in shadow.
  await q(`update app_wallet set billing_mode='wallet' where id`);
  await setBalance(1000);
  const again = await fee('120200000000001', '2026-11-09', 100);
  near(again.charged_sar, 0); assert.equal((await feeLedger()).length, 0);
});

await check('wallet mode: only Wassel\'s 30% on real spend, idempotent, upward revisions charge the difference', async () => {
  await setBalance(1000);
  const r = await fee('120200000000001', '2026-11-10', 40);
  assert.equal(r.ok, true, JSON.stringify(r)); near(r.fee_sar, 12); near(r.charged_sar, 12);
  near((await wallet()).balance_sar, 988);
  near((await wallet()).held_sar, 0);
  const repeat = await fee('120200000000001', '2026-11-10', 40);
  near(repeat.charged_sar, 0); near((await wallet()).balance_sar, 988);
  const up = await fee('120200000000001', '2026-11-10', 50);
  near(up.fee_sar, 15); near(up.charged_sar, 3); near((await wallet()).balance_sar, 985);
  // Meta revises the day down: the difference goes back to the wallet as a refund.
  const down = await fee('120200000000001', '2026-11-10', 30);
  assert.equal(down.ok, true, JSON.stringify(down)); near(down.refunded_sar, 6); near((await wallet()).balance_sar, 991);
  const row = await one(`select platform_spend, fee, charged_sar, revised_down_sar from app_ad_client_fee_daily where external_campaign_id='120200000000001' and day='2026-11-10'`);
  near(row.platform_spend, 30); near(row.fee, 9); near(row.charged_sar, 9); near(row.revised_down_sar, 0);
  const repeatDown = await fee('120200000000001', '2026-11-10', 30);
  assert.equal(repeatDown.ok, true); near((await wallet()).balance_sar, 991);
});

await check('refuses a campaign on another account, a Wassel-paid campaign and a non-riyal account', async () => {
  assert.equal((await fee('120200000000002', '2026-11-10', 40)).reason, 'campaign_not_on_account');
  assert.equal((await fee('120200000000001', '2026-11-10', 40, 'act_999')).reason, 'campaign_not_on_account');
  await q(`insert into app_ad_holds(platform, campaign_ref, external_campaign_id, lifetime_budget, status) values ('meta','W-1','120200000000003',100,'open')`);
  assert.equal((await fee('120200000000003', '2026-11-10', 40)).reason, 'wassel_paid_campaign');
  await q(`update app_private.meta_insights_state set currency='USD'`);
  assert.equal((await fee('120200000000001', '2026-11-11', 40)).reason, 'currency_not_sar');
  await q(`update app_private.meta_insights_state set currency='SAR'`);
});

await check('a short wallet leaves the fee not yet charged, and the retry pass charges it after a top-up', async () => {
  await setBalance(1);
  const short = await fee('120200000000001', '2026-11-12', 100);
  assert.equal(short.ok, false); assert.equal(short.reason, 'wallet_insufficient', JSON.stringify(short)); near(short.not_charged_sar, 30);
  const stillShort = (await one('select public.app_ad_client_fee_retry(50) as v')).v;
  assert.equal(stillShort.tried, 1); assert.equal(stillShort.ok, 0); assert.equal(stillShort.reasons.wallet_insufficient, 1);
  await setBalance(100);
  const retried = (await one('select public.app_ad_client_fee_retry(50) as v')).v;
  assert.equal(retried.ok, 1, JSON.stringify(retried)); near((await wallet()).balance_sar, 70);
  assert.equal((await one('select public.app_ad_client_fee_retry(50) as v')).v.tried, 0);
});

await check('the client-owned statement keeps card spend, charged, not yet charged, owed back and estimates apart', async () => {
  await q(`create or replace function app_private.has(p_kind text, p_key text) returns boolean language sql as $$ select true $$`);
  await setBalance(0);
  await fee('120200000000001', '2026-11-13', 10);
  const rows = await q(`select * from public.app_ad_client_fee_statement('2026-11-01','2026-11-30')`);
  assert.equal(rows.length, 1);
  const [row] = rows;
  assert.equal(row.campaign_ref, 'Spring launch (Wassel)');
  near(row.card_spend, 100 + 30 + 100 + 10);
  near(row.fee_charged, 30 + 9 + 30); near(row.fee_not_charged, 3); near(row.fee_owed_back, 0);
  assert.equal(row.estimate, true); // the 9 November day was marked in shadow mode
  assert.equal(Number(row.impressions), 1000); assert.equal(Number(row.clicks), 40);
  // The Wassel-paid statement is unchanged: client-owned rows never enter its totals.
  const paid = await q(`select * from public.app_ad_spend_statement('2026-11-01','2026-11-30') where external_campaign_id='120200000000001'`);
  assert.equal(paid.length, 0);
});

console.log(`${passed} Meta client fee checks passed`);
