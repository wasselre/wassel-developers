import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { bootWalletDatabase } from '../../../scripts/lib/wallet-database.mjs';

// Google "Wassel pays" safety, against the real migrations (docs/marketing/wassel-pays.md, hard release
// precondition 3 and the fee precondition):
// - 20261118062732 deletes a revoked Google sign-in and its customers on day 30 even while a Google hold is
//   open, keeping only the accounting link (billing link, hold, spend, campaign ids);
// - new Google holds take 0%;
// Synthetic rows and fake tokens only. Same harness as activationFoundation.database.test.ts.
const prior = readFileSync('api/_lib/platformData/connectionPurge.database.test.ts', 'utf8');
const foundation = prior.match(/const FOUNDATION = `([\s\S]*?)\n`;/)![1]!;
const migrationNames = [...prior.match(/for \(const file of \[([\s\S]*?)\]\)/)![1]!.matchAll(/'([^']+\.sql)'/g)].map(match => match[1]!);
const migration = (name: string) => readFileSync(`supabase/migrations/${name}`, 'utf8');
let db: PGlite;
const q = async (sql: string, args: unknown[] = []) => (await db.query<Record<string, unknown>>(sql, args)).rows;
const scalar = async (sql: string, args: unknown[] = []) => Object.values((await q(sql, args))[0] ?? {})[0];

beforeAll(async () => {
  db = new PGlite();
  await db.exec(foundation);
  for (const name of migrationNames) await db.exec(migration(name));
  await db.exec('ALTER TABLE app_permission_catalog ADD COLUMN module text;');
  for (const [file, table] of [['20261116300100_google_wassel_pays.sql', 'app_google_ads_billing_links'], ['20261117300000_linkedin_wassel_pays.sql', 'app_linkedin_ads_billing_admin']]) {
    const source = migration(file!);
    const start = source.indexOf(`CREATE TABLE IF NOT EXISTS public.${table} (`);
    await db.exec(source.slice(start, source.indexOf('\n);', start) + 4));
  }
  await db.exec(migration('20261118062732_marketing_activation_foundation.sql'));
}, 120_000);
afterAll(async () => { await db?.close(); });

const signIn = async (login: string, customer: string) => {
  const loginId = String(await scalar(`select app_social_connection_upsert('google_ads','login',$1,$1,'{}',$2,NULL,NULL,'client_owned',NULL)`,
    [login, `fixture-token-${login}`]));
  await scalar('select app_google_ads_login_customers_replace($1,$2::jsonb)',
    [loginId, JSON.stringify([{ customerId: customer, displayName: `Fixture customer ${customer}`, currency: 'SAR' }])]);
  const customerId = String(await scalar(`select id from app_social_connections where platform='google_ads' and account_kind='customer' and external_id=$1`, [customer]));
  return { loginId, customerId };
};
const revokeDaysAgo = (ids: string[], days: number) => q(
  `update app_social_connections set health='revoked', revoked_at=now()-$2::interval, updated_at=now()-$2::interval where id=ANY($1::uuid[])`,
  [ids, `${days} days`]);
const exists = async (id: string) => await scalar('select exists(select 1 from app_social_connections where id=$1)', [id]) === true;

