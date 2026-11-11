/**
 * Export and restore (lib/backup.mjs) on a throwaway PGlite database standing in for a company:
 * every table and the file list come back with the same counts, keys hold, more rows than one page
 * travel intact, types the local database lacks come back as text, and a damaged or partial export
 * is caught.
 */
import { PGlite } from '@electric-sql/pglite';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// Each test boots or reads a throwaway database, which takes far longer than the default five seconds on a busy machine.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });
import { readOnly } from './lib/apply.mjs';
import { exportCompany, restoreAndCompare } from './lib/backup.mjs';

let source;
let read;
const dirs = [];
const fresh = () => { const dir = mkdtempSync(join(tmpdir(), 'fleet-backup-')); dirs.push(dir); return dir; };

beforeAll(async () => {
  source = new PGlite();
  await source.exec(`
    CREATE SCHEMA app_private; CREATE SCHEMA fleet; CREATE SCHEMA storage; CREATE SCHEMA auth;
    CREATE TYPE public.origin AS ENUM ('model', 'gold');
    CREATE TABLE public.records(id uuid PRIMARY KEY, data jsonb NOT NULL, tags text[], origin public.origin, price numeric(16,2), at timestamptz NOT NULL DEFAULT now());
    CREATE TABLE public.role_permissions(role_id uuid, permission_key text, scope text NOT NULL, PRIMARY KEY (role_id, permission_key));
    CREATE TABLE public.no_key(x int, label text);
    CREATE TABLE app_private.state(key text PRIMARY KEY, value jsonb);
    CREATE TABLE fleet.applied(file text PRIMARY KEY, sha256 text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now());
    CREATE TABLE fleet.payload_leftover(part int PRIMARY KEY, fragment text);
    CREATE TABLE storage.objects(id uuid DEFAULT gen_random_uuid(), bucket_id text, name text, metadata jsonb, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now());
    CREATE TABLE auth.users(id uuid PRIMARY KEY);
    INSERT INTO public.records SELECT gen_random_uuid(), jsonb_build_object('n', g, 'name', 'سجل ' || g), ARRAY['a', 'b''c'], CASE WHEN g % 2 = 0 THEN 'gold' END::public.origin, g * 1.25, now() - g * interval '1 minute'
      FROM generate_series(1, 1234) g;
    INSERT INTO public.role_permissions SELECT gen_random_uuid(), 'k' || g, 'own' FROM generate_series(1, 700) g;
    INSERT INTO public.no_key VALUES (1, 'one'), (1, 'one'), (NULL, NULL);
    INSERT INTO app_private.state VALUES ('capture', '{"enabled": true}');
    INSERT INTO fleet.applied(file, sha256) VALUES ('20261005154631_foundation_01.sql', repeat('a', 64));
    INSERT INTO storage.objects(bucket_id, name, metadata) SELECT 'company-files', 'project/' || g || '.pdf', jsonb_build_object('size', g * 100, 'mimetype', 'application/pdf', 'eTag', md5(g::text))
      FROM generate_series(1, 620) g;
    INSERT INTO storage.objects(bucket_id, name, metadata) VALUES ('company-public', 'logo.png', '{"size": 12, "mimetype": "image/png"}');
    INSERT INTO auth.users VALUES (gen_random_uuid()), (gen_random_uuid());`);
  read = readOnly(async (sql) => (await source.exec(sql)).at(-1)?.rows ?? []);
}, 60_000);
afterAll(async () => { await source?.close(); while (dirs.length) rmSync(dirs.pop(), { recursive: true, force: true }); });

