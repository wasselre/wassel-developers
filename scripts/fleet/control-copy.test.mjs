/**
 * The Control copy (control-copy.mjs) on two throwaway PGlite databases standing in for OLD (hosted) and
 * NEW (the Dammam stack), with the same small Control schema, a fake storage and a fake project ref.
 * forward brings only the website's missing rows and files, parents first, never changes a row and moves
 * the number sequences past them; back brings everything newer home in foreign-key order with the
 * sign-ins; both refuse the wrong or the same database before reading anything.
 */
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
  BACK_SKIP, CONTROL_REF, copyControl, insertMissingSql, isNewer, main, parseArgs, planObjects, planRows, readSystemId,
  Refusal, s3Storage, sameDatabase, setSequenceSql, tableShape, topoOrder, updateNewerSql,
} from './control-copy.mjs';
import { sha256, signAwsRequest } from './lib/outsideBackup.mjs';

// Each test boots throwaway databases, which takes far longer than the default five seconds on a busy machine.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const REF = 'fakelocalproject0000';
const BEFORE = '2026-01-10T00:00:00Z';
const SINCE = '2026-02-01T00:00:00Z';
const AFTER = '2026-02-02T00:00:00Z';
const LATER = '2026-02-03T00:00:00Z';
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [U1, U2, U3, I1, I3, M3, J1, J2, J3, UP1, UP2, UP3, UP4, R1, R3, R5, G1, G2, G3, F1, S1, UP9] =
  [1, 2, 3, 11, 13, 23, 31, 32, 33, 41, 42, 43, 44, 51, 53, 55, 61, 62, 63, 71, 72, 49].map(id);

const SCHEMA = `
CREATE SCHEMA fleet; CREATE TABLE fleet.identity (ref text PRIMARY KEY, bound_at timestamptz DEFAULT now());
CREATE SCHEMA auth;
CREATE TABLE auth.users (id uuid PRIMARY KEY, email text, encrypted_password text, email_confirmed_at timestamptz,
  confirmed_at timestamptz GENERATED ALWAYS AS (email_confirmed_at) STORED, created_at timestamptz, updated_at timestamptz);
CREATE TABLE auth.identities (id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE, provider text NOT NULL,
  identity_data jsonb NOT NULL, email text GENERATED ALWAYS AS (lower(identity_data->>'email')) STORED, updated_at timestamptz);
CREATE TABLE auth.mfa_factors (id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE, factor_type text NOT NULL,
  secret text, updated_at timestamptz NOT NULL);
CREATE SCHEMA storage;
CREATE TABLE storage.objects (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id text NOT NULL, name text NOT NULL, metadata jsonb, UNIQUE (bucket_id, name));
CREATE TABLE public.control_settings (key text PRIMARY KEY, value text NOT NULL);
CREATE TABLE public.fleet_operators (user_id uuid PRIMARY KEY REFERENCES auth.users(id), active boolean NOT NULL DEFAULT true);
CREATE TABLE public.fleet_audit (id bigserial PRIMARY KEY, at timestamptz NOT NULL DEFAULT now(), actor text, action text NOT NULL, slug text,
  detail jsonb NOT NULL DEFAULT '{}');
CREATE TABLE public.hq_jobs (id uuid PRIMARY KEY, slug text UNIQUE NOT NULL, version integer NOT NULL DEFAULT 1, updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.hq_job_uploads (id uuid PRIMARY KEY, job_id uuid NOT NULL REFERENCES public.hq_jobs, fingerprint text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.hq_applications (id uuid PRIMARY KEY REFERENCES public.hq_job_uploads(id), job_id uuid NOT NULL REFERENCES public.hq_jobs,
  number bigint GENERATED ALWAYS AS IDENTITY UNIQUE, name text NOT NULL, files jsonb NOT NULL DEFAULT '[]', status text NOT NULL DEFAULT 'new',
  version integer NOT NULL DEFAULT 1, updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.hq_website_requests (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), number bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  received_at timestamptz NOT NULL DEFAULT now(), name text NOT NULL, contact_via text[] NOT NULL DEFAULT '{}', status text NOT NULL DEFAULT 'new',
  handled_by uuid REFERENCES public.fleet_operators(user_id), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.hq_dev_goals (id uuid PRIMARY KEY, title text NOT NULL, owner_id uuid REFERENCES public.fleet_operators(user_id),
  version integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.hq_dev_goal_updates (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, goal_id uuid NOT NULL REFERENCES public.hq_dev_goals(id),
  body text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.hq_dev_flows (id uuid PRIMARY KEY, title text NOT NULL, start_step uuid, updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.hq_dev_steps (id uuid PRIMARY KEY, flow_id uuid NOT NULL REFERENCES public.hq_dev_flows(id), version integer NOT NULL DEFAULT 1);
ALTER TABLE public.hq_dev_flows ADD CONSTRAINT hq_dev_flows_start FOREIGN KEY (start_step) REFERENCES public.hq_dev_steps(id);
CREATE TABLE public.hq_dev_notes (body text);`;

