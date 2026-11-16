import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';

// 20261112302100: the 29-day revoked-connection purge, against the real connection, picker, re-add, token,
// hold, spend and billing migrations. Vault is modelled as Supabase Vault 0.3.1 (create_secret only).
// Synthetic rows and fake tokens only; pg_cron is absent, as in the other PGlite database checks.
let db: PGlite;
const q = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []) => (await db.query<T>(sql, args)).rows;
const scalar = async <T = unknown>(sql: string, args: unknown[] = []): Promise<T> => Object.values((await q<Record<string, T>>(sql, args))[0] ?? { v: null })[0] as T;
const service = async <T>(run: () => Promise<T>): Promise<T> => {
  await db.exec('SET ROLE service_role');
  try { return await run(); } finally { await db.exec('RESET ROLE'); }
};

const FOUNDATION = `
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA app_private; CREATE SCHEMA vault;
GRANT USAGE ON SCHEMA public, app_private, vault TO authenticated, service_role;
CREATE TABLE public.app_permission_catalog(key text PRIMARY KEY, workspace_kind text, scoped boolean, external boolean, label_en text, label_ar text, sort int);
CREATE TABLE public.app_workspaces(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), kind text);
CREATE TABLE public.app_workspace_roles(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid);
CREATE TABLE public.app_workspace_role_permissions(role_id uuid, permission_key text, scope text, UNIQUE(role_id, permission_key));
CREATE FUNCTION app_private.has(text, text) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
CREATE FUNCTION app_private.app_user_id() RETURNS uuid LANGUAGE sql AS $$ SELECT NULL::uuid $$;
CREATE FUNCTION app_private.meta_insights_lease_ok(p_lease uuid) RETURNS uuid LANGUAGE sql AS $$ SELECT p_lease $$;
CREATE TABLE public.app_meta_objects(
  meta_id text PRIMARY KEY, level text, name text, status text, effective_status text, ad_account_id text);
CREATE TABLE vault.secrets(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text UNIQUE, secret text, description text);
CREATE VIEW vault.decrypted_secrets AS SELECT id, name, secret AS decrypted_secret FROM vault.secrets;
CREATE FUNCTION vault.create_secret(p_secret text, p_name text, p_description text) RETURNS uuid LANGUAGE sql AS
  $$ INSERT INTO vault.secrets(secret, name, description) VALUES (p_secret, p_name, p_description) RETURNING id $$;
`;

interface PurgeSummary {
  connections_deleted: number;
  sets_purged: number;
  sets_skipped: number;
  confirmation_code: string | null;
}

let tokenCounter = 0;
const connect = async (platform: string, kind: string, externalId: string, parent: string | null = null, mode = 'client_owned'): Promise<string> => {
  tokenCounter += 1;
  return service(() => scalar<string>(
    'select public.app_social_connection_upsert($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
    [platform, kind, externalId, `Fixture ${externalId}`, ['ads_read'], `fixture-token-${tokenCounter}`, null, parent, mode, null],
  ));
};
const tokenName = (id: string) => scalar<string>('select token_secret_name from app_social_connections where id = $1', [id]);
const disconnect = (id: string) => service(() => scalar('select public.app_social_connection_disconnect($1)', [id]));
const revoke = async (id: string, days = 0) => {
  await disconnect(id);
  await q(`update app_social_connections
    set revoked_at = now() - $2::interval, updated_at = now() - $2::interval, last_checked_at = now() - $2::interval
    where id = $1`, [id, `${days} days`]);
};
const purge = (after = '29 days') => service(() => scalar<PurgeSummary>(
  'select app_private.social_connections_purge_revoked($1::interval)', [after]));
const exists = (id: string) => scalar<boolean>('select exists(select 1 from app_social_connections where id = $1)', [id]);
const logCount = () => scalar<number>("select count(*)::int from app_platform_data_deletions where source = 'retention_purge'");
const logs = () => q('select * from app_platform_data_deletions order by requested_at, confirmation_code');
const replaceCustomers = (login: string, customerIds: string[]) => service(() => scalar<number>(
  'select public.app_google_ads_login_customers_replace($1, $2::jsonb)',
  [login, JSON.stringify(customerIds.map(customerId => ({ customerId, displayName: `Customer ${customerId}`, currency: 'SAR' })))],
));
const customerByExternal = (externalId: string) => q(`select * from app_social_connections
  where platform = 'google_ads' and account_kind = 'customer' and external_id = $1`, [externalId]).then(rows => rows[0]);
