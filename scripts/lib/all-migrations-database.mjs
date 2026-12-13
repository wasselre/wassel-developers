/**
 * Every migration of the repository, in order, in a throwaway PGlite database: the functions are the ones a company has
 * today, not those of an older partial chain. About 20 seconds. Synthetic data only: no environment files, remote
 * database or provider calls.
 *
 * What PGlite lacks is stood in for: Supabase's own schemas (auth, storage, cron, net, vault, realtime), pgcrypto, and the
 * map types of PostGIS and vector as plain types. Parts of the first migrations that need real map functions cannot load;
 * `failed` names them, and a file outside EXPECTED stops the start, so a new migration is never left out unseen.
 */
import { PGlite } from '@electric-sql/pglite';
import { btree_gin } from '@electric-sql/pglite/contrib/btree_gin';
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp';
import { readFileSync, readdirSync } from 'node:fs';

const EXPECTED = /_(foundation_08|foundation_10|foundation_12|security_boundaries)\.sql$/;

/** Splits SQL into statements: quotes, dollar quotes and comments respected. */
function split(sql) {
  const out = []; let start = 0, i = 0;
  while (i < sql.length) {
    const c = sql[i];
    if (c === "'") { const e = /[eE]$/.test(sql.slice(Math.max(0, i - 1), i)) && !/\w[eE]$/.test(sql.slice(Math.max(0, i - 2), i)); i++; while (i < sql.length) { if (e && sql[i] === '\\') i += 2; else if (sql[i] === "'" && sql[i + 1] === "'") i += 2; else if (sql[i] === "'") break; else i++; } i++; }
    else if (c === '"') { i = sql.indexOf('"', i + 1) + 1 || sql.length; }
    else if (c === '-' && sql[i + 1] === '-') { i = sql.indexOf('\n', i); if (i < 0) i = sql.length; }
    else if (c === '/' && sql[i + 1] === '*') { i = sql.indexOf('*/', i) + 2; }
    else if (c === '$') { const m = /^\$[A-Za-z_]*\$/.exec(sql.slice(i, i + 60)); if (m) { const e = sql.indexOf(m[0], i + m[0].length); i = e < 0 ? sql.length : e + m[0].length; } else i++; }
    else if (c === ';') { out.push(sql.slice(start, i + 1)); i++; start = i; }
    else i++;
  }
  if (sql.slice(start).trim()) out.push(sql.slice(start));
  return out;
}
const STUBS = `
  CREATE TYPE public.geometry AS (t text); CREATE TYPE public.geography AS (t text);
  CREATE TYPE extensions.vector AS (t text);
  CREATE FUNCTION extensions.digest(d text, a text) RETURNS bytea LANGUAGE sql IMMUTABLE AS $$ SELECT sha256(convert_to(d,'UTF8')) $$;
  CREATE FUNCTION extensions.digest(d bytea, a text) RETURNS bytea LANGUAGE sql IMMUTABLE AS $$ SELECT sha256(d) $$;
  CREATE FUNCTION extensions.hmac(d text, k text, a text) RETURNS bytea LANGUAGE sql IMMUTABLE AS $$ SELECT sha256(convert_to(k||d,'UTF8')) $$;
  CREATE FUNCTION extensions.gen_random_bytes(n int) RETURNS bytea LANGUAGE sql AS $$ SELECT substring(sha256(convert_to(random()::text,'UTF8')) from 1 for n) $$;
  CREATE FUNCTION extensions.crypt(p text, s text) RETURNS text LANGUAGE sql AS $$ SELECT md5(p||s) $$;
  CREATE FUNCTION extensions.gen_salt(a text) RETURNS text LANGUAGE sql AS $$ SELECT 'x' $$;
  SET search_path = public, extensions;`;

