// Local PGlite checks for `public.cloud_signup_company_key`, the one door the official WhatsApp
// sign-up exchange (Edge Function `cloud-signup`) uses to read a company's line-service key.
// Supabase's API serves only `public`, so the function cannot call `control_private` itself
// (PostgREST 406, seen on wd-control 2026-11-28). The wrapper must give the service role
// `line_service/<slug>` entries only, and give anon and signed-in callers nothing.
// Synthetic names and values only; no environment files, remote databases or providers.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const MIGRATIONS = fileURLToPath(new URL('../supabase/migrations/', import.meta.url));
const FUNCTION_SOURCE = fileURLToPath(new URL('../supabase/functions/cloud-signup/index.ts', import.meta.url));
const KEY = 'a1'.repeat(32);
// Each refused name has a decoy Vault row of exactly that name, so a loosened pattern (no `^`,
// no `$`, case-insensitive `~*`) would hand the decoy back and fail the test.
const REFUSED = [
  'monitor/synthetic-one', 'monitor_cron_secret', 'line_service', 'line_service/',
  'line_service/Synthetic-One', 'line_service/synthetic-one/extra', 'line_service/-synthetic',
  "line_service/synthetic-one' OR 'x'='x", 'xline_service/synthetic-one', 'line_service/synthetic-one\n',
  '\nline_service/synthetic-one', 'line_service/synthetic-one\rx', 'LINE_SERVICE/synthetic-one',
];

const db = new PGlite();

async function keyAs(role, name) {
  await db.exec('RESET ROLE');
  await db.exec(`SET ROLE ${role}`);
  try {
    const { rows } = await db.query('SELECT public.cloud_signup_company_key($1) AS value', [name]);
    return rows[0].value;
  } finally {
    await db.exec('RESET ROLE');
  }
}

async function refusal(promise) {
  try {
    await promise;
    return null;
  } catch (error) {
    return { code: error.code, message: String(error.message) };
  }
}

beforeAll(async () => {
  await db.exec(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE ROLE service_role;
    CREATE SCHEMA storage;
    CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    CREATE TABLE storage.objects(id uuid DEFAULT gen_random_uuid(),bucket_id text,name text);
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
    GRANT USAGE ON SCHEMA storage TO authenticated,anon,service_role;
    GRANT SELECT ON storage.objects TO authenticated;
    CREATE SCHEMA auth;
    CREATE TABLE auth.users(id uuid PRIMARY KEY);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
      $$ SELECT nullif(current_setting('test.auth_uid', true), '')::uuid $$;
    GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;
    CREATE SCHEMA vault;
    CREATE TABLE vault.decrypted_secrets(id uuid DEFAULT gen_random_uuid() PRIMARY KEY, name text UNIQUE, decrypted_secret text);
    -- Supabase's own default: every new function in public is executable by anon, authenticated
    -- and service_role unless its migration revokes that.
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;
  `);
  for (const file of readdirSync(MIGRATIONS).filter((name) => name.endsWith('.sql')).sort()) {
    await db.exec(readFileSync(`${MIGRATIONS}${file}`, 'utf8'));
  }
  await db.query('INSERT INTO vault.decrypted_secrets(name, decrypted_secret) VALUES ($1, $2)', ['line_service/synthetic-one', KEY]);
  for (const name of REFUSED) {
    await db.query('INSERT INTO vault.decrypted_secrets(name, decrypted_secret) VALUES ($1, $2)', [name, `decoy for ${JSON.stringify(name)}`]);
  }
}, 30_000);

afterAll(async () => {
  await db.close();
});

describe('cloud_signup_company_key', () => {
  it("gives the service role a company's line-service key", async () => {
    expect(await keyAs('service_role', 'line_service/synthetic-one')).toBe(KEY);
  });

  it('gives nothing for a company without a key', async () => {
    expect(await keyAs('service_role', 'line_service/synthetic-two')).toBeNull();
  });

  it('never reads another Vault entry, even for the service role, though each one exists', async () => {
    for (const name of REFUSED) expect(await keyAs('service_role', name), JSON.stringify(name)).toBeNull();
    expect(await keyAs('service_role', null)).toBeNull();
  });

  it("refuses anon and signed-in callers at the function's own grant (SQLSTATE 42501)", async () => {
    for (const role of ['anon', 'authenticated']) {
      const refused = await refusal(keyAs(role, 'line_service/synthetic-one'));
      expect(refused?.code, role).toBe('42501');
      // The function's grant must refuse, not merely the control_private schema behind it.
      expect(refused?.message, role).toContain('function cloud_signup_company_key');
    }
  });

  it("lives in public, runs with the caller's rights, and only the service role may execute it", async () => {
    const { rows } = await db.query(`SELECT n.nspname AS schema, p.prosecdef AS definer, p.proacl::text AS acl,
        has_function_privilege('service_role', p.oid, 'EXECUTE') AS service,
        has_function_privilege('authenticated', p.oid, 'EXECUTE') AS signed_in,
        has_function_privilege('anon', p.oid, 'EXECUTE') AS anon
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE p.proname = 'cloud_signup_company_key'`);
    // No PUBLIC entry (`=X/...`), no anon or authenticated entry: the owner and service_role only.
    expect(rows).toEqual([{
      schema: 'public', definer: false, acl: '{postgres=X/postgres,service_role=X/postgres}',
      service: true, signed_in: false, anon: false,
    }]);
  });

  it('is what the exchange service calls, never control_private through the API', () => {
    const source = readFileSync(FUNCTION_SOURCE, 'utf8');
    expect(source).toContain("db.rpc('cloud_signup_company_key', { p_name: name })");
    expect(source).not.toMatch(/\.schema\(\s*['"]control_private['"]\s*\)/);
  });
});