const linkMetaCampaign = async (campaignRef: string, campaignId: string, accountId: string, requestKey: string) => {
  await q(`insert into app_meta_objects(meta_id, level, name, status, effective_status, ad_account_id)
    values ($1, 'campaign', $2, 'PAUSED', 'PAUSED', $3)`, [campaignId, `Campaign ${campaignId}`, accountId]);
  await q(`insert into app_ad_platform_objects(platform, kind, external_id, campaign_ref, status, request_key)
    values ('meta', 'campaign', $1, $2, 'PAUSED', $3)`, [campaignId, campaignRef, requestKey]);
};

beforeAll(async () => {
  db = new PGlite();
  await db.exec(FOUNDATION);
  const workspace = await scalar<string>("insert into app_workspaces(kind) values ('marketing') returning id");
  const role = await scalar<string>('insert into app_workspace_roles(workspace_id) values ($1) returning id', [workspace]);
  await q("insert into app_workspace_role_permissions values ($1, 'campaigns.manage', 'all')", [role]);
  for (const file of [
    '20261112300000_social_connections.sql',
    '20261112300200_ad_spend_ledger.sql',
    '20261112300500_ad_platform_objects.sql',
    '20261112300700_ad_spend_billing.sql',
    '20261112301300_platform_data_deletion.sql',
    '20261112301500_meta_ad_account_picker.sql',
    '20261112301600_connect_google_x_tokens.sql',
    '20261112302000_google_ads_customer_readd.sql',
    '20261112302100_connection_purge.sql',
  ]) {
    await db.exec(readFileSync(`supabase/migrations/${file}`, 'utf8'));
  }
}, 120_000);

beforeEach(async () => {
  await db.exec(`
    DELETE FROM app_ad_spend_daily;
    DELETE FROM app_ad_hold_topups;
    DELETE FROM app_ad_holds;
    DELETE FROM app_ad_insights_daily;
    DELETE FROM app_ad_platform_objects;
    DELETE FROM app_meta_objects;
    DELETE FROM app_google_ads_campaign_account;
    DELETE FROM app_google_ads_customer_details;
    DELETE FROM app_meta_campaign_identity;
    DELETE FROM app_meta_login_assets;
    DELETE FROM app_meta_ad_account_choices;
    DELETE FROM app_social_connection_suppressions;
    DELETE FROM app_social_connections;
    DELETE FROM vault.secrets;
    DELETE FROM app_platform_data_deletions;
  `);
});

afterAll(async () => { await db?.close(); });

