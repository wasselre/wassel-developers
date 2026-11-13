import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';

// 20261112301300: deleting a Meta person's stored platform data, the deletion log and the admin erase.
// A throwaway PGlite with stand-ins for the access tables and Vault; synthetic data only.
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
CREATE FUNCTION vault.delete_secret(p_name text) RETURNS void LANGUAGE sql AS $$ DELETE FROM vault.secrets WHERE name = p_name $$;
`;

async function connect(platform: string, kind: string, externalId: string, parent: string | null = null): Promise<string> {
  return service(() => scalar<string>(
    'select public.app_social_connection_upsert($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
    [platform, kind, externalId, `Fixture ${externalId}`, ['ads_read'], `fixture-token-${externalId}`, null, parent, 'client_owned', null],
  ));
}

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

afterAll(async () => { await db?.close(); });

describe('platform data deletion migration', () => {
  it('adds the erase permission to the roles that could already manage connections', async () => {
    expect(await scalar("select workspace_kind from app_permission_catalog where key = 'marketing.connections_erase'")).toBe('marketing');
    expect(await scalar("select count(*)::int from app_workspace_role_permissions where permission_key = 'marketing.connections_erase'")).toBe(1);
  });

  it("deletes only that person's connections, their Vault tokens and children, and logs the code without the id", async () => {
    const business = await connect('meta', 'business', 'fixture-business-1');
    const page = await connect('facebook', 'page', '1001');
    const instagram = await connect('instagram', 'ig_account', '2001', '1001');
    const other = await connect('facebook', 'page', '1002');
    await service(() => scalar('select public.app_social_identity_link($1,$2,$3)', ['meta', '218471', [business, page]]));
    await service(() => scalar('select public.app_social_identity_link($1,$2,$3)', ['meta', '555', [other]]));
    expect(await scalar('select count(*)::int from vault.secrets')).toBe(4);

    const status = await service(() => scalar('select public.app_platform_data_delete_person($1,$2,$3,$4)', ['meta', '218471', '7a642750c31ffb0d2b7e', '2010-12-08T19:33:20Z']));
    expect(status).toBe('completed');
    const left = await q<{ id: string }>('select id from app_social_connections order by id');
    expect(left.map(row => row.id)).toEqual([other]);
    expect(await scalar('select count(*)::int from vault.secrets')).toBe(1);
    expect(await scalar("select count(*)::int from app_social_connection_identities where provider_user_id = '218471'")).toBe(0);
    const [log] = await q('select * from app_platform_data_deletions where confirmation_code = $1', ['7a642750c31ffb0d2b7e']);
    expect(log).toMatchObject({ platform: 'meta', source: 'platform_request', status: 'completed', connections_deleted: 3, requested_by: null });
    expect(JSON.stringify(log)).not.toContain('218471');
    expect(instagram).toBeTruthy();
  });

  it('is idempotent on the code, records a code even when nothing was held, and reports status', async () => {
    await connect('facebook', 'page', '1003');
    expect(await service(() => scalar('select public.app_platform_data_delete_person($1,$2,$3,$4)', ['meta', '218471', '7a642750c31ffb0d2b7e', null]))).toBe('completed');
    expect(await scalar('select connections_deleted from app_platform_data_deletions where confirmation_code = $1', ['7a642750c31ffb0d2b7e'])).toBe(3);
    expect(await service(() => scalar('select public.app_platform_data_delete_person($1,$2,$3,$4)', ['meta', '999', '0123456789abcdef0123', null]))).toBe('completed');
    expect(await scalar('select connections_deleted from app_platform_data_deletions where confirmation_code = $1', ['0123456789abcdef0123'])).toBe(0);
    expect(await service(() => scalar('select public.app_platform_data_deletion_status($1)', ['0123456789abcdef0123']))).toBe('completed');
    expect(await service(() => scalar('select public.app_platform_data_deletion_status($1)', ['ffffffffffffffffffff']))).toBeNull();
    await expect(service(() => scalar('select public.app_platform_data_delete_person($1,$2,$3,$4)', ['meta', 'abc', '0123456789abcdef0124', null]))).rejects.toThrow(/Invalid deletion request/);
    await expect(service(() => scalar('select public.app_platform_data_delete_person($1,$2,$3,$4)', ['meta', '1', 'NOT-A-CODE', null]))).rejects.toThrow(/Invalid deletion request/);
  });

  it('lets the admin erase one connection and the accounts under it, with a log row', async () => {
    const page = await connect('facebook', 'page', '1010');
    await connect('instagram', 'ig_account', '2010', '1010');
    const before = await scalar<number>('select count(*)::int from app_social_connections');
    const by = '00000000-0000-4000-8000-000000000010';
    const code = await service(() => scalar<string>('select public.app_social_connection_erase($1,$2)', [page, by]));
    expect(code).toMatch(/^[0-9a-f]{20}$/);
    expect(await scalar('select count(*)::int from app_social_connections')).toBe(before - 2);
    expect(await scalar("select count(*)::int from vault.secrets where name like 'social_connection:' || $1 || ':%'", [page])).toBe(0);
    expect((await q('select * from app_platform_data_deletions where confirmation_code = $1', [code]))[0]).toMatchObject({
      platform: 'facebook', source: 'company_admin', status: 'completed', connections_deleted: 2, requested_by: by,
    });
    await expect(service(() => scalar('select public.app_social_connection_erase($1,$2)', [page, by]))).rejects.toThrow(/not found/);
  });

  it('keeps every new function and table away from signed-in people', async () => {
    await db.exec('SET ROLE authenticated');
    try {
      for (const sql of [
        'select * from app_platform_data_deletions',
        'select * from app_social_connection_identities',
        "select public.app_platform_data_deletion_status('0123456789abcdef0123')",
        "select public.app_social_connection_erase('00000000-0000-4000-8000-000000000011', null)",
      ]) await expect(q(sql)).rejects.toThrow(/permission denied/);
    } finally {
      await db.exec('RESET ROLE');
    }
  });
});
