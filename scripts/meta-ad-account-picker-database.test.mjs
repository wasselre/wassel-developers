// B7: the Meta ad-account picker's migration against the real social-connections migration, in PGlite.
// Synthetic rows and fake tokens only; no environment files, remote databases or providers.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { marketingDatabase } from './lib/marketing-pglite.mjs';

let db;
let q;
let scalar;
let U;
let read;

const future = '2027-01-01T00:00:00Z';
const as = async (user, run) => {
  await db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user}',false);`);
  try { return await run(); } finally { await db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`); }
};
const service = async (run) => {
  await db.exec('SET ROLE service_role');
  try { return await run(); } finally { await db.exec('RESET ROLE'); }
};
const call = (name, ...args) => scalar(`select public.${name}(${args.map((_, i) => `$${i + 1}`).join(',')})`, args);
const json = (value) => JSON.stringify(value);
const choice = (adAccountId, extra = {}) => ({
  businessId: '1122334455', businessName: 'Client Developer Co', relation: 'owned', adAccountId,
  name: `Account ${adAccountId}`, currency: 'SAR', accountStatus: 1, hasFundingSource: true, ...extra,
});
const accountRow = (externalId) => q(`select id, mode, health, parent_external_id, token_secret_name from app_social_connections
  where platform='meta' and account_kind='ad_account' and external_id=$1`, [externalId]).then((rows) => rows[0]);
const businessRow = (id) => q('select id, health, token_secret_name, mode from app_social_connections where id=$1', [id]).then((rows) => rows[0]);
const secret = async (row) => (row?.token_secret_name
  ? (await q('select secret from vault.secrets where name=$1', [row.token_secret_name]))[0]?.secret ?? null
  : null);
const list = () => service(() => q('select * from app_meta_ad_account_choices_list()'));
const pick = async (adAccountId) => (await list()).find((row) => row.ad_account_id === adAccountId).id;
const login = (externalId, token) => service(() => call('app_social_connection_upsert',
  'meta', 'business', externalId, 'Meta business', ['business_management', 'ads_management'], token, null, null, 'client_owned', U.manager));
const pageRow = (externalId, name, token = 'fake-page-token') => service(() => call('app_social_connection_upsert',
  'facebook', 'page', externalId, name, [], token, null, null, 'client_owned', U.manager));
const igRow = (externalId, parent) => service(() => call('app_social_connection_upsert',
  'instagram', 'ig_account', externalId, `Instagram ${externalId}`, [], 'fake-page-token', null, parent, 'client_owned', U.manager));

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
    -- The columns of 20261019230000_meta_insights.sql that the switch check reads.
    CREATE TABLE public.app_meta_objects (meta_id text PRIMARY KEY, level text NOT NULL, name text, status text,
      effective_status text, budget_remaining numeric);
    -- The import's lease check (20261019230000_meta_insights.sql), reduced to the one lease this test holds.
    CREATE FUNCTION app_private.meta_insights_lease_ok(p_lease uuid) RETURNS uuid LANGUAGE plpgsql AS $$
      BEGIN IF p_lease <> '00000000-0000-4000-8000-00000000aaaa' THEN RAISE EXCEPTION 'The import lease is no longer held'; END IF; RETURN p_lease; END $$;
  `);
  // The combined chain: 20261112300000, B12's 20261112301300 (Vault 0.3.1 has no delete_secret; token deletion and
  // the person a connection came from), then this file, 20261112301500.
  await db.exec(read('_social_connections.sql'));
  await db.exec(read('_platform_data_deletion.sql'));
  await db.exec(read('_meta_ad_account_picker.sql'));
}, 120_000);

afterAll(async () => { await db?.close(); });