describe('revoked connection retention purge', () => {
  it('purges an expired revoked set, keeps recent/live/managed rows, logs per platform, and is idempotent', async () => {
    const parent = await connect('facebook', 'page', 'purge-parent');
    const child = await connect('instagram', 'ig_account', 'purge-child', 'purge-parent');
    const recent = await connect('x', 'profile', 'purge-recent');
    const live = await connect('facebook', 'page', 'purge-live');
    const managed = await connect('tiktok', 'profile', 'purge-managed', null, 'wassel_managed');
    const residualSecret = await tokenName(parent);

    await revoke(parent, 31);
    await revoke(child);
    await revoke(recent, 28);
    await revoke(managed, 100);
    // A legacy revoked row can still point at a secret left by an older Vault implementation.
    await q("insert into vault.secrets(name, secret) values ($1, 'residual-fixture-token')", [residualSecret]);
    await q('update app_social_connections set token_secret_name = $2 where id = $1', [parent, residualSecret]);

    const first = await purge();
    expect(first).toMatchObject({ connections_deleted: 2, sets_purged: 1, sets_skipped: 0 });
    expect(first.confirmation_code).toMatch(/^[0-9a-f]{20}$/);
    expect(await exists(parent)).toBe(false);
    expect(await exists(child)).toBe(false);
    expect(await exists(recent)).toBe(true);
    expect(await exists(live)).toBe(true);
    expect(await exists(managed)).toBe(true);
    expect(await scalar('select count(*)::int from vault.secrets where name = $1', [residualSecret])).toBe(0);

    expect(await logs()).toHaveLength(2);
    expect(await q(`select platform, connections_deleted, source, status, held, requested_by, completed_at
      from app_platform_data_deletions order by platform`)).toMatchObject([
      { platform: 'facebook', connections_deleted: 1, source: 'retention_purge', status: 'completed', held: true, requested_by: null },
      { platform: 'instagram', connections_deleted: 1, source: 'retention_purge', status: 'completed', held: true, requested_by: null },
    ]);
    expect((await logs()).every(row => row.completed_at !== null)).toBe(true);
    expect((await logs()).map(row => row.confirmation_code)).toContain(first.confirmation_code);

    expect(await purge()).toEqual({ connections_deleted: 0, sets_purged: 0, sets_skipped: 0, confirmation_code: null });
    expect(await logCount()).toBe(2);
    expect(await exists(recent)).toBe(true);
  });

  it('deletes an expired parent but keeps its connected child listed with its own token', async () => {
    const parent = await connect('meta', 'business', '120200000001111');
    const child = await connect('facebook', 'page', '120200000001112', '120200000001111');
    await q(`insert into app_meta_login_assets(business_connection_id, connection_id, kind)
      values ($1, $2, 'page')`, [parent, child]);
    await q(`insert into app_meta_ad_account_choices(
      business_connection_id, business_id, business_name, relation, ad_account_id, account_name)
      values ($1, '120200000001111', 'Fixture business', 'owned', 'act_120200000001113', 'Fixture ad account')`, [parent]);
    await revoke(parent, 31);

    expect(await purge()).toMatchObject({ connections_deleted: 1, sets_purged: 1, sets_skipped: 0 });
    expect(await exists(parent)).toBe(false);
    expect(await exists(child)).toBe(true);
    expect(await scalar('select count(*)::int from app_meta_login_assets where business_connection_id = $1', [parent])).toBe(0);
    expect(await scalar('select count(*)::int from app_meta_ad_account_choices where business_connection_id = $1', [parent])).toBe(0);
    expect(await scalar('select health from app_social_connections where id = $1', [child])).toBe('connected');
    expect(await scalar('select parent_external_id from app_social_connections where id = $1', [child])).toBe('120200000001111');
    expect(await service(() => scalar("select public.app_social_connection_permits('facebook', '120200000001112')"))).toBe(true);

    await db.exec('CREATE OR REPLACE FUNCTION app_private.has(text, text) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$');
    try {
      expect(await service(() => q<{ id: string }>('select id from public.app_social_connections_list()'))).toMatchObject([{ id: child }]);
    } finally {
      await db.exec('CREATE OR REPLACE FUNCTION app_private.has(text, text) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$');
    }
  });

  it('deletes revoked client-owned members without deleting a Wassel-managed relative', async () => {
    const parent = await connect('facebook', 'page', 'managed-set-parent');
    const child = await connect('instagram', 'ig_account', 'managed-set-client-child', 'managed-set-parent');
    const managed = await connect('instagram', 'ig_account', 'managed-set-managed-child', 'managed-set-parent', 'wassel_managed');
    await revoke(parent, 31);
    await revoke(child);
    await revoke(managed, 100);

    expect(await purge()).toMatchObject({ connections_deleted: 2, sets_purged: 1, sets_skipped: 0 });
    expect(await exists(parent)).toBe(false);
    expect(await exists(child)).toBe(false);
    expect(await exists(managed)).toBe(true);
    expect(await scalar('select mode from app_social_connections where id = $1', [managed])).toBe('wassel_managed');
    expect(await logCount()).toBe(2);
  });

  it('reconnecting clears the old clock and a later disconnect starts a new one', async () => {
    const account = await connect('x', 'profile', 'reconnect-clock');
    await revoke(account, 20);
    expect(await connect('x', 'profile', 'reconnect-clock')).toBe(account);
    expect(await scalar('select revoked_at from app_social_connections where id = $1', [account])).toBeNull();
    expect(await purge()).toMatchObject({ connections_deleted: 0 });

    await disconnect(account);
    expect(await scalar<boolean>('select revoked_at > now() - interval \'1 hour\' from app_social_connections where id = $1', [account])).toBe(true);
    expect(await purge()).toMatchObject({ connections_deleted: 0 });
    expect(await exists(account)).toBe(true);

    await q("update app_social_connections set revoked_at = now() - interval '30 days' where id = $1", [account]);
    expect(await purge()).toMatchObject({ connections_deleted: 1 });
    expect(await exists(account)).toBe(false);
  });

  it('maintains revoked_at through explicit health changes', async () => {
    const account = await connect('x', 'profile', 'health-clock');
    await service(() => q("select public.app_social_connection_set_health($1, 'revoked', NULL)", [account]));
    expect(await scalar('select revoked_at is not null from app_social_connections where id = $1', [account])).toBe(true);
    await service(() => q("select public.app_social_connection_set_health($1, 'connected', NULL)", [account]));
    expect(await scalar('select revoked_at from app_social_connections where id = $1', [account])).toBeNull();
  });

  it('keeps a team-revoked Google customer clock stable, suppresses it after purge, and allows external-id re-add', async () => {
    const login = await connect('google_ads', 'login', 'google-suppression-login');
    expect(await replaceCustomers(login, ['1234567890'])).toBe(1);
    const customer = (await customerByExternal('1234567890'))!;
    await revoke(customer.id, 31);
    const before = await customerByExternal('1234567890');

    expect(await replaceCustomers(login, ['1234567890'])).toBe(1);
    const after = await customerByExternal('1234567890');
    expect(after).toMatchObject({ health: 'revoked', revoked_at: before!.revoked_at, updated_at: before!.updated_at });
    expect(await purge()).toMatchObject({ connections_deleted: 1, sets_purged: 1 });
    expect(await customerByExternal('1234567890')).toBeUndefined();
    expect(await scalar("select count(*)::int from app_social_connection_suppressions where parent_external_id = 'google-suppression-login' and external_id = '1234567890'")).toBe(1);

    expect(await replaceCustomers(login, ['1234567890'])).toBe(0);
    expect(await customerByExternal('1234567890')).toBeUndefined();
    await service(() => q('select public.app_google_ads_customer_readd_by_external_id($1)', ['1234567890']));
    expect(await scalar("select count(*)::int from app_social_connection_suppressions where external_id = '1234567890'")).toBe(0);
    expect(await replaceCustomers(login, ['1234567890'])).toBe(1);
    expect(await customerByExternal('1234567890')).toMatchObject({ health: 'connected', revoked_at: null });
  });

  it('keeps the revocation clock on re-add and clears it only when sign-in revives the customer', async () => {
    const login = await connect('google_ads', 'login', 'google-readd-clock-login');
    expect(await replaceCustomers(login, ['3333333333'])).toBe(1);
    const customer = (await customerByExternal('3333333333'))!;
    await revoke(customer.id, 20);
    const before = await customerByExternal('3333333333');

    await service(() => q('select public.app_google_ads_customer_readd($1)', [customer.id]));
    expect(await customerByExternal('3333333333')).toMatchObject({
      health: 'revoked', health_detail: 'Comes back at the next Google sign-in.', revoked_at: before!.revoked_at,
    });
    expect(await purge()).toMatchObject({ connections_deleted: 0 });
    expect(await exists(customer.id)).toBe(true);

    expect(await replaceCustomers(login, ['3333333333'])).toBe(1);
    expect(await customerByExternal('3333333333')).toMatchObject({ health: 'connected', revoked_at: null });
  });

  it('keeps revoked_at through re-add and unmark, then purges on that clock', async () => {
    const login = await connect('google_ads', 'login', 'google-unmark-clock-login');
    expect(await replaceCustomers(login, ['4444444444'])).toBe(1);
    const customer = (await customerByExternal('4444444444'))!;
    await revoke(customer.id, 31);
    const before = await customerByExternal('4444444444');

    await service(() => q('select public.app_google_ads_customer_readd($1)', [customer.id]));
    expect(await customerByExternal('4444444444')).toMatchObject({ revoked_at: before!.revoked_at });
    await service(() => q('select public.app_google_ads_customer_unmark($1)', [customer.id]));
    expect(await customerByExternal('4444444444')).toMatchObject({
      health: 'revoked', health_detail: null, revoked_at: before!.revoked_at,
    });
    expect(await purge()).toMatchObject({ connections_deleted: 1, sets_purged: 1 });
    expect(await exists(customer.id)).toBe(false);
  });

  it('purges a marked customer without suppression so the next sign-in brings it back', async () => {
    const login = await connect('google_ads', 'login', 'google-marked-purge-login');
    expect(await replaceCustomers(login, ['5555555555'])).toBe(1);
    const customer = (await customerByExternal('5555555555'))!;
    await revoke(customer.id, 31);
    await service(() => q('select public.app_google_ads_customer_readd($1)', [customer.id]));

    expect(await purge()).toMatchObject({ connections_deleted: 1, sets_purged: 1 });
    expect(await customerByExternal('5555555555')).toBeUndefined();
    expect(await scalar("select count(*)::int from app_social_connection_suppressions where external_id = '5555555555'")).toBe(0);
    expect(await replaceCustomers(login, ['5555555555'])).toBe(1);
    expect(await customerByExternal('5555555555')).toMatchObject({ health: 'connected', revoked_at: null });
  });

  it('uses updated_at for purge and suppression when a revoked customer has no revoked_at', async () => {
    const login = await connect('google_ads', 'login', 'legacy-null-revoked-at-login');
    expect(await replaceCustomers(login, ['6666666666'])).toBe(1);
    const customer = (await customerByExternal('6666666666'))!;
    await revoke(customer.id, 31);
    const before = await customerByExternal('6666666666');
    await q('update app_social_connections set revoked_at = NULL where id = $1', [customer.id]);

    expect(await purge()).toMatchObject({ connections_deleted: 1, sets_purged: 1 });
    expect(await exists(customer.id)).toBe(false);
    expect(await scalar("select revoked_at from app_social_connection_suppressions where external_id = '6666666666'"))
      .toEqual(before!.updated_at);
  });

  it('cleans a suppression whose parent login no longer exists even when no connection is purged', async () => {
    await q(`insert into app_social_connection_suppressions(platform, parent_external_id, external_id, revoked_at)
      values ('google_ads', 'absent-login', '9999999999', now() - interval '31 days')`);
    expect(await purge()).toEqual({ connections_deleted: 0, sets_purged: 0, sets_skipped: 0, confirmation_code: null });
    expect(await scalar('select count(*)::int from app_social_connection_suppressions')).toBe(0);
    expect(await logCount()).toBe(0);
  });

  it('logs a linked Meta hold once per set per day, then deletes after it closes and keeps financial records', async () => {
    const account = await connect('meta', 'ad_account', 'act_9000');
    await revoke(account, 31);
    const hold = await scalar<string>(`insert into app_ad_holds(
      platform, campaign_ref, external_campaign_id, lifetime_budget, amount_held, status)
      values ('meta', 'campaign-purge', '120200000009999', 100, 50, 'open') returning id`);
    await linkMetaCampaign('campaign-purge', '120200000009999', 'act_9000', 'fixture-hold-campaign');
    await q(`insert into app_ad_spend_daily(hold_id, day, platform_spend, fee, amount_settled, impressions, clicks)
      values ($1, '2026-11-01', 40, 12, 10, 1000, 40)`, [hold]);
    await q(`insert into app_ad_hold_topups(hold_id, lifetime_budget, amount_held, status)
      values ($1, 120, 20, 'closed')`, [hold]);
    await q(`insert into app_ad_insights_daily(platform, external_id, day, spend, impressions, clicks, currency)
      values ('meta', '120200000009999', '2026-11-01', 40, 1000, 40, 'SAR')`);

    expect(await purge()).toMatchObject({ connections_deleted: 0, sets_skipped: 1 });
    expect(await exists(account)).toBe(true);
    expect(await logs()).toHaveLength(1);
    const heldCode = (await logs())[0]!.confirmation_code;
    expect((await logs())[0]).toMatchObject({ platform: 'meta', status: 'held', connections_deleted: 1, completed_at: null });
    expect(await purge()).toMatchObject({ connections_deleted: 0, sets_skipped: 1 });
    expect(await logs()).toHaveLength(1);
    expect((await logs())[0]!.confirmation_code).toBe(heldCode);

    await q("update app_ad_holds set status = 'closed' where id = $1", [hold]);
    expect(await purge()).toMatchObject({ connections_deleted: 1, sets_purged: 1, sets_skipped: 0 });
    expect(await exists(account)).toBe(false);
    expect(await scalar('select count(*)::int from app_ad_holds where id = $1', [hold])).toBe(1);
    expect(Number(await scalar('select platform_spend from app_ad_spend_daily where hold_id = $1', [hold]))).toBe(40);
    expect(await scalar('select count(*)::int from app_ad_hold_topups where hold_id = $1', [hold])).toBe(1);
    expect(await scalar("select count(*)::int from app_ad_platform_objects where external_id = '120200000009999'")).toBe(1);
    expect(await scalar("select count(*)::int from app_ad_insights_daily where external_id = '120200000009999'")).toBe(1);
    expect(await q("select status from app_platform_data_deletions order by status")).toMatchObject([{ status: 'completed' }, { status: 'held' }]);
  });

  it('does not let an unrelated Meta ad account hold block the expired account', async () => {
    const account = await connect('meta', 'ad_account', 'act_1000');
    const other = await connect('meta', 'ad_account', 'act_2000');
    await revoke(account, 31);
    await q(`insert into app_ad_holds(platform, campaign_ref, external_campaign_id, lifetime_budget, status)
      values ('meta', 'other-campaign', '120200000008888', 100, 'open')`);
    await linkMetaCampaign('other-campaign', '120200000008888', 'act_2000', 'fixture-other-campaign');

    expect(await purge()).toMatchObject({ connections_deleted: 1, sets_skipped: 0 });
    expect(await exists(account)).toBe(false);
    expect(await exists(other)).toBe(true);
    expect(await logs()).toMatchObject([{ platform: 'meta', status: 'completed', connections_deleted: 1 }]);
  });

  it('uses the selected Google campaign customer for login holds and falls back when no link exists', async () => {
    const login = await connect('google_ads', 'login', 'google-login-purge');
    await replaceCustomers(login, ['1234567890']);
    const customer = (await customerByExternal('1234567890'))!;
    await q('insert into app_google_ads_campaign_account(id, connection_id) values (true, $1)', [customer.id]);
    await revoke(login, 31);
    expect(await scalar('select health from app_social_connections where id = $1', [customer.id])).toBe('revoked');
    await q("insert into app_ad_holds(platform, campaign_ref, lifetime_budget, status) values ('google_ads', 'google-purge', 100, 'open')");

    expect(await purge()).toMatchObject({ connections_deleted: 0, sets_skipped: 1 });
    expect(await exists(login)).toBe(true);
    expect(await exists(customer.id)).toBe(true);
    expect(await logs()).toMatchObject([{ platform: 'google_ads', status: 'held', connections_deleted: 2 }]);

    await q("update app_ad_holds set status = 'closed' where campaign_ref = 'google-purge'");
    expect(await purge()).toMatchObject({ connections_deleted: 2, sets_purged: 1 });
    expect(await exists(login)).toBe(false);
    expect(await exists(customer.id)).toBe(false);
    expect(await scalar('select connection_id from app_google_ads_campaign_account')).toBeNull();

    const fallbackLogin = await connect('google_ads', 'login', 'google-fallback-login');
    await replaceCustomers(fallbackLogin, ['2222222222']);
    const fallbackCustomer = (await customerByExternal('2222222222'))!;
    await revoke(fallbackCustomer.id, 31);
    await q("insert into app_ad_holds(platform, campaign_ref, lifetime_budget, status) values ('google_ads', 'google-fallback', 100, 'open')");
    expect(await purge()).toMatchObject({ connections_deleted: 0, sets_skipped: 1 });
    expect(await exists(fallbackCustomer.id)).toBe(true);
  });

  it('rejects short retention and browser callers, and writes nothing when there is no work', async () => {
    await expect(purge('23 hours')).rejects.toThrow(/at least one day/);
    expect(await purge()).toEqual({ connections_deleted: 0, sets_purged: 0, sets_skipped: 0, confirmation_code: null });
    expect(await logCount()).toBe(0);

    for (const role of ['anon', 'authenticated']) {
      await db.exec(`SET ROLE ${role}`);
      try {
        await expect(q('select app_private.social_connections_purge_revoked()')).rejects.toThrow(/permission denied/);
        await expect(q('select * from app_social_connection_suppressions')).rejects.toThrow(/permission denied/);
      } finally {
        await db.exec('RESET ROLE');
      }
    }
  });
});
