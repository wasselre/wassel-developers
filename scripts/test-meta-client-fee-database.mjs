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

await check('the permission is in the catalogue for Marketing', async () => {
  const row = await one(`select workspace_kind, scoped from app_permission_catalog where key = 'ads.meta_billing'`);
  assert.deepEqual(row, { workspace_kind: 'marketing', scoped: false });
});

await check('only the service role may record a fee', async () => {
  const grants = await q(`select grantee from information_schema.routine_privileges where routine_name = 'app_ad_client_fee_record'`);
  assert.deepEqual(grants.map((g) => g.grantee).filter((g) => ['anon', 'authenticated', 'PUBLIC'].includes(g)), []);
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
  const down = await fee('120200000000001', '2026-11-10', 30);
  assert.equal(down.ok, true); near(down.charged_sar, 0); near((await wallet()).balance_sar, 985);
  const row = await one(`select platform_spend, fee, charged_sar, revised_down_sar from app_ad_client_fee_daily where external_campaign_id='120200000000001' and day='2026-11-10'`);
  near(row.platform_spend, 30); near(row.fee, 9); near(row.charged_sar, 15); near(row.revised_down_sar, 6);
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

await check('a short wallet refuses and the next import retries the same day', async () => {
  await setBalance(1);
  const short = await fee('120200000000001', '2026-11-12', 100);
  assert.equal(short.ok, false); assert.equal(short.reason, 'wallet_insufficient', JSON.stringify(short));
  await setBalance(100);
  const retried = await fee('120200000000001', '2026-11-12', 100);
  assert.equal(retried.ok, true, JSON.stringify(retried)); near(retried.charged_sar, 30);
});

await check('the statement lists the client-owned spend and Wassel\'s fee in separate columns', async () => {
  await q(`create or replace function app_private.has(p_kind text, p_key text) returns boolean language sql as $$ select true $$`);
  const rows = await q(`select * from public.app_ad_spend_statement('2026-11-01','2026-11-30') where external_campaign_id='120200000000001'`);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].campaign_ref, 'Client spring');
  near(rows[0].platform_spend, 100 + 30 + 100); near(rows[0].fee, 30 + 9 + 30); near(rows[0].total, 230 + 69);
  assert.equal(Number(rows[0].impressions), 1000); assert.equal(Number(rows[0].clicks), 40);
});

console.log(`${passed} Meta client fee checks passed`);