describe('Meta ad-account picker database (B7)', () => {
  let business;
  let page;
  let ig;

  it('keeps the tables and functions away from browser roles', async () => {
    await as(U.manager, async () => {
      for (const table of ['app_meta_ad_account_choices', 'app_meta_login_assets', 'app_meta_campaign_identity']) {
        await expect(q(`select * from ${table}`)).rejects.toThrow(/permission denied/);
      }
      for (const fn of ['app_meta_ad_account_choices_list()', 'app_meta_campaign_identity_options()', 'app_meta_ad_account_switch_blockers()']) {
        await expect(q(`select * from ${fn}`)).rejects.toThrow(/permission denied/);
      }
      await expect(call('app_meta_ad_account_choose', crypto.randomUUID(), U.manager)).rejects.toThrow(/permission denied/);
      await expect(call('app_meta_campaign_identity_choose', crypto.randomUUID(), crypto.randomUUID(), U.manager)).rejects.toThrow(/permission denied/);
      await expect(call('app_meta_ad_account_choices_replace', crypto.randomUUID(), '[]', true)).rejects.toThrow(/permission denied/);
      await expect(call('app_meta_login_refresh', crypto.randomUUID())).rejects.toThrow(/permission denied/);
    });
  });

  it('saves the discovered accounts and Pages for a client login and registers none of them', async () => {
    business = await login('1122334455', 'fake-system-user-token-1');
    const saved = await service(() => call('app_meta_ad_account_choices_replace', business, json([
      choice('act_101'), choice('act_102', { accountStatus: 2, name: 'Disabled account' }), choice('act_201', { relation: 'client', hasFundingSource: false }),
      choice('act_101'),
    ]), true));
    expect(saved).toBe(3);
    expect((await list()).map((row) => [row.ad_account_id, row.relation, row.account_status, row.has_funding_source, row.chosen])).toEqual([
      ['act_201', 'client', 1, false, false], ['act_101', 'owned', 1, true, false], ['act_102', 'owned', 2, true, false],
    ]);
    expect(await accountRow('act_101')).toBeUndefined();
    page = await pageRow('134895793791914', 'Documented Page');
    ig = await igRow('17841405822304914', '134895793791914');
    const other = await pageRow('222', 'Other Page');
    expect(await service(() => call('app_meta_login_assets_replace', business, [page, other], [ig]))).toBe(3);
    const options = await service(() => q('select kind, display_name, chosen from app_meta_campaign_identity_options()'));
    expect(options.map((row) => [row.kind, row.display_name, row.chosen])).toEqual([
      ['page', 'Documented Page', false], ['page', 'Other Page', false], ['ig_account', 'Instagram 17841405822304914', false],
    ]);
  });

  it('refuses a malformed list from Meta without changing anything', async () => {
    await expect(service(() => call('app_meta_ad_account_choices_replace', business, json([choice('101')]), true))).rejects.toThrow();
    await expect(service(() => call('app_meta_ad_account_choices_replace', business, json({ data: [] }), true))).rejects.toThrow(/Invalid ad account list/);
    expect((await list()).length).toBe(3);
  });

  it('records the Page and its own Instagram account only (BW-1)', async () => {
    const other = (await service(() => q(`select connection_id from app_meta_campaign_identity_options() where display_name='Other Page'`)))[0].connection_id;
    await expect(service(() => call('app_meta_campaign_identity_choose', other, ig, U.manager))).rejects.toThrow(/instagram_not_linked/);
    await expect(service(() => call('app_meta_campaign_identity_choose', ig, ig, U.manager))).rejects.toThrow(/page_not_found/);
    await service(() => call('app_meta_campaign_identity_choose', page, ig, U.manager));
    const chosen = await service(() => q('select display_name from app_meta_campaign_identity_options() where chosen order by 1'));
    expect(chosen.map((row) => row.display_name)).toEqual(['Documented Page', 'Instagram 17841405822304914']);
  });

  it('registers the chosen active account as client_owned with its own Vault copy of the token', async () => {
    const id = await service(async () => call('app_meta_ad_account_choose', await pick('act_101'), U.manager));
    const row = await accountRow('act_101');
    expect(row).toMatchObject({ id, mode: 'client_owned', health: 'connected', parent_external_id: '1122334455' });
    expect(await secret(row)).toBe('fake-system-user-token-1');
    expect(row.token_secret_name).not.toBe((await businessRow(business)).token_secret_name);
    expect(await service(() => call('app_social_connection_permits', 'meta', 'act_101'))).toBe(true);
    expect((await list()).filter((r) => r.chosen).map((r) => [r.ad_account_id, r.chosen_health, r.login_health])).toEqual([['act_101', 'connected', 'connected']]);
  });

  it('refuses an account that is not active, or an unknown choice', async () => {
    await expect(service(async () => call('app_meta_ad_account_choose', await pick('act_102'), U.manager))).rejects.toThrow(/account_not_active/);
    await expect(service(() => call('app_meta_ad_account_choose', crypto.randomUUID(), U.manager))).rejects.toThrow(/choice_not_found/);
  });

  it('refuses a switch while campaigns on the account in use are running or paused with budget (BW-2, BW-12)', async () => {
    await q(`insert into app_meta_objects values ('1000001','campaign','Launch','ACTIVE','ACTIVE',null),
      ('1000002','campaign','Autumn','PAUSED','PAUSED',250), ('1000003','campaign','Done','PAUSED','PAUSED',0), ('1000004','adset','Set','ACTIVE','ACTIVE',null),
      ('1000005','campaign','Legacy','ACTIVE','ACTIVE',null)`);
    // Only the import tags rows, and only under its lease.
    const lease = '00000000-0000-4000-8000-00000000aaaa';
    await expect(service(() => call('app_meta_objects_set_account', crypto.randomUUID(), 'act_101', ['1000001']))).rejects.toThrow(/lease/);
    expect(await service(() => call('app_meta_objects_set_account', lease, 'act_101', ['1000001', '1000002', '1000003', '1000004']))).toBe(4);
    // Legacy rows (no account recorded) never block.
    expect(await service(() => q('select name, state from app_meta_ad_account_switch_blockers()'))).toEqual([
      { name: 'Autumn', state: 'paused_with_budget' }, { name: 'Launch', state: 'active' },
    ]);
    expect(await service(() => q(`select * from app_meta_ad_account_switch_blockers('act_101')`))).toEqual([]);
    await expect(service(async () => call('app_meta_ad_account_choose', await pick('act_201'), U.manager))).rejects.toThrow(/campaigns_active/);
    expect(await accountRow('act_101')).toMatchObject({ health: 'connected' });
    // Choosing the account already in use is not a switch.
    await service(async () => call('app_meta_ad_account_choose', await pick('act_101'), U.manager));
  });

  it('disconnecting the account first does not bypass the check (BW-11)', async () => {
    const inUse = (await accountRow('act_101')).id;
    await service(() => call('app_social_connection_disconnect', inUse));
    await expect(service(async () => call('app_meta_ad_account_choose', await pick('act_201'), U.manager))).rejects.toThrow(/campaigns_active/);
    // Its own campaigns never block choosing that account again.
    await service(async () => call('app_meta_ad_account_choose', await pick('act_101'), U.manager));
    expect(await accountRow('act_101')).toMatchObject({ health: 'connected' });
    await q(`delete from app_meta_objects`);
  });

  it('uses one account at a time: choosing another disconnects the earlier one and drops its token', async () => {
    const before = await accountRow('act_101');
    await service(async () => call('app_meta_ad_account_choose', await pick('act_201'), U.manager));
    expect(await accountRow('act_101')).toMatchObject({ health: 'revoked', token_secret_name: null });
    expect((await q('select count(*)::int as n from vault.secrets where name=$1', [before.token_secret_name]))[0].n).toBe(0);
    expect(await accountRow('act_201')).toMatchObject({ health: 'connected', mode: 'client_owned' });
    // Undo: choosing the earlier account again works.
    await service(async () => call('app_meta_ad_account_choose', await pick('act_101'), U.manager));
    expect(await accountRow('act_101')).toMatchObject({ health: 'connected' });
    expect(await accountRow('act_201')).toMatchObject({ health: 'revoked' });
  });

  it('a failed read at reconnect keeps the list and the chosen account, on the new token (BW-3)', async () => {
    await login('1122334455', 'fake-system-user-token-2');
    await service(() => call('app_meta_login_refresh', business));
    expect((await list()).length).toBe(3);
    const row = await accountRow('act_101');
    expect(row).toMatchObject({ health: 'connected' });
    expect(await secret(row)).toBe('fake-system-user-token-2');
  });

  it('a list cut short by the caps never disconnects an account that is merely missing', async () => {
    await service(() => call('app_meta_ad_account_choices_replace', business, json([choice('act_201', { relation: 'client' })]), false));
    expect(await accountRow('act_101')).toMatchObject({ health: 'connected' });
  });

  it('a complete list disconnects the chosen account only when Meta lists it inactive or not at all', async () => {
    await service(() => call('app_meta_ad_account_choices_replace', business, json([choice('act_101'), choice('act_201')]), true));
    expect(await accountRow('act_101')).toMatchObject({ health: 'connected' });
    await service(() => call('app_meta_ad_account_choices_replace', business, json([choice('act_101', { accountStatus: 2 })]), true));
    expect(await accountRow('act_101')).toMatchObject({ health: 'revoked', token_secret_name: null });
    await service(() => call('app_meta_ad_account_choices_replace', business, json([choice('act_101'), choice('act_201')]), true));
    await service(async () => call('app_meta_ad_account_choose', await pick('act_101'), U.manager));
    await service(() => call('app_meta_ad_account_choices_replace', business, json([choice('act_201')]), true));
    expect(await accountRow('act_101')).toMatchObject({ health: 'revoked' });
  });

  it('a new login keyed to another portfolio takes over the chosen account and retires the old login (BW-8)', async () => {
    await service(() => call('app_meta_ad_account_choices_replace', business, json([choice('act_101'), choice('act_201')]), true));
    await service(async () => call('app_meta_ad_account_choose', await pick('act_101'), U.manager));
    const newer = await login('9988776655', 'fake-system-user-token-3');
    await service(() => call('app_meta_ad_account_choices_replace', newer, json([choice('act_101', { businessId: '9988776655' })]), true));
    await service(() => call('app_meta_login_assets_replace', newer, null, null));
    expect(await service(() => call('app_meta_login_supersede', newer))).toBe(1);
    expect(await businessRow(business)).toMatchObject({ health: 'revoked', token_secret_name: null });
    const row = await accountRow('act_101');
    expect(row).toMatchObject({ health: 'connected', parent_external_id: '9988776655' });
    expect(await secret(row)).toBe('fake-system-user-token-3');
    expect((await list()).map((r) => r.ad_account_id)).toEqual(['act_101']);
    // The Pages carried over (the new login could not read them), so the identity choice still holds.
    const chosen = await service(() => q('select display_name from app_meta_campaign_identity_options() where chosen'));
    expect(chosen).toHaveLength(2);
    business = newer;
  });

  it('never turns a Wassel-managed business or ad account into a client-owned one', async () => {
    await service(() => call('app_social_connection_upsert', 'meta', 'business', '777', 'Wassel', [], 'fake-wassel-token', null, null, 'wassel_managed', null));
    await expect(login('777', 'fake-client-token')).rejects.toThrow(/managed_row_protected/);
    const managed = await service(() => call('app_social_connection_upsert',
      'meta', 'ad_account', 'act_555', 'Wassel managed', [], 'fake-managed-token', future, '777', 'wassel_managed', null));
    await expect(service(() => call('app_social_connection_upsert', 'meta', 'ad_account', 'act_555', 'x', [], 't', null, '1', 'client_owned', null))).rejects.toThrow(/managed_row_protected/);
    expect((await list())[0].managed_present).toBe(true);
    await expect(service(async () => call('app_meta_ad_account_choose', await pick('act_101'), U.manager))).rejects.toThrow(/managed_account_present/);
    await service(() => call('app_social_connection_disconnect', managed));
  });

  it('disconnecting the client login disconnects the account chosen through it and empties the picker', async () => {
    expect(await accountRow('act_101')).toMatchObject({ health: 'connected' });
    const choiceId = await pick('act_101');
    await service(() => call('app_social_connection_disconnect', business));
    expect(await accountRow('act_101')).toMatchObject({ health: 'revoked', token_secret_name: null });
    expect(await list()).toEqual([]);
    expect(await service(() => q('select * from app_meta_campaign_identity_options()'))).toEqual([]);
    await expect(service(() => call('app_meta_ad_account_choose', choiceId, U.manager))).rejects.toThrow(/business_not_connected/);
  });

  it('leaves other disconnects as they were', async () => {
    await service(() => call('app_social_connection_disconnect', page));
    expect((await q('select health, token_secret_name from app_social_connections where id=$1', [page]))[0]).toEqual({ health: 'revoked', token_secret_name: null });
    await expect(service(() => call('app_social_connection_disconnect', crypto.randomUUID()))).rejects.toThrow(/not found/);
  });

  describe('with B12 data deletion (R1)', () => {
    const codeA = 'aaaaaaaaaaaaaaaaaaaa';
    const codeB = 'bbbbbbbbbbbbbbbbbbbb';
    let login1;
    let accountId;

    it('the chosen client account carries its login\'s person, also when the person is recorded after the choice', async () => {
      await q('delete from app_social_connections');
      await q('delete from vault.secrets');
      login1 = await login('5544332211', 'fake-token-x');
      await service(() => call('app_meta_ad_account_choices_replace', login1, json([choice('act_901', { businessId: '5544332211' })]), true));
      accountId = await service(async () => call('app_meta_ad_account_choose', await pick('act_901'), U.manager));
      expect((await q('select count(*)::int as n from app_social_connection_identities where connection_id=$1', [accountId]))[0].n).toBe(0);
      // The callback order: B12 records the login's person, then B7 makes the chosen account follow it.
      await service(() => call('app_social_identity_link', 'meta', '1111', [login1]));
      expect(await service(() => call('app_meta_login_identity_follow', login1))).toBe(1);
      expect((await q('select provider_user_id from app_social_connection_identities where connection_id=$1', [accountId]))).toEqual([{ provider_user_id: '1111' }]);
      // Choosing again (or a refresh) keeps it linked.
      await service(() => call('app_meta_login_refresh', login1));
      expect((await q('select count(*)::int as n from app_social_connection_identities where connection_id=$1', [accountId]))[0].n).toBe(1);
    });

    it('a deletion for an unrelated person completes with no data, and leaves the client\'s rows', async () => {
      const result = await service(() => call('app_platform_data_delete_person', 'meta', '2222', codeA, new Date().toISOString()));
      expect(result).toEqual({ status: 'completed', held: false });
      expect(await accountRow('act_901')).toMatchObject({ health: 'connected' });
    });

    it('a deletion for the login\'s person deletes the login, the chosen account and its Vault copy, and completes', async () => {
      const secrets = (await q('select token_secret_name from app_social_connections where id = any($1)', [[login1, accountId]])).map((row) => row.token_secret_name);
      expect(secrets.every(Boolean)).toBe(true);
      const result = await service(() => call('app_platform_data_delete_person', 'meta', '1111', codeB, new Date().toISOString()));
      expect(result).toEqual({ status: 'completed', held: true });
      expect((await q('select count(*)::int as n from app_social_connections where id = any($1)', [[login1, accountId]]))[0].n).toBe(0);
      expect((await q('select count(*)::int as n from vault.secrets where name = any($1)', [secrets]))[0].n).toBe(0);
      expect(await list()).toEqual([]);
    });
  });
});