// Both databases as they were at the cutover.
const COMMON = `
INSERT INTO fleet.identity(ref) VALUES ('${REF}');
INSERT INTO auth.users (id, email, encrypted_password, email_confirmed_at, created_at, updated_at) VALUES
  ('${U1}', 'one@example.invalid', 'hash-u1-old', '${BEFORE}', '${BEFORE}', '${BEFORE}'),
  ('${U2}', 'two@example.invalid', 'hash-u2', '${BEFORE}', '${BEFORE}', '${BEFORE}');
INSERT INTO auth.identities (id, user_id, provider, identity_data, updated_at) VALUES ('${I1}', '${U1}', 'email', '{"email": "one@example.invalid"}', '${BEFORE}');
INSERT INTO public.fleet_operators (user_id) VALUES ('${U1}'), ('${U2}');
INSERT INTO public.control_settings VALUES ('monitor_schedule', 'on');
INSERT INTO public.fleet_audit (at, actor, action) VALUES ('${BEFORE}', '${U1}', 'hq_job_saved'), ('${BEFORE}', 'website', 'website_request_received');
INSERT INTO public.hq_jobs (id, slug, updated_at) VALUES ('${J1}', 'job-one', '${BEFORE}');
INSERT INTO public.hq_job_uploads (id, job_id, fingerprint, created_at) VALUES ('${UP1}', '${J1}', 'f1', '${BEFORE}');
INSERT INTO public.hq_applications (id, job_id, name, files, updated_at) VALUES ('${UP1}', '${J1}', 'Applicant One', '[{"path": "${UP1}/L1/cv.pdf"}]', '${BEFORE}');
INSERT INTO public.hq_website_requests (id, name, contact_via, received_at, updated_at) VALUES
  ('${R1}', 'Visitor One', '{email}', '${BEFORE}', '${BEFORE}'), ('${R3}', 'Visitor Three', '{}', '${BEFORE}', '${BEFORE}');
INSERT INTO public.hq_dev_goals (id, title, owner_id, version, created_at, updated_at) VALUES
  ('${G1}', 'Goal one', '${U1}', 2, '${BEFORE}', '${BEFORE}'), ('${G2}', 'Goal two', '${U1}', 3, '${BEFORE}', '${BEFORE}');
INSERT INTO storage.objects (bucket_id, name, metadata) VALUES ('hq-applications', '${UP1}/L1/cv.pdf', '{"mimetype": "application/pdf", "size": 3}');`;

// What the website (and one late change) wrote into OLD after the cutover.
const OLD_AFTER = `
INSERT INTO public.hq_jobs (id, slug, updated_at) VALUES ('${J2}', 'job-two', '${BEFORE}');
INSERT INTO public.hq_job_uploads (id, job_id, fingerprint, created_at) VALUES ('${UP2}', '${J1}', 'f2', '${AFTER}'), ('${UP3}', '${J1}', 'f3', '${AFTER}');
INSERT INTO public.hq_applications (id, job_id, name, files, updated_at) VALUES ('${UP2}', '${J1}', 'Applicant Two', '[{"path": "${UP2}/L2/cv.pdf"}]', '${AFTER}');
INSERT INTO public.hq_website_requests (id, name, received_at, updated_at) VALUES ('${R5}', 'Visitor Five', '${AFTER}', '${AFTER}');
INSERT INTO public.fleet_audit (at, actor, action, detail) VALUES ('${AFTER}', 'website', 'website_request_received', '{"number": 3}');
UPDATE auth.users SET email = 'two-old@example.invalid', updated_at = '${LATER}' WHERE id = '${U2}';
UPDATE public.hq_dev_goals SET version = 4, title = 'Goal two, OLD side' WHERE id = '${G2}';
INSERT INTO storage.objects (bucket_id, name, metadata) VALUES
  ('hq-applications', '${UP2}/L2/cv.pdf', '{"mimetype": "application/pdf", "size": 4}'),
  ('hq-applications', '${UP2}/L2/voice.ogg', '{"mimetype": "audio/ogg", "size": 6, "cacheControl": "max-age=0"}'),
  ('hq-applications', '${UP3}/L3/cv.pdf', '{"mimetype": "application/pdf", "size": 5}'),
  ('hq-dev', 'up/${U1}/old.txt', '{"mimetype": "text/plain", "size": 2}');`;

// What HQ did on NEW after the cutover.
const NEW_AFTER = `
UPDATE public.hq_applications SET status = 'reviewing', version = 2, updated_at = '${AFTER}' WHERE id = '${UP1}';
DELETE FROM public.hq_website_requests WHERE id = '${R3}';
INSERT INTO public.fleet_audit (at, actor, action, detail) VALUES ('${AFTER}', '${U1}', 'website_request_deleted', '{"number": 2}'),
  ('${AFTER}', '${U1}', 'hq_application_updated', '{}');
UPDATE public.hq_website_requests SET status = 'contacted', handled_by = '${U1}', updated_at = '${AFTER}' WHERE id = '${R1}';
UPDATE auth.users SET encrypted_password = 'hash-u1-new', updated_at = '${AFTER}' WHERE id = '${U1}';
UPDATE auth.users SET email = 'two-new@example.invalid', updated_at = '${AFTER}' WHERE id = '${U2}';
INSERT INTO auth.users (id, email, encrypted_password, created_at, updated_at) VALUES ('${U3}', 'three@example.invalid', 'hash-u3-secret', '${AFTER}', '${AFTER}');
INSERT INTO auth.identities (id, user_id, provider, identity_data, updated_at) VALUES ('${I3}', '${U3}', 'email', '{"email": "Three@Example.invalid"}', '${AFTER}');
INSERT INTO auth.mfa_factors (id, user_id, factor_type, secret, updated_at) VALUES ('${M3}', '${U3}', 'totp', 'totp-secret-u3', '${AFTER}');
INSERT INTO public.fleet_operators (user_id) VALUES ('${U3}');
UPDATE public.hq_dev_goals SET version = 3, title = 'Goal one, NEW side', updated_at = '${AFTER}' WHERE id = '${G1}';
UPDATE public.hq_dev_goals SET title = 'Goal two, NEW side', updated_at = '${AFTER}' WHERE id = '${G2}';
INSERT INTO public.hq_dev_goals (id, title, owner_id, created_at, updated_at) VALUES ('${G3}', 'Goal three', '${U3}', '${AFTER}', '${AFTER}');
INSERT INTO public.hq_dev_goal_updates (id, goal_id, body) OVERRIDING SYSTEM VALUE VALUES (10, '${G3}', 'First update');
SELECT setval(pg_get_serial_sequence('public.hq_dev_goal_updates', 'id'), 10);
INSERT INTO public.hq_dev_flows (id, title, updated_at) VALUES ('${F1}', 'Flow one', '${AFTER}');
INSERT INTO public.hq_dev_steps (id, flow_id) VALUES ('${S1}', '${F1}');
UPDATE public.hq_dev_flows SET start_step = '${S1}' WHERE id = '${F1}';
INSERT INTO public.hq_dev_notes VALUES ('no key here');
INSERT INTO public.control_settings VALUES ('own_stack', 'on');
INSERT INTO storage.objects (bucket_id, name, metadata) VALUES ('hq-dev', 'up/${U3}/note.txt', '{"mimetype": "text/plain", "size": 5}');`;

