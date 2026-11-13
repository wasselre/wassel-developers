import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';

// 20261112301300: deleting a Meta person's stored platform data, the deletion log and the admin erase.
// A throwaway PGlite with stand-ins for the access tables and Supabase Vault 0.3.1 as deployed: a secrets table
// and create_secret, and no delete_secret. Synthetic data only.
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
CREATE TABLE vault.secrets(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text UNIQUE, secret text, description text);
CREATE VIEW vault.decrypted_secrets AS SELECT id, name, secret AS decrypted_secret FROM vault.secrets;
CREATE FUNCTION vault.create_secret(p_secret text, p_name text, p_description text) RETURNS uuid LANGUAGE sql AS
  $$ INSERT INTO vault.secrets(secret, name, description) VALUES (p_secret, p_name, p_description) RETURNING id $$;
CREATE TABLE public.app_ad_holds(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), platform text, campaign_ref text, status text);
`;

const A = '218471';
const B = '555001';
let tokenCounter = 0;

async function connect(platform: string, kind: string, externalId: string, parent: string | null = null, mode = 'client_owned'): Promise<string> {
  tokenCounter += 1;
  return service(() => scalar<string>(
    'select public.app_social_connection_upsert($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
    [platform, kind, externalId, `Fixture ${externalId}`, ['ads_read'], `fixture-token-${tokenCounter}`, null, parent, mode, null],
  ));
}
const link = (person: string, ids: string[]) => service(() => scalar('select public.app_social_identity_link($1,$2,$3)', ['meta', person, ids]));
const deletePerson = (person: string, code: string) => service(() => scalar<{ status: string; held: boolean }>(
  'select public.app_platform_data_delete_person($1,$2,$3,$4)', ['meta', person, code, '2010-12-08T19:33:20Z']));
const erase = (id: string, by: string | null = '00000000-0000-4000-8000-000000000010') => service(() => scalar<Record<string, unknown>>(
  'select public.app_social_connection_erase($1,$2)', [id, by]));
const ids = async () => (await q<{ id: string }>('select id from app_social_connections')).map(row => row.id).sort();

beforeAll(async () => {
  db = new PGlite();
  await db.exec(FOUNDATION);
  const workspace = await scalar<string>("insert into app_workspaces(kind) values ('marketing') returning id");
  const role = await scalar<string>('insert into app_workspace_roles(workspace_id) values ($1) returning id', [workspace]);
  await q("insert into app_workspace_role_permissions values ($1, 'campaigns.manage', 'all')", [role]);
  for (const file of ['20261112300000_social_connections.sql', '20261112301300_platform_data_deletion.sql']) {
    await db.exec(readFileSync(`supabase/migrations/${file}`, 'utf8'));
  }
}, 120_000);

beforeEach(async () => {
  await db.exec('DELETE FROM app_social_connections; DELETE FROM vault.secrets; DELETE FROM app_platform_data_deletions; DELETE FROM app_ad_holds;');
});

afterAll(async () => { await db?.close(); });

describe('Vault 0.3.1 token deletion', () => {
  it('disconnect and token rotation drop the old secret without vault.delete_secret', async () => {
    expect(await scalar("select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'vault' and p.proname = 'delete_secret'")).toBe(0);
    const id = await connect('facebook', 'page', '9001');
    await connect('facebook', 'page', '9001');
    expect(await scalar('select count(*)::int from vault.secrets')).toBe(1);
    await service(() => scalar('select public.app_social_connection_disconnect($1)', [id]));
    expect(await scalar('select count(*)::int from vault.secrets')).toBe(0);
    expect(await scalar('select health from app_social_connections where id = $1', [id])).toBe('revoked');
  });
});

describe('platform data deletion', () => {
  it('leaves the erase permission to the owner: no role receives it', async () => {
    expect(await scalar("select workspace_kind from app_permission_catalog where key = 'marketing.connections_erase'")).toBe('marketing');
    expect(await scalar("select count(*)::int from app_workspace_role_permissions where permission_key = 'marketing.connections_erase'")).toBe(0);
  });

  it("deletes only that person's connections, their Vault tokens and children, and logs the code without the id", async () => {
    const business = await connect('meta', 'business', 'fixture-business-1');
    const page = await connect('facebook', 'page', '1001');
    const instagram = await connect('instagram', 'ig_account', '2001', '1001');
    const other = await connect('facebook', 'page', '1002');
    await link(A, [business, page, instagram]);
    await link('555', [other]);
    expect(await scalar('select count(*)::int from vault.secrets')).toBe(4);

    expect(await deletePerson(A, '7a642750c31ffb0d2b7e')).toEqual({ status: 'completed', held: true });
    expect(await ids()).toEqual([other]);
    expect(await scalar('select count(*)::int from vault.secrets')).toBe(1);
    expect(await scalar('select count(*)::int from app_social_connection_identities where provider_user_id = $1', [A])).toBe(0);
    const [log] = await q('select * from app_platform_data_deletions where confirmation_code = $1', ['7a642750c31ffb0d2b7e']);
    expect(log).toMatchObject({ platform: 'meta', source: 'platform_request', status: 'completed', held: true, connections_deleted: 3, unlinked_remaining: 0, requested_by: null });
    expect(JSON.stringify(log)).not.toContain(A);

    // A repeat of the same code returns the first result.
    expect(await deletePerson(A, '7a642750c31ffb0d2b7e')).toEqual({ status: 'completed', held: true });
  });

  it('says nothing was held when the person has no rows, and reports status by code', async () => {
    await link('555', [await connect('facebook', 'page', '1003')]);
    expect(await deletePerson('999', '0123456789abcdef0123')).toEqual({ status: 'completed', held: false });
    expect(await ids()).toHaveLength(1);
    expect(await service(() => scalar('select public.app_platform_data_deletion_status($1)', ['0123456789abcdef0123']))).toEqual({ status: 'completed', held: false });
    expect(await service(() => scalar('select public.app_platform_data_deletion_status($1)', ['ffffffffffffffffffff']))).toBeNull();
    await expect(deletePerson('abc', '0123456789abcdef0124')).rejects.toThrow(/Invalid deletion request/);
    await expect(deletePerson('1', 'NOT-A-CODE')).rejects.toThrow(/Invalid deletion request/);
  });

  it('never reports completed while client-owned Meta rows with no recorded person remain', async () => {
    const mine = await connect('facebook', 'page', '1004');
    await link(A, [mine]);
    await connect('facebook', 'page', '1005');
    await connect('facebook', 'page', '1006', null, 'wassel_managed');
    expect(await deletePerson(A, 'aaaaaaaaaaaaaaaaaaa1')).toEqual({ status: 'unverified', held: true });
    expect(await q('select status, unlinked_remaining, completed_at from app_platform_data_deletions where confirmation_code = $1', ['aaaaaaaaaaaaaaaaaaa1']))
      .toEqual([{ status: 'unverified', unlinked_remaining: 1, completed_at: null }]);
  });

  it('completes an unverified request on replay once the unlinked rows are resolved', async () => {
    const mine = await connect('facebook', 'page', '1007');
    await link(A, [mine]);
    const unlinked = await connect('facebook', 'page', '1008');
    expect(await deletePerson(A, 'ccccccccccccccccccc1')).toEqual({ status: 'unverified', held: true });
    // Still unresolved: a replay stays unverified and keeps what it already recorded.
    expect(await deletePerson(A, 'ccccccccccccccccccc1')).toEqual({ status: 'unverified', held: true });
    // Resolved: the other person reconnects the Page (recording who they are).
    await link('555', [unlinked]);
    expect(await deletePerson(A, 'ccccccccccccccccccc1')).toEqual({ status: 'completed', held: true });
    const [log] = await q<Record<string, unknown>>('select status, held, connections_deleted, unlinked_remaining, completed_at from app_platform_data_deletions where confirmation_code = $1', ['ccccccccccccccccccc1']);
    expect(log).toMatchObject({ status: 'completed', held: true, connections_deleted: 1, unlinked_remaining: 0 });
    expect(log!.completed_at).not.toBeNull();
    // Completed now: a further replay returns it unchanged.
    expect(await deletePerson(A, 'ccccccccccccccccccc1')).toEqual({ status: 'completed', held: true });
    expect(await ids()).toEqual([unlinked]);
  });

  it('counts rows deleted on a later replay of an unverified request', async () => {
    await connect('facebook', 'page', '1009');
    expect(await deletePerson(A, 'ddddddddddddddddddd1')).toEqual({ status: 'unverified', held: false });
    // A then reconnects the unlinked Page, so the replay finds and deletes it.
    const page = (await ids())[0]!;
    await link(A, [page]);
    expect(await deletePerson(A, 'ddddddddddddddddddd1')).toEqual({ status: 'completed', held: true });
    expect(await scalar('select connections_deleted from app_platform_data_deletions where confirmation_code = $1', ['ddddddddddddddddddd1'])).toBe(1);
    expect(await ids()).toEqual([]);
  });

  it("moves a re-stored Page to the newer person, so A's deletion keeps B's live connection", async () => {
    const businessA = await connect('meta', 'business', 'fixture-business-a');
    const pageForA = await connect('facebook', 'page', '1010');
    await link(A, [businessA, pageForA]);
    // B connects the same Page: the upsert keeps the row and replaces its token with B's.
    const businessB = await connect('meta', 'business', 'fixture-business-b');
    const pageForB = await connect('facebook', 'page', '1010');
    expect(pageForB).toBe(pageForA);
    await link(B, [businessB, pageForB]);
    expect(await q('select provider_user_id from app_social_connection_identities where connection_id = $1', [pageForB])).toEqual([{ provider_user_id: B }]);

    expect(await deletePerson(A, 'bbbbbbbbbbbbbbbbbbb1')).toEqual({ status: 'completed', held: true });
    expect(await ids()).toEqual([businessB, pageForB].sort());
    expect(await scalar('select health from app_social_connections where id = $1', [pageForB])).toBe('connected');
    expect(await scalar("select count(*)::int from vault.secrets where name like 'social_connection:' || $1 || ':%'", [pageForB])).toBe(1);
  });
});

describe('admin erase', () => {
  it('erases one connection and the accounts under it, with a log row', async () => {
    const page = await connect('facebook', 'page', '1020');
    await connect('instagram', 'ig_account', '2020', '1020');
    const keep = await connect('facebook', 'page', '1021');
    const result = await erase(page);
    expect(result).toMatchObject({ erased: true });
    const code = result.confirmation_code as string;
    expect(code).toMatch(/^[0-9a-f]{20}$/);
    expect(await ids()).toEqual([keep]);
    expect(await scalar('select count(*)::int from vault.secrets')).toBe(1);
    expect((await q('select * from app_platform_data_deletions where confirmation_code = $1', [code]))[0]).toMatchObject({
      platform: 'facebook', source: 'company_admin', status: 'completed', held: true, connections_deleted: 2,
      requested_by: '00000000-0000-4000-8000-000000000010',
    });
    await expect(erase(page)).rejects.toThrow(/not found/);
  });

  it('refuses Wassel-managed accounts', async () => {
    const managed = await connect('meta', 'ad_account', 'act_1', null, 'wassel_managed');
    expect(await erase(managed)).toEqual({ erased: false, reason: 'wassel_managed' });
    expect(await ids()).toEqual([managed]);
  });

  it('refuses an ad account while campaigns on its platform still hold money, and lists them', async () => {
    const account = await connect('meta', 'ad_account', 'act_2');
    await q("insert into app_ad_holds(platform, campaign_ref, status) values ('meta','camp-b','open'),('meta','camp-a','open'),('meta','camp-old','closed'),('tiktok','camp-t','open')");
    expect(await erase(account)).toEqual({ erased: false, reason: 'running_campaigns', campaigns: ['camp-a', 'camp-b'] });
    expect(await ids()).toEqual([account]);
    await q("update app_ad_holds set status = 'closed' where platform = 'meta'");
    expect(await erase(account)).toMatchObject({ erased: true });
  });

  it('keeps every new function and table away from signed-in people', async () => {
    await db.exec('SET ROLE authenticated');
    try {
      for (const sql of [
        'select * from app_platform_data_deletions',
        'select * from app_social_connection_identities',
        "select public.app_platform_data_deletion_status('0123456789abcdef0123')",
        "select public.app_social_connection_erase('00000000-0000-4000-8000-000000000011', null)",
        "select public.app_social_identity_link('meta', '1', '{}')",
      ]) await expect(q(sql)).rejects.toThrow(/permission denied/);
    } finally {
      await db.exec('RESET ROLE');
    }
  });
});