describe('day-30 purge of a Wassel-paid Google account (precondition 3)', () => {
  it('deletes the sign-in, its customers, details and token on day 30 despite an open hold, and keeps the accounting link', async () => {
    const paid = await signIn('fixture-google-login', '1234567890');
    const token = String(await scalar('select token_secret_name from app_social_connections where id=$1', [paid.loginId]));
    await q('insert into app_google_ads_campaign_account(id, connection_id) values (true, $1)', [paid.customerId]);
    await q(`insert into app_google_ads_billing_links(customer_id, manager_id, link_status, billing_status, payments_account)
      values ('1234567890','9999999999','active','approved','1111-2222-3333-4444')`);
    await q(`insert into app_ad_platform_objects(platform, kind, external_id, parent, campaign_ref, status, request_key)
      values ('google_ads','campaign','555000111','1234567890','fixture-google-campaign','ENABLED','google:fixture-google-campaign:campaign')`);
    const hold = String(await scalar(`insert into app_ad_holds(platform, campaign_ref, external_campaign_id, lifetime_budget, margin_factor, status, amount_held, amount_settled)
      values ('google_ads','fixture-google-campaign','555000111',100,1,'open',100,40) returning id`));
    await q(`insert into app_ad_spend_daily(hold_id, day, platform_spend, fee, amount_settled) values ($1,'2026-11-20',40,0,40)`, [hold]);
    // A second sign-in revoked 28 days ago: inside the 30 days, so it stays.
    const recent = await signIn('fixture-google-recent', '2222222222');

    expect(await scalar('select count(*)::int from app_google_ads_customer_details where connection_id=$1', [paid.customerId])).toBe(1);
    await revokeDaysAgo([paid.loginId, paid.customerId], 30);
    await revokeDaysAgo([recent.loginId, recent.customerId], 28);

    const result = await scalar('select app_private.social_connections_purge_revoked()') as Record<string, unknown>;
    // The customer may be reached on its own before its sign-in, so it can count as a separate set.
    expect(result).toMatchObject({ connections_deleted: 2, sets_skipped: 0 });

    // Identifying data is gone.
    expect(await exists(paid.loginId)).toBe(false);
    expect(await exists(paid.customerId)).toBe(false);
    expect(await scalar('select count(*)::int from vault.secrets where name=$1', [token])).toBe(0);
    expect(await scalar('select count(*)::int from app_google_ads_customer_details where connection_id=$1', [paid.customerId])).toBe(0);
    expect(await scalar('select connection_id from app_google_ads_campaign_account where id')).toBeNull();
    expect(await q(`select platform, source, status, connections_deleted from app_platform_data_deletions where platform='google_ads'`))
      .toEqual([{ platform: 'google_ads', source: 'retention_purge', status: 'completed', connections_deleted: 2 }]);

    // Only the accounting link stays: billing link, hold, spend and campaign ids.
    expect(await q(`select customer_id, billing_status from app_google_ads_billing_links`)).toEqual([{ customer_id: '1234567890', billing_status: 'approved' }]);
    expect(await q(`select status, external_campaign_id, amount_held::text, amount_settled::text from app_ad_holds where id=$1`, [hold]))
      .toEqual([{ status: 'open', external_campaign_id: '555000111', amount_held: '100', amount_settled: '40' }]);
    expect(await scalar('select count(*)::int from app_ad_spend_daily where hold_id=$1', [hold])).toBe(1);
    expect(await q(`select external_id, parent, campaign_ref from app_ad_platform_objects where platform='google_ads'`))
      .toEqual([{ external_id: '555000111', parent: '1234567890', campaign_ref: 'fixture-google-campaign' }]);

    // Day 28 is not day 30.
    expect(await exists(recent.loginId)).toBe(true);
    expect(await exists(recent.customerId)).toBe(true);
  });
});

describe('Google holds follow the 0% fee decision', () => {
  it('opens a new Google hold at 0% whatever the price list says', async () => {
    const wallet = await bootWalletDatabase();
    const value = async (sql: string, args: unknown[] = []) => Object.values((await wallet.query<Record<string, unknown>>(sql, args)).rows[0] ?? {})[0];
    try {
      for (const name of ['20261112300200_ad_spend_ledger.sql', '20261112300700_ad_spend_billing.sql']) await wallet.exec(migration(name));
      expect(Number(await value(`select app_private.price_for('ads_spend', null)`))).toBe(1.3);
      const zeroFee = migration('20261118062732_marketing_activation_foundation.sql').split('-- Erase')[0]!;
      await wallet.exec(zeroFee + 'COMMIT;');

      const opened = await value(`select public.app_ad_hold_open('google_ads','fixture-google-zero',250,null)`) as Record<string, unknown>;
      expect(opened.ok).toBe(true);
      expect(Number(opened.amount_held)).toBe(250);
      expect(Number(await value(`select margin_factor from app_ad_holds where campaign_ref='fixture-google-zero'`))).toBe(1);
      // The fee notice shows round((factor - 1) * 100, 2).
      expect(Number(await value('select round((app_private.ads_margin_factor() - 1) * 100, 2)'))).toBe(0);

      // The price list's ads_spend row is not what holds read: it still says 30%.
      expect(Number(await value(`select margin_pct from app_price_list where service_key='ads_spend' and is_active order by effective_from desc limit 1`))).toBe(30);
      // The hold function still ignores the price list: a fee is never switched on by a price edit alone.
      expect(Number(await value('select app_private.ads_margin_factor()'))).toBe(1);
    } finally { await wallet.close(); }
  }, 120_000);
});
