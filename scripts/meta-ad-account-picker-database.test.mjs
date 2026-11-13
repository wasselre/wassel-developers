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
const secret = async (row) => (row?.token_secret_name
  ? (await q('select secret from vault.secrets where name=$1', [row.token_secret_name]))[0]?.secret ?? null
  : null);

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
    CREATE FUNCTION vault.delete_secret(p_name text) RETURNS void LANGUAGE sql AS $$ DELETE FROM vault.secrets WHERE name=p_name $$;
  `);
  await db.exec(read('_social_connections.sql'));
  await db.exec(read('_meta_ad_account_picker.sql'));
}, 120_000);

afterAll(async () => { await db?.close(); });

describe('Meta ad-account picker database (B7)', () => {
  let business;

  it('keeps the list and the choose functions away from browser roles', async () => {
    await as(U.manager, async () => {
      await expect(q('select * from app_meta_ad_account_choices')).rejects.toThrow(/permission denied/);
      await expect(q('select * from app_meta_ad_account_choices_list()')).rejects.toThrow(/permission denied/);
      await expect(call('app_meta_ad_account_choose', crypto.randomUUID(), U.manager)).rejects.toThrow(/permission denied/);
      await expect(call('app_meta_ad_account_choices_replace', crypto.randomUUID(), '[]')).rejects.toThrow(/permission denied/);
    });
  });

  it('saves the discovered accounts for a client login and registers none of them', async () => {
    business = await service(() => call('app_social_connection_upsert',
      'meta', 'business', '1122334455', 'Meta business', ['business_management', 'ads_management'], 'fake-system-user-token-1', null, null, 'client_owned', U.manager));
    const saved = await service(() => call('app_meta_ad_account_choices_replace', business, json([
      choice('act_101'), choice('act_102', { accountStatus: 2, name: 'Disabled account' }), choice('act_201', { relation: 'client', hasFundingSource: false }),
      choice('act_101'),
    ])));
    expect(saved).toBe(3);
    const list = await service(() => q('select * from app_meta_ad_account_choices_list()'));
    expect(list.map((row) => [row.ad_account_id, row.relation, row.account_status, row.has_funding_source, row.chosen])).toEqual([
      ['act_201', 'client', 1, false, false], ['act_101', 'owned', 1, true, false], ['act_102', 'owned', 2, true, false],
    ]);
    expect(await accountRow('act_101')).toBeUndefined();
  });

  it('refuses a malformed list from Meta without changing anything', async () => {
    await expect(service(() => call('app_meta_ad_account_choices_replace', business, json([choice('101')])))).rejects.toThrow();
    await expect(service(() => call('app_meta_ad_account_choices_replace', business, json({ data: [] })))).rejects.toThrow(/Invalid ad account list/);
    const wassel = await service(() => call('app_social_connection_upsert',
      'meta', 'business', '999', 'Wassel business', [], 'fake-wassel-token', null, null, 'wassel_managed', null));
    await expect(service(() => call('app_meta_ad_account_choices_replace', wassel, '[]'))).rejects.toThrow(/not found/);
    await service(() => call('app_social_connection_disconnect', wassel));
    expect((await service(() => q('select * from app_meta_ad_account_choices_list()'))).length).toBe(3);
  });

  it('registers the chosen active account as client_owned with its own Vault copy of the token', async () => {
    const list = await service(() => q('select id, ad_account_id from app_meta_ad_account_choices_list()'));
    const pick = list.find((row) => row.ad_account_id === 'act_101').id;
    const id = await service(() => call('app_meta_ad_account_choose', pick, U.manager));
    const row = await accountRow('act_101');
    expect(row).toMatchObject({ id, mode: 'client_owned', health: 'connected', parent_external_id: '1122334455' });
    expect(await secret(row)).toBe('fake-system-user-token-1');
    const businessSecret = (await q('select token_secret_name from app_social_connections where id=$1', [business]))[0].token_secret_name;
    expect(row.token_secret_name).not.toBe(businessSecret);
    expect(await service(() => call('app_social_connection_permits', 'meta', 'act_101'))).toBe(true);
    const after = await service(() => q('select ad_account_id, chosen from app_meta_ad_account_choices_list() where chosen'));
    expect(after.map((r) => r.ad_account_id)).toEqual(['act_101']);
  });

  it('refuses an account that is not active', async () => {
    const disabled = (await service(() => q(`select id from app_meta_ad_account_choices_list() where ad_account_id='act_102'`)))[0].id;
    await expect(service(() => call('app_meta_ad_account_choose', disabled, U.manager))).rejects.toThrow(/account_not_active/);
    await expect(service(() => call('app_meta_ad_account_choose', crypto.randomUUID(), U.manager))).rejects.toThrow(/choice_not_found/);
  });

  it('uses one account at a time: choosing another disconnects the earlier one and drops its token', async () => {
    const before = await accountRow('act_101');
    const other = (await service(() => q(`select id from app_meta_ad_account_choices_list() where ad_account_id='act_201'`)))[0].id;
    await service(() => call('app_meta_ad_account_choose', other, U.manager));
    const old = await accountRow('act_101');
    expect(old).toMatchObject({ health: 'revoked', token_secret_name: null });
    expect((await q('select count(*)::int as n from vault.secrets where name=$1', [before.token_secret_name]))[0].n).toBe(0);
    expect(await accountRow('act_201')).toMatchObject({ health: 'connected', mode: 'client_owned' });
  });

  it('on reconnect, moves the chosen account to the new token, or disconnects it when it is no longer listed', async () => {
    await service(() => call('app_social_connection_upsert',
      'meta', 'business', '1122334455', 'Meta business', ['business_management', 'ads_management'], 'fake-system-user-token-2', null, null, 'client_owned', U.manager));
    await service(() => call('app_meta_ad_account_choices_replace', business, json([choice('act_201', { relation: 'client' })])));
    expect(await secret(await accountRow('act_201'))).toBe('fake-system-user-token-2');
    await service(() => call('app_meta_ad_account_choices_replace', business, '[]'));
    expect(await accountRow('act_201')).toMatchObject({ health: 'revoked', token_secret_name: null });
    expect(await service(() => call('app_social_connection_permits', 'meta', 'act_201'))).toBe(false);
  });

  it('refuses to choose while a Wassel-managed Meta account is registered', async () => {
    await service(() => call('app_meta_ad_account_choices_replace', business, json([choice('act_101')])));
    const managed = await service(() => call('app_social_connection_upsert',
      'meta', 'ad_account', 'act_555', 'Wassel managed', [], 'fake-managed-token', future, '999', 'wassel_managed', null));
    const pick = (await service(() => q('select id, managed_present from app_meta_ad_account_choices_list()')))[0];
    expect(pick.managed_present).toBe(true);
    await expect(service(() => call('app_meta_ad_account_choose', pick.id, U.manager))).rejects.toThrow(/managed_account_present/);
    await service(() => call('app_social_connection_disconnect', managed));
  });

  it('disconnecting the client login disconnects the account chosen through it and empties the picker', async () => {
    const pick = (await service(() => q('select id from app_meta_ad_account_choices_list()')))[0].id;
    await service(() => call('app_meta_ad_account_choose', pick, U.manager));
    expect(await accountRow('act_101')).toMatchObject({ health: 'connected' });
    await service(() => call('app_social_connection_disconnect', business));
    expect(await accountRow('act_101')).toMatchObject({ health: 'revoked', token_secret_name: null });
    expect(await service(() => q('select * from app_meta_ad_account_choices_list()'))).toEqual([]);
    await expect(service(() => call('app_meta_ad_account_choose', pick, U.manager))).rejects.toThrow(/business_not_connected/);
  });

  it('leaves other disconnects as they were', async () => {
    const page = await service(() => call('app_social_connection_upsert',
      'facebook', 'page', '134895793791914', 'Documented Page', [], 'fake-page-token', null, null, 'client_owned', null));
    await service(() => call('app_social_connection_disconnect', page));
    expect((await q('select health, token_secret_name from app_social_connections where id=$1', [page]))[0]).toEqual({ health: 'revoked', token_secret_name: null });
    await expect(service(() => call('app_social_connection_disconnect', crypto.randomUUID()))).rejects.toThrow(/not found/);
  });
});