describe('export and restore one company', () => {
  it('brings back every table and the file list with the same counts', async () => {
    const dir = fresh();
    const manifest = await exportCompany({ read, out: dir, ref: 'faketest00000000000a' });
    expect(manifest.tables.map((t) => `${t.schema}.${t.name}:${t.rows}`)).toEqual([
      'app_private.state:1', 'fleet.applied:1', 'public.no_key:3', 'public.records:1234', 'public.role_permissions:700',
    ]);
    expect(manifest).toMatchObject({ files: { rows: 621, live: { 'company-files': 620, 'company-public': 1 } }, logins: 2 });
    expect(manifest.counts).toMatchObject({ auth: { users: 2 }, public: { records: 1234 }, storage: { objects: 621 } });
    const report = await restoreAndCompare({ dir, expectedCounts: manifest.counts });
    expect(report).toMatchObject({
      ok: true, failed: [], rows: { exported: 1939, restored: 1939 },
      files: { ok: true, exported: 621, restored: 621 }, counts: { ok: true },
    });
    expect(report.kept_as_text).toEqual(['origin']);
    expect(JSON.parse(readFileSync(join(dir, 'restore-report.json'), 'utf8')).ok).toBe(true);
  });

  it('fails a restore when a recorded schema is missing, including auth', async () => {
    const dir = fresh();
    const manifest = await exportCompany({ read, out: dir, ref: 'faketest00000000000a' });
    const expectedCounts = structuredClone(manifest.counts);
    delete manifest.counts.auth;
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest));
    const report = await restoreAndCompare({ dir, expectedCounts });
    expect(report.ok).toBe(false);
    expect(report.counts.failed).toContainEqual({ schema: 'auth', error: 'missing_schema', ok: false });
  });

  it('keeps values, not only counts: a restored row reads as the exported one', async () => {
    const dir = fresh();
    await exportCompany({ read, out: dir, ref: 'faketest00000000000a' });
    const line = readFileSync(join(dir, 'tables', 'public.records.jsonl'), 'utf8').split('\n')[7];
    const row = JSON.parse(line);
    const local = new PGlite();
    try {
      await local.exec(`CREATE TABLE r(id uuid PRIMARY KEY, data jsonb NOT NULL, tags text[], origin text, price numeric(16,2), at timestamptz NOT NULL)`);
      await local.query('INSERT INTO r SELECT * FROM json_populate_recordset(NULL::r, $1::json)', [`[${line}]`]);
      const [back] = (await local.query('SELECT row_to_json(r) AS j FROM r')).rows;
      expect(back.j).toEqual(row);
      expect(row.tags).toEqual(['a', "b'c"]);
    } finally { await local.close(); }
  });

  it('catches an export that lost a row or was changed after it was written', async () => {
    const dir = fresh();
    await exportCompany({ read, out: dir, ref: 'faketest00000000000a' });
    const path = join(dir, 'tables', 'public.role_permissions.jsonl');
    writeFileSync(path, readFileSync(path, 'utf8').split('\n').slice(1).join('\n'));
    const report = await restoreAndCompare({ dir });
    expect(report.ok).toBe(false);
    expect(report.failed).toEqual([expect.objectContaining({ table: 'public.role_permissions', exported: 700, restored: 699, intact: false })]);
  });

  it('catches a file list that does not match storage', async () => {
    const dir = fresh();
    await exportCompany({ read, out: dir, ref: 'faketest00000000000a' });
    const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
    manifest.files.live['company-files'] = 621;
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest));
    const report = await restoreAndCompare({ dir });
    expect(report.files).toMatchObject({ ok: false, by_bucket: [{ bucket: 'company-files', live: 621, restored: 620 }, { bucket: 'company-public', live: 1, restored: 1 }] });
  });

  it('only reads the company: nothing is written to it', async () => {
    const before = (await source.query("SELECT count(*)::int AS n FROM pg_stat_user_tables WHERE n_tup_ins + n_tup_upd + n_tup_del > 0 AND relname = 'records'")).rows[0].n;
    await exportCompany({ read, out: fresh(), ref: 'faketest00000000000a' });
    await expect(read('INSERT INTO public.no_key VALUES (2, \'two\')')).rejects.toThrow(/read-only transaction/);
    expect((await source.query("SELECT count(*)::int AS n FROM pg_stat_user_tables WHERE n_tup_ins + n_tup_upd + n_tup_del > 0 AND relname = 'records'")).rows[0].n).toBe(before);
  });
});