async function fixture() {
  const old = new PGlite();
  const neu = new PGlite();
  for (const [db, after] of [[old, OLD_AFTER], [neu, NEW_AFTER]]) await db.exec(`${SCHEMA}\n${COMMON}\n${after}`);
  return { old, neu };
}

/** A fake storage side: bytes in a map; an upload also lists the object in that database's storage.objects. */
function fakeStorage(db, files = new Map()) {
  const calls = [];
  return {
    files, calls,
    async download(bucket, name) {
      calls.push(['get', bucket, name]);
      if (!files.has(`${bucket}/${name}`)) throw new Error(`no ${bucket}/${name}`);
      return files.get(`${bucket}/${name}`);
    },
    async upload(bucket, name, bytes, { contentType, cacheControl }) {
      calls.push(['put', bucket, name, contentType, cacheControl]);
      files.set(`${bucket}/${name}`, bytes);
      await db.query('INSERT INTO storage.objects (bucket_id, name, metadata) VALUES ($1, $2, $3::text::jsonb)',
        [bucket, name, JSON.stringify({ mimetype: contentType, size: bytes.length })]);
    },
  };
}

const oldFiles = () => new Map([
  [`hq-applications/${UP1}/L1/cv.pdf`, Buffer.from('one')], [`hq-applications/${UP2}/L2/cv.pdf`, Buffer.from('two!')],
  [`hq-applications/${UP2}/L2/voice.ogg`, Buffer.from('voice!')], [`hq-applications/${UP3}/L3/cv.pdf`, Buffer.from('three')],
  [`hq-dev/up/${U1}/old.txt`, Buffer.from('hi')],
]);
const newFiles = () => new Map([[`hq-applications/${UP1}/L1/cv.pdf`, Buffer.from('one')], [`hq-dev/up/${U3}/note.txt`, Buffer.from('note!')]]);

/** Records every statement a database receives. */
const recorded = (db, log) => ({ query: (text, params) => { log.push(text); return db.query(text, params); } });
const all = async (db, sql) => (await db.query(sql)).rows;
const snapshot = async (db) => all(db, `SELECT
  (SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM public.hq_job_uploads t) AS uploads,
  (SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM public.hq_applications t) AS applications,
  (SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM public.hq_website_requests t) AS requests,
  (SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM public.fleet_audit t) AS audit,
  (SELECT jsonb_agg(name ORDER BY name) FROM storage.objects) AS objects`);

