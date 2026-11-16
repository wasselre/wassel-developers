// B13 round 1: Google login rows, refresh single-flight and the Google Ads campaign account, against the real
// social-connections chain in PGlite. Vault is modelled as 0.3.1 (create_secret only, no delete_secret).
// Synthetic rows and fake tokens only; no environment files, remote databases or providers.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { marketingDatabase } from './lib/marketing-pglite.mjs';

let db;
let q;
let scalar;
let U;
let read;

const past = '2020-01-01T00:00:00Z';
const future = '2099-01-01T00:00:00Z';
const as = async (user, run) => {
  await db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user}',false);`);
  try { return await run(); } finally { await db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`); }
};
const service = async (run) => {
  await db.exec('SET ROLE service_role');
  try { return await run(); } finally { await db.exec('RESET ROLE'); }
};
const call = (name, ...args) => scalar(`select public.${name}(${args.map((_, i) => `$${i + 1}`).join(',')})`, args);
const row = (id) => q('select * from app_social_connections where id=$1', [id]).then((rows) => rows[0]);
const byExternal = (kind, externalId) => q(`select * from app_social_connections where platform='google_ads' and account_kind=$1 and external_id=$2`, [kind, externalId]).then((rows) => rows[0]);
const secret = async (name) => (name ? (await q('select secret from vault.secrets where name=$1', [name]))[0]?.secret ?? null : null);
const secretCount = async () => Number(await scalar('select count(*) from vault.secrets'));
const bundle = (access, refresh) => JSON.stringify({ v: 1, access_token: access, refresh_token: refresh });
const upsert = (platform, kind, externalId, token, expiresAt, parent = null, mode = 'client_owned') => service(() => call('app_social_connection_upsert',
  platform, kind, externalId, `${platform} ${externalId}`, ['scope'], token, expiresAt, parent, mode, U.manager));
const customer = (customerId, extra = {}) => ({ customerId, displayName: `Account ${customerId}`, name: `Account ${customerId}`, manager: false, currency: 'SAR', readable: true, ...extra });

beforeAll(async () => {
  ({ db, q, scalar, U, read } = await marketingDatabase());
  await db.exec(`
    CREATE SCHEMA vault;
    CREATE TABLE vault.secrets(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text UNIQUE, secret text, description text);
    CREATE VIEW vault.decrypted_secrets AS SELECT id,name,secret AS decrypted_secret,description FROM vault.secrets;
    CREATE FUNCTION vault.create_secret(p_secret text,p_name text,p_description text) RETURNS uuid
      LANGUAGE plpgsql AS $$ DECLARE v_id uuid; BEGIN
        INSERT INTO vault.secrets(name,secret,description) VALUES(p_name,p_secret,p_description) RETURNING id INTO v_id; RETURN v_id;
      END $$;
    -- The columns of 20261112300200_ad_spend_ledger.sql that the erase and choice holds read.
    CREATE TABLE public.app_ad_holds(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), platform text NOT NULL, campaign_ref text NOT NULL, status text NOT NULL);
  `);
  await db.exec(read('_social_connections.sql'));
  await db.exec(read('_platform_data_deletion.sql'));
  await db.exec(read('_meta_ad_account_picker.sql'));
  await db.exec(read('_connect_google_x_tokens.sql'));
  await db.exec(read('_google_ads_customer_readd.sql'));
}, 120_000);

afterAll(async () => { await db?.close(); });

describe('Google and X Connect tokens (B13)', () => {
  let x;
  let login;

  it('keeps every new function and table away from browser roles', async () => {
    await as(U.manager, async () => {
      for (const table of ['app_google_ads_customer_details', 'app_google_ads_campaign_account']) {
        await expect(q(`select * from ${table}`)).rejects.toThrow(/permission denied/);
      }
      await expect(q('select * from app_google_ads_customer_choices_list()')).rejects.toThrow(/permission denied/);
      await expect(call('app_social_connection_refresh_begin', crypto.randomUUID(), 300)).rejects.toThrow(/permission denied/);
      await expect(call('app_social_connection_replace_token', crypto.randomUUID(), crypto.randomUUID(), 't', future, [])).rejects.toThrow(/permission denied/);
      await expect(call('app_social_connection_refresh_release', crypto.randomUUID(), crypto.randomUUID(), null, null)).rejects.toThrow(/permission denied/);
      await expect(call('app_google_ads_login_customers_replace', crypto.randomUUID(), '[]')).rejects.toThrow(/permission denied/);
      await expect(call('app_google_ads_customer_choose', crypto.randomUUID(), U.manager)).rejects.toThrow(/permission denied/);
      await expect(call('app_google_ads_customer_readd', crypto.randomUUID())).rejects.toThrow(/permission denied/);
      await expect(call('app_google_ads_customer_unmark', crypto.randomUUID())).rejects.toThrow(/permission denied/);
    });
  });

  it('returns a token still good for five minutes without a lease', async () => {
    x = await upsert('x', 'profile', '2244994945', bundle('x-access-1', 'x-refresh-1'), future);
    const begun = await service(() => call('app_social_connection_refresh_begin', x, 300));
    expect(begun).toMatchObject({ state: 'fresh' });
    expect(JSON.parse(begun.token)).toMatchObject({ access_token: 'x-access-1' });
    expect((await row(x)).refresh_lease).toBeNull();
  });

  it('gives one worker the lease, keeps others waiting, and lets the next one use the renewed token', async () => {
    await db.query('update app_social_connections set token_expires_at=$2 where id=$1', [x, past]);
    const first = await service(() => call('app_social_connection_refresh_begin', x, 300));
    expect(first).toMatchObject({ state: 'claimed', platform: 'x' });
    expect(JSON.parse(first.token)).toMatchObject({ refresh_token: 'x-refresh-1' });
    expect(await service(() => call('app_social_connection_refresh_begin', x, 300))).toEqual({ state: 'busy' });
    // A worker without the lease cannot store a token.
    await expect(service(() => call('app_social_connection_replace_token', x, crypto.randomUUID(), bundle('stolen', 'stolen'), future, []))).rejects.toThrow(/refresh_lease_lost/);

    const before = await row(x);
    const secrets = await secretCount();
    await service(() => call('app_social_connection_replace_token', x, first.lease, bundle('x-access-2', 'x-refresh-2'), future, []));
    const after = await row(x);
    expect(await secret(after.token_secret_name)).toBe(bundle('x-access-2', 'x-refresh-2'));
    // Vault 0.3.1: the old secret row itself is deleted, so the count does not grow.
    expect(await secret(before.token_secret_name)).toBeNull();
    expect(await secretCount()).toBe(secrets);
    expect(after).toMatchObject({
      external_id: before.external_id, mode: before.mode, parent_external_id: before.parent_external_id,
      connected_by: before.connected_by, health: 'connected', refresh_lease: null, scopes: ['scope'],
    });
    expect(new Date(after.token_expires_at).toISOString()).toBe(new Date(future).toISOString());
    // The waiting worker now finds the renewed token instead of renewing again.
    const second = await service(() => call('app_social_connection_refresh_begin', x, 300));
    expect(second.state).toBe('fresh');
    expect(JSON.parse(second.token)).toMatchObject({ access_token: 'x-access-2', refresh_token: 'x-refresh-2' });
    // A repeated store with the spent lease is refused.
    await expect(service(() => call('app_social_connection_replace_token', x, first.lease, bundle('again', 'again'), future, []))).rejects.toThrow(/refresh_lease_lost/);
  });

  it('a new login during a renewal wins: the older renewal can no longer store its token', async () => {
    await db.query('update app_social_connections set token_expires_at=$2 where id=$1', [x, past]);
    const claimed = await service(() => call('app_social_connection_refresh_begin', x, 300));
    expect(claimed.state).toBe('claimed');
    await upsert('x', 'profile', '2244994945', bundle('x-access-login', 'x-refresh-login'), future);
    await expect(service(() => call('app_social_connection_replace_token', x, claimed.lease, bundle('stale', 'stale'), future, []))).rejects.toThrow(/refresh_lease_lost/);
    expect(await secret((await row(x)).token_secret_name)).toBe(bundle('x-access-login', 'x-refresh-login'));
  });

  it('marks a refused grant needs_reconnect and stores nothing for a row disconnected mid-refresh', async () => {
    await db.query('update app_social_connections set token_expires_at=$2 where id=$1', [x, past]);
    const claimed = await service(() => call('app_social_connection_refresh_begin', x, 300));
    expect(await service(() => call('app_social_connection_refresh_release', x, claimed.lease, 'needs_reconnect', 'Consent revoked'))).toBe(true);
    expect(await row(x)).toMatchObject({ health: 'needs_reconnect', health_detail: 'Consent revoked', refresh_lease: null });
    expect(await service(() => call('app_social_connection_refresh_begin', x, 300))).toEqual({ state: 'unavailable' });

    const other = await upsert('x', 'profile', '783214', bundle('a', 'r'), past);
    const lease = (await service(() => call('app_social_connection_refresh_begin', other, 300))).lease;
    await service(() => call('app_social_connection_disconnect', other));
    const secrets = await secretCount();
    await expect(service(() => call('app_social_connection_replace_token', other, lease, bundle('late', 'late'), future, []))).rejects.toThrow(/refresh_lease_lost|connection_disconnected/);
    expect(await secretCount()).toBe(secrets);
    expect((await row(other)).token_secret_name).toBeNull();
  });

  it('stores one Google login with the token and its customers as tokenless children', async () => {
    login = await upsert('google_ads', 'login', '110169484474386276334', bundle('g-access', 'g-refresh'), future);
    const stored = await service(() => call('app_google_ads_login_customers_replace', login, JSON.stringify([
      customer('1234567890'), customer('9876543210', { manager: true, name: 'Agency manager' }),
      customer('5555555555', { readable: false, name: null, currency: null, displayName: '555-555-5555' }),
    ])));
    expect(stored).toBe(3);
    const child = await byExternal('customer', '1234567890');
    expect(child).toMatchObject({ token_secret_name: null, parent_external_id: '110169484474386276334', mode: 'client_owned', health: 'connected', connected_by: U.manager });
    expect(Number(await scalar(`select count(*) from vault.secrets where name like 'social_connection:%'`))).toBeGreaterThan(0);
    expect(await service(() => call('app_social_connection_permits', 'google_ads', '1234567890'))).toBe(true);
    const choices = await service(() => q('select customer_id, manager, readable, currency, chosen from app_google_ads_customer_choices_list()'));
    expect(choices.map((c) => [c.customer_id, c.manager, c.readable, c.currency, c.chosen])).toEqual([
      ['5555555555', false, false, null, false], ['1234567890', false, true, 'SAR', false], ['9876543210', true, true, 'SAR', false],
    ]);
    expect(choices.filter((c) => c.manager).map((c) => c.customer_id)).toEqual(['9876543210']);
  });

  it('does not take over a Wassel-managed customer and marks a customer the login no longer opens', async () => {
    await upsert('google_ads', 'customer', '4444444444', 'managed-token', null, '1112223333', 'wassel_managed');
    await service(() => call('app_google_ads_login_customers_replace', login, JSON.stringify([customer('1234567890'), customer('4444444444'), customer('9876543210', { manager: true })])));
    expect(await byExternal('customer', '4444444444')).toMatchObject({ mode: 'wassel_managed', parent_external_id: '1112223333' });
    expect(await byExternal('customer', '5555555555')).toMatchObject({ health: 'needs_reconnect' });
  });

  it('chooses a usable customer only, and holds a switch while Google campaigns hold money', async () => {
    const id = (customerId) => byExternal('customer', customerId).then((r) => r.id);
    await expect(id('9876543210').then((v) => service(() => call('app_google_ads_customer_choose', v, U.manager)))).rejects.toThrow(/manager_account/);
    await expect(id('5555555555').then((v) => service(() => call('app_google_ads_customer_choose', v, U.manager)))).rejects.toThrow(/account_unreadable|not_connected/);
    await expect(id('4444444444').then((v) => service(() => call('app_google_ads_customer_choose', v, U.manager)))).rejects.toThrow(/choice_not_found/);
    await id('1234567890').then((v) => service(() => call('app_google_ads_customer_choose', v, U.manager)));
    expect((await service(() => q('select customer_id from app_google_ads_customer_choices_list() where chosen'))).map((c) => c.customer_id)).toEqual(['1234567890']);

    const second = await upsert('google_ads', 'login', '200000000000000000001', bundle('g2', 'r2'), future);
    await service(() => call('app_google_ads_login_customers_replace', second, JSON.stringify([customer('7777777777')])));
    await db.query(`insert into app_ad_holds(platform, campaign_ref, status) values ('google_ads','launch-1','open')`);
    await expect(id('7777777777').then((v) => service(() => call('app_google_ads_customer_choose', v, U.manager)))).rejects.toThrow(/campaigns_active/);
  });

  it('refuses to erase a Google login or customer while Google campaigns hold money (B12 hold)', async () => {
    const result = await service(() => call('app_social_connection_erase', login, U.manager));
    expect(result).toMatchObject({ erased: false, reason: 'running_campaigns', campaigns: ['launch-1'] });
    const customerResult = await byExternal('customer', '1234567890').then((r) => service(() => call('app_social_connection_erase', r.id, U.manager)));
    expect(customerResult).toMatchObject({ erased: false, reason: 'running_campaigns' });
    await db.query(`update app_ad_holds set status='settled'`);
  });

  it('disconnecting the Google login disconnects its customers; erasing it removes them all', async () => {
    const customerBefore = await byExternal('customer', '1234567890');
    await service(() => call('app_social_connection_disconnect', login));
    expect(await row(login)).toMatchObject({ health: 'revoked', token_secret_name: null });
    expect(await byExternal('customer', '1234567890')).toMatchObject({ health: 'revoked' });
    expect(await byExternal('customer', '4444444444')).toMatchObject({ mode: 'wassel_managed', health: 'connected' });
    expect(await service(() => call('app_social_connection_permits', 'google_ads', '1234567890'))).toBe(false);

    const result = await service(() => call('app_social_connection_erase', login, U.manager));
    expect(result).toMatchObject({ erased: true });
    expect(await row(login)).toBeUndefined();
    expect(await row(customerBefore.id)).toBeUndefined();
    expect(Number(await scalar('select count(*) from app_google_ads_customer_details where connection_id=$1', [customerBefore.id]))).toBe(0);
    expect(await byExternal('customer', '4444444444')).toBeDefined();
  });

  it('a new sign-in keeps a customer the team disconnected, and brings back those disconnected with the sign-in (N2)', async () => {
    const third = await upsert('google_ads', 'login', '300000000000000000003', bundle('g3', 'r3'), future);
    await service(() => call('app_google_ads_login_customers_replace', third, JSON.stringify([customer('8888888888'), customer('8888888889')])));
    const dropped = await byExternal('customer', '8888888888');
    await service(() => call('app_social_connection_disconnect', dropped.id));
    await service(() => call('app_google_ads_login_customers_replace', third, JSON.stringify([customer('8888888888'), customer('8888888889')])));
    expect(await byExternal('customer', '8888888888')).toMatchObject({ health: 'revoked' });
    expect(await byExternal('customer', '8888888889')).toMatchObject({ health: 'connected' });

    await service(() => call('app_social_connection_disconnect', third));
    expect(await byExternal('customer', '8888888889')).toMatchObject({ health: 'revoked', health_detail: 'Disconnected with its Google sign-in.' });
    await upsert('google_ads', 'login', '300000000000000000003', bundle('g3b', 'r3b'), future);
    await service(() => call('app_google_ads_login_customers_replace', third, JSON.stringify([customer('8888888888'), customer('8888888889')])));
    expect(await byExternal('customer', '8888888889')).toMatchObject({ health: 'connected', health_detail: null });
    expect(await byExternal('customer', '8888888888')).toMatchObject({ health: 'revoked' });
  });

  it('re-adds one customer only through a Google login that lists it', async () => {
    const fourth = await upsert('google_ads', 'login', '400000000000000000004', bundle('g4', 'r4'), future);
    await service(() => call('app_google_ads_login_customers_replace', fourth, JSON.stringify([customer('9000000001'), customer('9000000002')])));
    const dropped = await byExternal('customer', '9000000001');
    const other = await byExternal('customer', '9000000002');
    await service(() => call('app_social_connection_disconnect', dropped.id));

    await service(() => call('app_google_ads_login_customers_replace', fourth, JSON.stringify([customer('9000000001'), customer('9000000002')])));
    expect(await row(dropped.id)).toMatchObject({ health: 'revoked', health_detail: null });

    await service(() => call('app_google_ads_customer_readd', dropped.id));
    expect(await row(dropped.id)).toMatchObject({ health: 'revoked', health_detail: 'Comes back at the next Google sign-in.' });
    await service(() => call('app_google_ads_login_customers_replace', fourth, JSON.stringify([customer('9000000001'), customer('9000000002')])));
    expect(await row(dropped.id)).toMatchObject({ health: 'connected', health_detail: null });

    await service(() => call('app_social_connection_disconnect', dropped.id));
    await service(() => call('app_google_ads_customer_readd', dropped.id));
    await service(() => call('app_google_ads_login_customers_replace', fourth, JSON.stringify([customer('9000000002')])));
    expect(await row(dropped.id)).toMatchObject({
      health: 'revoked', health_detail: 'This Google login does not open this account. Sign in with a Google login that can.',
    });

    const connected = await row(other.id);
    await service(() => call('app_google_ads_customer_readd', other.id));
    expect(await row(other.id)).toMatchObject({ health: 'connected', health_detail: null, updated_at: connected.updated_at });
    await expect(service(() => call('app_google_ads_customer_readd', fourth))).rejects.toThrow(/choice_not_found/);
    const managed = await upsert('google_ads', 'customer', '9000000003', 'managed-token', null, 'managed-login', 'wassel_managed');
    await expect(service(() => call('app_google_ads_customer_readd', managed))).rejects.toThrow(/choice_not_found/);
  });

  it('lets any Google login resolve a marked customer, including revival under a different login', async () => {
    const loginA = await upsert('google_ads', 'login', '400000000000000000006', bundle('g6', 'r6'), future);
    const loginB = await upsert('google_ads', 'login', '400000000000000000007', bundle('g7', 'r7'), future);
    await service(() => call('app_google_ads_login_customers_replace', loginA, JSON.stringify([customer('9200000001')])));
    const dropped = await byExternal('customer', '9200000001');
    await service(() => call('app_social_connection_disconnect', dropped.id));
    await service(() => call('app_google_ads_customer_readd', dropped.id));

    await service(() => call('app_google_ads_login_customers_replace', loginB, '[]'));
    expect(await row(dropped.id)).toMatchObject({
      health: 'revoked', parent_external_id: '400000000000000000006',
      health_detail: 'This Google login does not open this account. Sign in with a Google login that can.',
    });

    await service(() => call('app_google_ads_customer_readd', dropped.id));
    await service(() => call('app_google_ads_login_customers_replace', loginB, JSON.stringify([customer('9200000001')])));
    expect(await row(dropped.id)).toMatchObject({ health: 'connected', health_detail: null, parent_external_id: '400000000000000000007' });
  });

  it('unmarks only an exact re-add mark on a revoked client-owned customer', async () => {
    const fifth = await upsert('google_ads', 'login', '400000000000000000005', bundle('g5', 'r5'), future);
    await service(() => call('app_google_ads_login_customers_replace', fifth, JSON.stringify([customer('9100000001'), customer('9100000002')])));
    const dropped = await byExternal('customer', '9100000001');
    const connected = await byExternal('customer', '9100000002');
    await service(() => call('app_social_connection_disconnect', dropped.id));
    await service(() => call('app_google_ads_customer_readd', dropped.id));
    const marked = await row(dropped.id);

    await service(() => call('app_google_ads_customer_unmark', dropped.id));
    expect(await row(dropped.id)).toMatchObject({ health: 'revoked', health_detail: null, updated_at: marked.updated_at });
    await service(() => call('app_google_ads_customer_unmark', connected.id));
    expect(await row(connected.id)).toMatchObject({ health: 'connected', health_detail: null, updated_at: connected.updated_at });
    await service(() => call('app_google_ads_customer_unmark', crypto.randomUUID()));

    await service(() => call('app_google_ads_customer_readd', dropped.id));
    await service(() => call('app_google_ads_login_customers_replace', fifth, JSON.stringify([customer('9100000002')])));
    const notListed = 'This Google login does not open this account. Sign in with a Google login that can.';
    expect(await row(dropped.id)).toMatchObject({ health: 'revoked', health_detail: notListed });
    await service(() => call('app_google_ads_customer_unmark', dropped.id));
    expect(await row(dropped.id)).toMatchObject({ health: 'revoked', health_detail: notListed });
  });

  it('clears a chosen customer leaving connected and never reports a non-connected choice as chosen', async () => {
    const sixth = await upsert('google_ads', 'login', '400000000000000000008', bundle('g8', 'r8'), future);
    await service(() => call('app_google_ads_login_customers_replace', sixth, JSON.stringify([customer('9300000001')])));
    const chosen = await byExternal('customer', '9300000001');
    await service(() => call('app_google_ads_customer_choose', chosen.id, U.manager));
    expect((await service(() => q('select chosen from app_google_ads_customer_choices_list() where id=$1', [chosen.id])))[0].chosen).toBe(true);

    await service(() => call('app_social_connection_disconnect', chosen.id));
    expect((await q('select connection_id from app_google_ads_campaign_account where id=true'))[0].connection_id).toBeNull();
    await service(() => call('app_google_ads_customer_readd', chosen.id));
    await service(() => call('app_google_ads_login_customers_replace', sixth, JSON.stringify([customer('9300000001')])));
    await service(() => call('app_google_ads_customer_choose', chosen.id, U.manager));

    await db.query(`update app_social_connections set health='needs_reconnect', health_detail='Renewal required' where id=$1`, [chosen.id]);
    expect((await q('select connection_id from app_google_ads_campaign_account where id=true'))[0].connection_id).toBeNull();
    expect((await service(() => q('select health, chosen from app_google_ads_customer_choices_list() where id=$1', [chosen.id])))[0]).toMatchObject({ health: 'needs_reconnect', chosen: false });

    await service(() => db.query('update app_google_ads_campaign_account set connection_id=$1 where id=true', [chosen.id]));
    expect((await service(() => q('select chosen from app_google_ads_customer_choices_list() where id=$1', [chosen.id])))[0].chosen).toBe(false);
    await service(() => db.query('update app_google_ads_campaign_account set connection_id=null where id=true'));
  });
});