/** `given`: another database with PGlite's two calls, such as a Postgres on this computer (lib/local-postgres.mjs), for checks with two connections. */
export async function allMigrationsDatabase(given) {
  const db = given ?? new PGlite({ extensions: { btree_gin, btree_gist, pg_trgm, uuid_ossp } });
  await db.exec(`
   CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS; CREATE ROLE supabase_auth_admin; CREATE ROLE supabase_storage_admin; CREATE ROLE supabase_admin; CREATE ROLE authenticator; CREATE ROLE dashboard_user;
   CREATE SCHEMA auth; CREATE SCHEMA storage; CREATE SCHEMA extensions; CREATE SCHEMA vault; CREATE SCHEMA cron; CREATE SCHEMA net; CREATE SCHEMA realtime;
   GRANT USAGE ON SCHEMA public, auth, extensions, storage TO anon, authenticated, service_role;
   CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.auth_uid',true),'')::uuid $$;
   CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('test.role',true),''),'authenticated') $$;
   CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT '{}'::jsonb $$;
   CREATE FUNCTION auth.email() RETURNS text LANGUAGE sql STABLE AS $$ SELECT NULL::text $$;
   CREATE TABLE auth.users(id uuid PRIMARY KEY, email text, raw_user_meta_data jsonb, raw_app_meta_data jsonb, created_at timestamptz DEFAULT now(), last_sign_in_at timestamptz, banned_until timestamptz, encrypted_password text, email_confirmed_at timestamptz, updated_at timestamptz, aud text, role text, instance_id uuid, deleted_at timestamptz);
   CREATE TABLE auth.sessions(id uuid PRIMARY KEY, user_id uuid, created_at timestamptz, updated_at timestamptz, not_after timestamptz);
   CREATE TABLE auth.identities(id uuid, user_id uuid, provider text, provider_id text, identity_data jsonb, created_at timestamptz, updated_at timestamptz, last_sign_in_at timestamptz);
   CREATE TABLE auth.refresh_tokens(id bigint, user_id text, session_id uuid, revoked boolean, token text);
   CREATE TABLE auth.mfa_factors(id uuid, user_id uuid, status text);
   CREATE TABLE storage.buckets(id text PRIMARY KEY, name text, public boolean, file_size_limit bigint, allowed_mime_types text[], owner uuid, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now());
   CREATE TABLE storage.objects(id uuid DEFAULT gen_random_uuid() PRIMARY KEY, bucket_id text, name text, owner uuid, owner_id text, metadata jsonb, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(), last_accessed_at timestamptz, path_tokens text[], version text, user_metadata jsonb);
   ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY; ALTER TABLE storage.buckets ENABLE ROW LEVEL SECURITY;
   CREATE FUNCTION storage.foldername(name text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$ SELECT string_to_array(name,'/') $$;
   CREATE FUNCTION storage.filename(name text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT name $$;
   CREATE FUNCTION storage.extension(name text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT name $$;
   CREATE TABLE cron.job(jobid bigserial PRIMARY KEY, schedule text, command text, jobname text UNIQUE, active boolean DEFAULT true, nodename text, nodeport int, database text, username text);
   CREATE TABLE cron.job_run_details(jobid bigint, runid bigint, status text, return_message text, start_time timestamptz, end_time timestamptz, command text);
   CREATE FUNCTION cron.schedule(n text, s text, c text) RETURNS bigint LANGUAGE sql AS $$ INSERT INTO cron.job(jobname,schedule,command) VALUES(n,s,c) ON CONFLICT (jobname) DO UPDATE SET schedule=excluded.schedule, command=excluded.command RETURNING jobid $$;
   CREATE FUNCTION cron.unschedule(n text) RETURNS boolean LANGUAGE sql AS $$ DELETE FROM cron.job WHERE jobname=n RETURNING true $$;
   CREATE FUNCTION cron.unschedule(n bigint) RETURNS boolean LANGUAGE sql AS $$ DELETE FROM cron.job WHERE jobid=n RETURNING true $$;
   CREATE FUNCTION cron.alter_job(job_id bigint, schedule text DEFAULT NULL, command text DEFAULT NULL, database text DEFAULT NULL, username text DEFAULT NULL, active boolean DEFAULT NULL) RETURNS void LANGUAGE sql AS $$ SELECT $$;
   CREATE FUNCTION net.http_post(url text, body jsonb DEFAULT '{}', params jsonb DEFAULT '{}', headers jsonb DEFAULT '{}', timeout_milliseconds int DEFAULT 1000) RETURNS bigint LANGUAGE sql AS $$ SELECT 1::bigint $$;
   CREATE FUNCTION net.http_get(url text, params jsonb DEFAULT '{}', headers jsonb DEFAULT '{}', timeout_milliseconds int DEFAULT 1000) RETURNS bigint LANGUAGE sql AS $$ SELECT 1::bigint $$;
   CREATE TABLE net._http_response(id bigint, status_code int, content text, created timestamptz, error_msg text);
   CREATE TABLE vault.secrets(id uuid DEFAULT gen_random_uuid(), name text, secret text, description text); CREATE VIEW vault.decrypted_secrets AS SELECT *, secret AS decrypted_secret FROM vault.secrets;
   CREATE TABLE realtime.messages(id uuid, topic text, extension text); CREATE PUBLICATION supabase_realtime;` + STUBS);
  const failed = [];
  for (const name of readdirSync('supabase/migrations').filter((n) => n.endsWith('.sql')).sort()) {
    const sql = readFileSync(`supabase/migrations/${name}`, 'utf8').replace(/\r/g, '').replace(/CREATE EXTENSION[^;]*(pg_cron|pg_net|supabase_vault|pg_stat_statements|pg_graphql|vector|pgmq|wrappers|postgis|pgcrypto|hypopg|index_advisor)[^;]*;/gi, '').replace(/^\\(un)?restrict.*$/gm, '').replace(/\b((?:public|extensions)\.)?"?(geometry|geography|vector)"?\s*\([^)]*\)(?=[\s,)])/gi, '$2');
    await db.exec('SET search_path = public, extensions');
    try { await db.exec(sql); } catch (e) {
      await db.exec('ROLLBACK').catch(() => {}); await db.exec("RESET ROLE; SET search_path = public, extensions; SET check_function_bodies = off").catch(() => {});
      const bad = [];
      for (const one of split(sql)) {
        if (/^\s*(--[^\n]*\n\s*)*(BEGIN|COMMIT|SET LOCAL[^;]*)\s*;\s*$/i.test(one)) continue;
        try { await db.exec(one); } catch (x) { bad.push(x.message.slice(0, 110) + ' << ' + one.replace(/^(\s*--[^\n]*\n)+/, '').replace(/\s+/g, ' ').trim().slice(0, 90)); await db.exec('ROLLBACK').catch(() => {}); }
      }
      await db.exec('SET check_function_bodies = on; RESET ROLE');
      if (bad.length) failed.push({ name, why: `${bad.length} statements: ` + bad.slice(0, 3).join(' ## ') });
    }
  }
  const surprise = failed.filter((f) => !EXPECTED.test(f.name));
  if (surprise.length) throw new Error(`Migrations that did not load: ${surprise.map((f) => `${f.name}: ${f.why.slice(0, 400)}`).join('; ')}`);
  await db.exec('RESET ROLE; SET search_path = public');
  return db;
}