describe('the pure parts', () => {
  it('orders tables parents first, by name, and breaks a cycle in name order, saying where', () => {
    const edges = [
      { child: 'b_child', parent: 'a_parent', name: 'b_a' }, { child: 'c_grand', parent: 'b_child', name: 'c_b' },
      { child: 'x_flows', parent: 'y_steps', name: 'x_y' }, { child: 'y_steps', parent: 'x_flows', name: 'y_x' },
      { child: 'z_tree', parent: 'z_tree', name: 'self' }, { child: 'a_parent', parent: 'auth_users_elsewhere', name: 'outside' },
      { child: 'w_after_cycle', parent: 'y_steps', name: 'w_y' },
    ];
    const tables = ['z_tree', 'y_steps', 'x_flows', 'w_after_cycle', 'c_grand', 'b_child', 'a_parent'];
    const { order, cycles } = topoOrder(tables, edges);
    expect(order).toEqual(['a_parent', 'b_child', 'c_grand', 'x_flows', 'y_steps', 'w_after_cycle', 'z_tree']);
    expect(cycles).toEqual([{ table: 'x_flows', before: 'y_steps', constraint: 'x_y' }]);
    expect(topoOrder([...tables].reverse(), [...edges].reverse())).toEqual({ order, cycles });
  });

  it('calls a row newer only by a strictly larger stamp, and never without one', () => {
    expect(isNewer('3', '2')).toBe(true);
    expect(isNewer('2', '2')).toBe(false);
    expect(isNewer('9007199254740993', '9007199254740992')).toBe(true);
    expect(isNewer(null, '1')).toBe(false);
    expect(isNewer('1', null)).toBe(false);
  });

  it('plans inserts for missing rows, updates only for newer ones, and counts the rest', () => {
    const source = [{ key: 'a', hash: '1', stamp: '1' }, { key: 'b', hash: '2', stamp: '5' }, { key: 'c', hash: '3', stamp: '1' }, { key: 'd', hash: '4', stamp: '1' }];
    const target = [{ key: 'b', hash: 'x', stamp: '4' }, { key: 'c', hash: 'y', stamp: '2' }, { key: 'd', hash: '4', stamp: '1' }];
    expect(planRows(source, target, { updates: true })).toEqual({ insert: ['a'], update: ['b'], differ: 1, same: 1 });
    expect(planRows(source, target)).toEqual({ insert: ['a'], update: [], differ: 2, same: 1 });
    expect(planObjects([{ name: 'p/1' }, { name: 'p/2' }, { name: 'q/3' }], [{ name: 'p/1' }], (o) => o.name.startsWith('p/'))).toEqual([{ name: 'p/2' }]);
  });

  it('builds an anti-join insert that keeps identity values, a guarded update and a forward-only setval', () => {
    const shape = { schema: 'public', table: 'hq_applications', key: ['id'], columns: ['id', 'number', 'name'], updatable: ['name'], rule: 'version' };
    const insert = insertMissingSql(shape);
    expect(insert).toContain('INSERT INTO "public"."hq_applications" ("id", "number", "name") OVERRIDING SYSTEM VALUE');
    expect(insert).toContain('WHERE NOT EXISTS (SELECT 1 FROM "public"."hq_applications" AS copy_have WHERE copy_have."id" = copy_src."id")');
    expect(insert).toContain('ON CONFLICT ("id") DO NOTHING');
    expect(updateNewerSql(shape)).toContain('AND copy_src."version" > copy_dst."version"');
    expect(updateNewerSql({ ...shape, rule: null })).toBeNull();
    expect(setSequenceSql({ schema: 'public', table: 'hq_applications', column: 'number' })).toMatch(/greatest\(\$2::text::bigint, coalesce\(pg_sequence_last_value/);
  });

  it('refuses a table whose target would lose a column, and leaves generated and identity columns alone', () => {
    const column = (name, extra = {}) => ({ name, type: 'text', generated: false, identity: '', sequence: null, ...extra });
    const source = { schema: 'public', name: 't', key: ['id'], columns: [column('id'), column('n', { type: 'bigint', identity: 'a', sequence: 'public.t_n_seq' }), column('g', { generated: true }), column('extra')] };
    const target = { ...source, columns: source.columns.filter((c) => c.name !== 'extra') };
    expect(tableShape(source, target).drift).toMatch(/extra not on the target/);
    expect(tableShape(target, target)).toMatchObject({ columns: ['id', 'n'], updatable: [], sequences: [{ column: 'n', sequence: 'public.t_n_seq' }] });
    expect(tableShape({ ...target, key: [] }, target)).toMatchObject({ skip: 'no primary key' });
  });

  it('reads its arguments strictly', () => {
    expect(parseArgs(['forward', '--since', SINCE, '--apply'], REF)).toMatchObject({ mode: 'forward', apply: true, since: SINCE });
    expect(() => parseArgs(['forward'], REF)).toThrow(/--since/);
    expect(() => parseArgs(['forward', '--since', '2026-02-01 00:00'], REF)).toThrow(/--since/);
    expect(() => parseArgs(['back', '--apply'], REF)).toThrow(/--confirm-old/);
    expect(() => parseArgs(['back', '--apply', '--confirm-old', 'fakeotherproject0000'], REF)).toThrow(/--confirm-old/);
    expect(parseArgs(['back', '--apply', '--confirm-old', REF], REF)).toMatchObject({ mode: 'back', apply: true });
    expect(() => parseArgs(['sideways'], REF)).toThrow();
  });

  it('expects the Control ref that scripts/jobs/review-binding.json names', () => {
    expect(CONTROL_REF).toBe(JSON.parse(readFileSync(new URL('../jobs/review-binding.json', import.meta.url), 'utf8')).ref);
    expect(Object.keys(BACK_SKIP)).toEqual(['control_settings']);
  });
});

describe('forward: OLD to NEW', () => {
  it('plans without writing anything in a dry run', async () => {
    const { old, neu } = await fixture();
    const before = await snapshot(neu);
    const storage = { old: fakeStorage(old, oldFiles()), new: fakeStorage(neu, newFiles()) };
    const report = await copyControl({ mode: 'forward', since: SINCE, oldDb: old, newDb: neu, ref: REF });
    expect(report).toMatchObject({ result: 'dry-run', apply: false, files: [{ bucket: 'hq-applications', copy: 2, bytes: 10 }] });
    expect(report.tables.map((t) => [t.table, t.insert])).toEqual([['public.hq_job_uploads', 1], ['public.hq_applications', 1], ['public.hq_website_requests', 1]]);
    expect(await snapshot(neu)).toEqual(before);
    expect(storage.old.calls).toEqual([]);
    expect(await all(neu, "SELECT pg_sequence_last_value('public.hq_applications_number_seq')::text AS last")).toEqual([{ last: '1' }]);
  });

  it('copies only missing website rows and their files, parents first, never updating, and moves the numbers on', async () => {
    const { old, neu } = await fixture();
    const log = [];
    const storage = { old: fakeStorage(old, oldFiles()), new: fakeStorage(neu, newFiles()) };
    const report = await copyControl({ mode: 'forward', apply: true, since: SINCE, oldDb: old, newDb: recorded(neu, log), storage, ref: REF });
    expect(report.result).toBe('applied');
    expect(report.tables).toEqual([
      { table: 'public.hq_job_uploads', insert: 1, update: 0, differ: 0, notCopied: { noApplication: 1, jobNotOnNew: 0 }, inserted: 1, updated: 0 },
      { table: 'public.hq_applications', insert: 1, update: 0, differ: 1, inserted: 1, updated: 0 },
      { table: 'public.hq_website_requests', insert: 1, update: 0, differ: 1, notCopied: { deletedOnNew: 1 }, inserted: 1, updated: 0 },
    ]);
    expect(report.files).toEqual([{ bucket: 'hq-applications', copy: 2, bytes: 10, copied: 2 }]);
    expect(report.sequences).toEqual([{ column: 'public.hq_applications.number', value: '2' }, { column: 'public.hq_website_requests.number', value: '3' }]);
    expect(report.alarm).toMatchObject({ found: false, fleetAudit: { count: 0 }, hqDev: [] });

    // The upload row went in before its application.
    const inserts = log.filter((sql) => sql.startsWith('INSERT INTO "public"'));
    expect(inserts.map((sql) => sql.split(' ')[2])).toEqual(['"public"."hq_job_uploads"', '"public"."hq_applications"', '"public"."hq_website_requests"']);
    // The files of the copied application only, with their types; none already there, none of an unfinished upload.
    expect(storage.new.calls.map(([op, bucket, name, type, cache]) => [op, bucket, name, type, cache])).toEqual([
      ['put', 'hq-applications', `${UP2}/L2/cv.pdf`, 'application/pdf', null], ['put', 'hq-applications', `${UP2}/L2/voice.ogg`, 'audio/ogg', 'max-age=0'],
    ]);
    // Rows as on OLD, numbers included; the application HQ changed on NEW kept NEW's state; no job, no audit row, no deleted request came over.
    expect(await all(neu, 'SELECT id::text, number::text, status, version FROM public.hq_applications ORDER BY number')).toEqual([
      { id: UP1, number: '1', status: 'reviewing', version: 2 }, { id: UP2, number: '2', status: 'new', version: 1 },
    ]);
    expect(await all(neu, 'SELECT id::text FROM public.hq_job_uploads ORDER BY id')).toEqual([{ id: UP1 }, { id: UP2 }]);
    expect(await all(neu, 'SELECT id::text, number::text, status FROM public.hq_website_requests ORDER BY number')).toEqual([
      { id: R1, number: '1', status: 'contacted' }, { id: R5, number: '3', status: 'new' },
    ]);
    expect(await all(neu, 'SELECT slug FROM public.hq_jobs')).toEqual([{ slug: 'job-one' }]);
    expect(await all(neu, 'SELECT count(*)::int AS n FROM public.fleet_audit')).toEqual([{ n: 4 }]);
    // A plain insert on NEW afterwards takes the next number, not a copied one.
    await neu.exec(`INSERT INTO public.hq_job_uploads (id, job_id, fingerprint) VALUES ('${UP9}', '${J1}', 'f9');
      INSERT INTO public.hq_applications (id, job_id, name) VALUES ('${UP9}', '${J1}', 'Applicant Nine');
      INSERT INTO public.hq_website_requests (name) VALUES ('Visitor Next');`);
    expect(await all(neu, `SELECT number::text FROM public.hq_applications WHERE id = '${UP9}'`)).toEqual([{ number: '3' }]);
    expect(await all(neu, "SELECT number::text FROM public.hq_website_requests WHERE name = 'Visitor Next'")).toEqual([{ number: '4' }]);

    // A second run finds nothing left to copy.
    const again = await copyControl({ mode: 'forward', apply: true, since: SINCE, oldDb: old, newDb: neu, storage, ref: REF });
    expect(again.tables.map((t) => t.inserted)).toEqual([0, 0, 0]);
    expect(again.files).toEqual([{ bucket: 'hq-applications', copy: 0, bytes: 0, copied: 0 }]);
  });

  it('sounds the alarm for an audit row not written by the website, and for new hq_dev work on OLD', async () => {
    const { old, neu } = await fixture();
    await old.exec(`INSERT INTO public.fleet_audit (at, actor, action) VALUES ('${AFTER}', '${U1}', 'hq_job_saved'), ('${BEFORE}', '${U2}', 'hq_job_saved');`);
    let report = await copyControl({ mode: 'forward', since: SINCE, oldDb: old, newDb: neu, ref: REF });
    expect(report.alarm).toMatchObject({ found: true, fleetAudit: { count: 1, rows: [{ actor: U1, action: 'hq_job_saved', at: '2026-02-02 00:00:00+00' }] }, hqDev: [] });

    const fresh = await fixture();
    await fresh.old.exec(`INSERT INTO public.hq_dev_goals (id, title, created_at, updated_at) VALUES ('${G3}', 'Made on OLD', '${AFTER}', '${AFTER}');`);
    report = await copyControl({ mode: 'forward', since: SINCE, oldDb: fresh.old, newDb: fresh.neu, ref: REF });
    expect(report.alarm).toMatchObject({ found: true, fleetAudit: { count: 0 }, hqDev: [{ table: 'public.hq_dev_goals', count: 1 }] });
  });

  it('holds back an application whose job is not on NEW, and says so', async () => {
    const { old, neu } = await fixture();
    await old.exec(`INSERT INTO public.hq_jobs (id, slug) VALUES ('${J3}', 'job-three');
      INSERT INTO public.hq_job_uploads (id, job_id, fingerprint, created_at) VALUES ('${UP4}', '${J3}', 'f4', '${AFTER}');
      INSERT INTO public.hq_applications (id, job_id, name, updated_at) VALUES ('${UP4}', '${J3}', 'Applicant Four', '${AFTER}');
      INSERT INTO storage.objects (bucket_id, name, metadata) VALUES ('hq-applications', '${UP4}/L4/cv.pdf', '{"mimetype": "application/pdf", "size": 1}');`);
    const storage = { old: fakeStorage(old, new Map([...oldFiles(), [`hq-applications/${UP4}/L4/cv.pdf`, Buffer.from('4')]])), new: fakeStorage(neu, newFiles()) };
    const report = await copyControl({ mode: 'forward', apply: true, since: SINCE, oldDb: old, newDb: neu, storage, ref: REF });
    expect(report.alarm.waiting).toEqual({ applications: 1, why: 'their job is not on NEW' });
    expect(report.tables[1]).toMatchObject({ insert: 1, notCopied: { jobNotOnNew: 1 } });
    expect(await all(neu, `SELECT count(*)::int AS n FROM public.hq_applications WHERE id = '${UP4}'`)).toEqual([{ n: 0 }]);
    expect(storage.new.calls.some(([, , name]) => name.startsWith(UP4))).toBe(false);
  });
});

describe('back: NEW to OLD', () => {
  it('refuses to write without --confirm-old, before touching either database', async () => {
    const log = [];
    const db = recorded(new PGlite(), log);
    await expect(copyControl({ mode: 'back', apply: true, oldDb: db, newDb: db, storage: { old: {}, new: {} }, ref: REF }))
      .rejects.toThrow(`Writing to OLD needs --apply --confirm-old ${REF}`);
    await expect(copyControl({ mode: 'back', apply: true, confirmOld: 'fakeotherproject0000', oldDb: db, newDb: db, storage: { old: {}, new: {} }, ref: REF }))
      .rejects.toBeInstanceOf(Refusal);
    expect(log).toEqual([]);
  });

  it("reports in a dry run whether OLD lets this role do the way back, and refuses --apply when it doesn't", async () => {
    const { old, neu } = await fixture();
    const dry = await copyControl({ mode: 'back', oldDb: old, newDb: neu, ref: REF });
    expect(dry.capabilities).toEqual({ replica: true, auth: { users: true, identities: true, mfa_factors: true }, ok: true });
    const before = await snapshot(old);
    // A role that may not switch triggers off: the savepoint undoes the failed SET, and nothing is written.
    const strict = { query: (text, params) => (/session_replication_role/.test(text) ? Promise.reject(new Error('permission denied')) : old.query(text, params)) };
    const storage = { old: fakeStorage(old, oldFiles()), new: fakeStorage(neu, newFiles()) };
    await expect(copyControl({ mode: 'back', apply: true, confirmOld: REF, oldDb: strict, newDb: neu, storage, ref: REF })).rejects.toThrow(/does not let this role/);
    expect(await snapshot(old)).toEqual(before);
  });

  it('inserts what OLD lacks in foreign-key order, updates only newer rows, copies the sign-ins and files, and deletes nothing', async () => {
    const { old, neu } = await fixture();
    const storage = { old: fakeStorage(old, oldFiles()), new: fakeStorage(neu, newFiles()) };
    const dry = await copyControl({ mode: 'back', oldDb: old, newDb: neu, ref: REF });
    expect(dry.result).toBe('dry-run');
    const report = await copyControl({ mode: 'back', apply: true, confirmOld: REF, oldDb: old, newDb: neu, storage, ref: REF });
    expect(report.result).toBe('applied');
    expect(report.tables.map((t) => t.table)).toEqual([
      'auth.users', 'auth.identities', 'auth.mfa_factors',
      'public.fleet_audit', 'public.fleet_operators', 'public.hq_dev_flows', 'public.hq_dev_steps', 'public.hq_dev_goals',
      'public.hq_dev_goal_updates', 'public.hq_jobs', 'public.hq_job_uploads', 'public.hq_applications', 'public.hq_website_requests',
    ]);
    const counts = Object.fromEntries(report.tables.map((t) => [t.table, [t.inserted, t.updated, t.differ]]));
    expect(counts).toEqual({
      'auth.users': [1, 1, 1], 'auth.identities': [1, 0, 0], 'auth.mfa_factors': [1, 0, 0],
      'public.fleet_audit': [1, 0, 1], 'public.fleet_operators': [1, 0, 0], 'public.hq_dev_flows': [1, 0, 0], 'public.hq_dev_steps': [1, 0, 0],
      'public.hq_dev_goals': [1, 1, 1], 'public.hq_dev_goal_updates': [1, 0, 0], 'public.hq_jobs': [0, 0, 0], 'public.hq_job_uploads': [0, 0, 0],
      'public.hq_applications': [0, 1, 0], 'public.hq_website_requests': [0, 1, 0],
    });
    expect(report.cycles).toEqual([{ table: 'hq_dev_flows', before: 'hq_dev_steps', constraint: 'hq_dev_flows_start' }]);
    expect(report.skipped).toEqual([
      { table: 'public.control_settings', why: BACK_SKIP.control_settings }, { table: 'public.hq_dev_notes', why: 'no primary key' },
    ]);
    expect(report.files).toEqual([{ bucket: 'hq-dev', copy: 1, bytes: 5, copied: 1 }, { bucket: 'hq-applications', copy: 0, bytes: 0, copied: 0 }]);
    expect(storage.old.files.get(`hq-dev/up/${U3}/note.txt`)).toEqual(Buffer.from('note!'));

    // Sign-ins: the new one with its identity and factor, the newer password, and OLD's own newer change kept.
    expect(await all(old, 'SELECT id::text, email, encrypted_password FROM auth.users ORDER BY id')).toEqual([
      { id: U1, email: 'one@example.invalid', encrypted_password: 'hash-u1-new' },
      { id: U2, email: 'two-old@example.invalid', encrypted_password: 'hash-u2' },
      { id: U3, email: 'three@example.invalid', encrypted_password: 'hash-u3-secret' },
    ]);
    expect(await all(old, `SELECT email FROM auth.identities WHERE id = '${I3}'`)).toEqual([{ email: 'three@example.invalid' }]);
    expect(await all(old, `SELECT secret FROM auth.mfa_factors WHERE id = '${M3}'`)).toEqual([{ secret: 'totp-secret-u3' }]);
    // Newer by version or updated_at wins; an older NEW copy leaves OLD's row; nothing on OLD is deleted.
    expect(await all(old, 'SELECT id::text, title, version FROM public.hq_dev_goals ORDER BY id')).toEqual([
      { id: G1, title: 'Goal one, NEW side', version: 3 }, { id: G2, title: 'Goal two, OLD side', version: 4 }, { id: G3, title: 'Goal three', version: 1 },
    ]);
    expect(await all(old, 'SELECT id::text, number::text, status FROM public.hq_website_requests ORDER BY number')).toEqual([
      { id: R1, number: '1', status: 'contacted' }, { id: R3, number: '2', status: 'new' }, { id: R5, number: '3', status: 'new' },
    ]);
    expect(await all(old, `SELECT status, version FROM public.hq_applications WHERE id = '${UP1}'`)).toEqual([{ status: 'reviewing', version: 2 }]);
    expect(await all(old, 'SELECT slug FROM public.hq_jobs ORDER BY slug')).toEqual([{ slug: 'job-one' }, { slug: 'job-two' }]);
    expect(await all(old, 'SELECT start_step::text FROM public.hq_dev_flows')).toEqual([{ start_step: S1 }]);
    expect(await all(old, 'SELECT key FROM public.control_settings')).toEqual([{ key: 'monitor_schedule' }]);
    expect(await all(old, 'SELECT count(*)::int AS n FROM public.hq_dev_notes')).toEqual([{ n: 0 }]);
    // NEW's audit row 3 collides with the website's row 3 on OLD: kept as OLD's and counted under differ.
    expect(await all(old, 'SELECT id::int, action FROM public.fleet_audit ORDER BY id')).toEqual([
      { id: 1, action: 'hq_job_saved' }, { id: 2, action: 'website_request_received' }, { id: 3, action: 'website_request_received' }, { id: 4, action: 'hq_application_updated' },
    ]);
    // OLD's sequences follow the copied values.
    expect(report.sequences).toEqual([
      { column: 'public.fleet_audit.id', value: '4' }, { column: 'public.hq_dev_goal_updates.id', value: '10' },
      { column: 'public.hq_applications.number', value: '2' }, { column: 'public.hq_website_requests.number', value: '3' },
    ]);
    await old.exec(`INSERT INTO public.hq_dev_goal_updates (goal_id, body) VALUES ('${G3}', 'Written on OLD')`);
    expect(await all(old, "SELECT id::int FROM public.hq_dev_goal_updates WHERE body = 'Written on OLD'")).toEqual([{ id: 11 }]);
    // The summary holds counts, never a sign-in's contents.
    const printed = JSON.stringify(report);
    for (const secret of ['hash-u1-new', 'hash-u3-secret', 'totp-secret-u3', 'three@example.invalid']) expect(printed).not.toContain(secret);
  });
});

describe('refusals before any read', () => {
  const touchedData = (log) => log.filter((sql) => /\b(public|auth|storage)\./.test(sql) || /BEGIN|INSERT|UPDATE/.test(sql));

  it('refuses a database bound to another project', async () => {
    const { old, neu } = await fixture();
    await neu.exec("UPDATE fleet.identity SET ref = 'fakeotherproject0000'");
    const log = [];
    await expect(copyControl({ mode: 'forward', since: SINCE, oldDb: recorded(old, log), newDb: recorded(neu, log), ref: REF }))
      .rejects.toThrow(`NEW: This database is bound to fakeotherproject0000, not ${REF}`);
    expect(touchedData(log)).toEqual([]);
  });

  it('refuses a database with no identity, and the same database twice', async () => {
    const bare = new PGlite();
    await expect(copyControl({ mode: 'forward', since: SINCE, oldDb: bare, newDb: bare, ref: REF })).rejects.toThrow(/OLD: This database is bound to no company/);
    const { old, neu } = await fixture();
    const log = [];
    await expect(copyControl({ mode: 'back', oldDb: recorded(old, log), newDb: recorded(old, log), ref: REF })).rejects.toThrow(/same database/);
    expect(touchedData(log)).toEqual([]);
    // Two connections that report one system identifier are one database too.
    await expect(copyControl({ mode: 'forward', since: SINCE, oldDb: old, newDb: neu, ref: REF, systemIdOf: async () => ({ system: '7', started: null }) }))
      .rejects.toBeInstanceOf(Refusal);
    expect(sameDatabase(await readSystemId(old), await readSystemId(neu))).toBe(false);
    expect(sameDatabase({ system: null, started: '1 postgres' }, { system: '5', started: '1 postgres' })).toBe(true);
  });
});

describe('storage over S3', () => {
  const NOW = new Date('2026-12-03T10:00:00Z');
  const options = { endpoint: 'https://old-storage.example/storage/v1/s3', region: 'ap-south-1', accessKeyId: 'FAKEKEYID', secretAccessKey: 'fake-secret-value', now: () => NOW };

  it('gets and puts objects path style, signed with SigV4, with their content type', async () => {
    const sent = [];
    const fetchImpl = async (url, init) => {
      sent.push({ url: String(url), ...init });
      return init.method === 'GET' ? new Response(Buffer.from('bytes')) : new Response('', { status: 200 });
    };
    const client = s3Storage({ ...options, fetchImpl });
    expect(await client.download('hq-applications', `${UP1}/L1/cv file.pdf`)).toEqual(Buffer.from('bytes'));
    await client.upload('hq-dev', 'up/a/b.txt', Buffer.from('hello'), { contentType: 'text/plain', cacheControl: 'max-age=0' });
    expect(sent.map((r) => [r.method, r.url])).toEqual([
      ['GET', `https://old-storage.example/storage/v1/s3/hq-applications/${UP1}/L1/cv%20file.pdf`],
      ['PUT', 'https://old-storage.example/storage/v1/s3/hq-dev/up/a/b.txt'],
    ]);
    const put = sent[1];
    expect(put.headers).toMatchObject({ 'content-type': 'text/plain', 'cache-control': 'max-age=0', 'x-amz-content-sha256': sha256(Buffer.from('hello')) });
    const expected = signAwsRequest({ method: 'PUT', url: new URL(put.url), region: 'ap-south-1', accessKeyId: 'FAKEKEYID', secretAccessKey: 'fake-secret-value',
      body: Buffer.from('hello'), headers: { 'x-amz-content-sha256': sha256(Buffer.from('hello')), 'content-type': 'text/plain', 'cache-control': 'max-age=0' }, now: NOW });
    expect(put.headers.Authorization).toBe(expected.authorization);
    expect(put.headers.Authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=FAKEKEYID\/20261203\/ap-south-1\/s3\/aws4_request/);
    expect(Buffer.from(put.body)).toEqual(Buffer.from('hello'));
  });

  it('fails without naming a key or signature, and refuses unsafe names and plain http', async () => {
    const client = s3Storage({ ...options, fetchImpl: async () => new Response('<Error>SignatureDoesNotMatch</Error>', { status: 403 }) });
    const failure = await client.download('hq-dev', 'up/a/b.txt').catch((error) => error);
    expect(failure.message).toBe('S3 GET hq-dev/up/a/b.txt failed with status 403.');
    expect(failure.message).not.toMatch(/FAKEKEYID|fake-secret-value|Signature/);
    await expect(client.download('hq-dev', 'up/../other/b.txt')).rejects.toThrow(/not a plain path/);
    await expect(client.download('hq-dev', '/b.txt')).rejects.toThrow(/not a plain path/);
    expect(() => s3Storage({ ...options, endpoint: 'http://old-storage.example/storage/v1/s3' })).toThrow(/HTTPS/);
  });
});

describe('the command', () => {
  const ENV = {
    CONTROL_OLD_DB_URL: 'postgresql://postgres:old-db-password@old-db.example:5432/postgres',
    CONTROL_NEW_DB_URL: 'postgresql://postgres:new-db-password@new-db.example:5432/postgres',
    CONTROL_OLD_S3_ENDPOINT: 'https://old-storage.example/storage/v1/s3', CONTROL_OLD_S3_REGION: 'ap-south-1',
    CONTROL_OLD_S3_KEY_ID: 'OLDKEYID', CONTROL_OLD_S3_SECRET: 'old-s3-secret',
    CONTROL_NEW_S3_ENDPOINT: 'https://new-storage.example/storage/v1/s3', CONTROL_NEW_S3_REGION: 'me-central2',
    CONTROL_NEW_S3_KEY_ID: 'NEWKEYID', CONTROL_NEW_S3_SECRET: 'new-s3-secret',
  };
  const io = () => { const lines = { out: [], error: [] }; return { lines, out: (t) => lines.out.push(t), error: (t) => lines.error.push(t) }; };

  it('runs forward from the environment, prints JSON and exits 3 on an alarm', async () => {
    const { old, neu } = await fixture();
    await old.exec(`INSERT INTO public.fleet_audit (at, actor, action) VALUES ('${AFTER}', '${U1}', 'hq_dev_saved')`);
    const { lines, out, error } = io();
    const storageFor = vi.fn(({ endpoint }) => (endpoint.includes('old') ? fakeStorage(old, oldFiles()) : fakeStorage(neu, newFiles())));
    const code = await main(['forward', '--since', SINCE, '--apply'], {
      env: ENV, ref: REF, out, error, storageFor, disconnect: async () => {},
      connectFn: async (url) => (url === ENV.CONTROL_OLD_DB_URL ? old : neu),
    });
    expect(code).toBe(3);
    expect(JSON.parse(lines.out[0])).toMatchObject({ mode: 'forward', result: 'applied', alarm: { found: true } });
    expect(storageFor.mock.calls.map(([o]) => [o.endpoint, o.region])).toEqual([[ENV.CONTROL_OLD_S3_ENDPOINT, 'ap-south-1'], [ENV.CONTROL_NEW_S3_ENDPOINT, 'me-central2']]);
  });

  it('refuses the way back without the confirmation before connecting, names missing settings, and never prints a secret', async () => {
    const connectFn = vi.fn();
    let run = io();
    expect(await main(['back', '--apply'], { env: ENV, ref: REF, connectFn, out: run.out, error: run.error })).toBe(2);
    expect(run.lines.error.join('\n')).toContain(`--confirm-old ${REF}`);
    expect(connectFn).not.toHaveBeenCalled();

    run = io();
    expect(await main(['back', '--apply', '--confirm-old', REF], { env: { CONTROL_OLD_DB_URL: ENV.CONTROL_OLD_DB_URL }, ref: REF, connectFn, out: run.out, error: run.error })).toBe(2);
    expect(run.lines.error.join('\n')).toMatch(/Missing in the environment: CONTROL_NEW_DB_URL, CONTROL_OLD_S3_ENDPOINT/);
    expect(run.lines.error.join('\n')).not.toContain('old-db-password');

    run = io();
    const failing = async (url) => { throw new Error(`connect ECONNREFUSED ${url} with OLDKEYID and old-s3-secret`); };
    expect(await main(['back', '--apply', '--confirm-old', REF], { env: ENV, ref: REF, connectFn: failing, storageFor: () => ({}), out: run.out, error: run.error, disconnect: async () => {} })).toBe(1);
    const said = run.lines.error.join('\n');
    expect(said).toContain('Could not connect to OLD (CONTROL_OLD_DB_URL)');
    for (const secret of ['old-db-password', 'OLDKEYID', 'old-s3-secret', 'postgresql://']) expect(said).not.toContain(secret);
  });
});
