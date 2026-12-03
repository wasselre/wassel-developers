/**
 * The Control copy (control-copy.mjs) on two throwaway PGlite databases standing in for OLD (hosted) and
 * NEW (the Dammam stack), with the same small Control schema, a fake storage and a fake project ref.
 * back brings NEW's work home in foreign-key order with the sign-ins: newer and unstamped changes, the
 * CARRY columns of tables with no stamp, and every unique index checked (rewritten rows replaced, any other
 * clash blocking --apply before a write); it refuses the wrong or the same database before reading anything.
 * forward was dropped at Switch 1a and is refused.
 */
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
  BACK_SKIP, CONTROL_REF, carrySql, copyControl, deleteRowsSql, insertMissingSql, isNewer, main, MIRROR_DELETES, orderMoves, parseArgs,
  planClashes, planObjects, planRows, readSystemId, REPLACE_ON_CLASH, Refusal, s3Storage, sameDatabase, setSequenceSql, tableShape,
  topoOrder, tuplesSql, updateRowsSql,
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
const [U1, U2, U3, U4, I1, I3, M3, J1, J2, UP1, UP2, UP3, R1, R3, R5, G1, G2, G3, F1, S1, SS1, SS2, ST, T1, SS3, SS4, ST2, SX, K1, K2] =
  [1, 2, 3, 4, 11, 13, 23, 31, 32, 41, 42, 43, 51, 53, 55, 61, 62, 63, 71, 72, 81, 82, 83, 91, 84, 85, 86, 87, 92, 93].map(id);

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
  ('hq-dev', 'up/${U1}/old.txt', '{"mimetype": "text/plain", "size": 2}');
-- The switch lockout (N1a): every operator switched off on OLD.
UPDATE public.fleet_operators SET active = false;`;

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

// The review's cases (reviews/W3-PR31-REVIEW.md): a table HQ rewrites, a partial unique index, a key with no stamp, sign-in emails.
const CLASH_SCHEMA = `
CREATE UNIQUE INDEX users_email_key ON auth.users (email);
CREATE TABLE public.hq_dev_flow_station_steps (id uuid PRIMARY KEY, station_id uuid NOT NULL, step_id uuid NOT NULL, UNIQUE (station_id, step_id));
CREATE TABLE public.fleet_alerts (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, slug text, rule text NOT NULL, level text NOT NULL DEFAULT 'today',
  state text NOT NULL DEFAULT 'open', opened_at timestamptz NOT NULL DEFAULT now(), last_sent_at timestamptz, closed_at timestamptz, detail jsonb NOT NULL DEFAULT '{}');
CREATE UNIQUE INDEX fleet_alerts_one_open ON public.fleet_alerts (COALESCE(slug, '*'), rule) WHERE state = 'open';
CREATE TABLE public.hq_dev_tokens (id uuid PRIMARY KEY, user_id uuid NOT NULL, label text NOT NULL, token_hash text NOT NULL UNIQUE, hint text,
  created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL, last_used_at timestamptz, revoked_at timestamptz);
CREATE TABLE public.hq_dev_flow_stations (id uuid PRIMARY KEY);
CREATE TABLE public.fleet_operator_permissions (user_id uuid NOT NULL REFERENCES public.fleet_operators(user_id), key text NOT NULL, PRIMARY KEY (user_id, key));
CREATE TABLE public.hq_dev_tickets (id uuid PRIMARY KEY, number integer NOT NULL UNIQUE, version integer NOT NULL DEFAULT 1);
INSERT INTO public.hq_dev_flow_stations VALUES ('${ST}'), ('${ST2}');
INSERT INTO public.hq_dev_flow_station_steps VALUES ('${SS1}', '${ST}', '${S1}'), ('${SS3}', '${ST}', '${SX}'), ('${SS4}', '${ST2}', '${SX}');
INSERT INTO public.fleet_operator_permissions VALUES ('${U1}', 'fleet.release'), ('${U2}', 'fleet.release'), ('${U2}', 'hq.dev.use');
INSERT INTO public.hq_dev_tickets (id, number) VALUES ('${K1}', 1), ('${K2}', 2);
INSERT INTO public.fleet_alerts (id, slug, rule, opened_at) OVERRIDING SYSTEM VALUE VALUES (1, 'test', 'health_down', '${BEFORE}');
INSERT INTO public.hq_dev_tokens (id, user_id, label, token_hash, hint, created_at, expires_at) VALUES ('${T1}', '${U1}', 'laptop', 'hash-t1', 'ab12', '${BEFORE}', '2026-06-01T00:00:00Z');`;

// On NEW after the cutover: a station saved (its step row deleted and inserted again), an alert closed and raised again, a key revoked.
const CLASH_NEW_AFTER = `
DELETE FROM public.hq_dev_flow_station_steps WHERE id = '${SS1}';
INSERT INTO public.hq_dev_flow_station_steps VALUES ('${SS2}', '${ST}', '${S1}');
UPDATE public.fleet_alerts SET state = 'closed', closed_at = '${AFTER}' WHERE id = 1;
INSERT INTO public.fleet_alerts (id, slug, rule, opened_at) OVERRIDING SYSTEM VALUE VALUES (2, 'test', 'health_down', '${LATER}');
UPDATE public.hq_dev_tokens SET revoked_at = '${AFTER}', last_used_at = '${AFTER}' WHERE id = '${T1}';
-- The re-review's cases: a station step dropped, a whole station deleted, a permission removed, an operator switched off.
DELETE FROM public.hq_dev_flow_station_steps WHERE id IN ('${SS3}', '${SS4}');
DELETE FROM public.hq_dev_flow_stations WHERE id = '${ST2}';
DELETE FROM public.fleet_operator_permissions WHERE user_id = '${U2}' AND key = 'fleet.release';
UPDATE public.fleet_operators SET active = false WHERE user_id = '${U2}';`;

// The lockout on OLD (N1a): every operator switched off there.
const CLASH_OLD_AFTER = 'UPDATE public.fleet_operators SET active = false;';

async function clashFixture({ newExtra = '' } = {}) {
  const old = new PGlite();
  const neu = new PGlite();
  await old.exec(`${SCHEMA}\n${COMMON}\n${OLD_AFTER}\n${CLASH_SCHEMA}\n${CLASH_OLD_AFTER}`);
  await neu.exec(`${SCHEMA}\n${COMMON}\n${NEW_AFTER}\n${CLASH_SCHEMA}\n${CLASH_NEW_AFTER}\n${newExtra}`);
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

  it('updates newer and unstamped changes, leaves an older NEW copy and unstamped tables alone unless carried, and lists rows only on OLD', () => {
    const source = [
      { key: 'a', hash: '1', stamp: '1' }, { key: 'b', hash: '2', stamp: '5' }, { key: 'c', hash: '3', stamp: '1' },
      { key: 'd', hash: '4', stamp: '1' }, { key: 'e', hash: '5', stamp: '7' },
    ];
    const target = [
      { key: 'b', hash: 'x', stamp: '4' }, { key: 'c', hash: 'y', stamp: '2' }, { key: 'd', hash: '4', stamp: '1' },
      { key: 'e', hash: 'z', stamp: '7' }, { key: 'z', hash: '9', stamp: '1' },
    ];
    expect(planRows(source, target, { rule: 'version' })).toEqual({
      insert: ['a'], update: ['b', 'e'], carry: [], why: { newer: 1, unstamped: 1 }, oldNewer: 1, stamplessDiffer: 0, same: 1, onlyOnTarget: ['z'],
    });
    expect(planRows(source, target)).toMatchObject({ insert: ['a'], update: [], carry: [], stamplessDiffer: 3, oldNewer: 0 });
    // A CARRY table: b differs in carried columns only, c outside them only, e in both. Only b and e are carried; c and e need a look.
    const hashes = { b: ['k1', 'r'], c: ['k', 'r1'], d: ['k', 'r'], e: ['k1', 'r1'] };
    const carrying = (rows, side) => rows.map((row) => ({ ...row, carried_hash: side && hashes[row.key] ? hashes[row.key][0] : 'k', rest_hash: side && hashes[row.key] ? hashes[row.key][1] : 'r' }));
    expect(planRows(carrying(source, true), carrying(target, false), { carry: true })).toMatchObject({ update: [], carry: ['b', 'e'], stamplessDiffer: 2 });
    expect(planObjects([{ name: 'p/1' }, { name: 'p/2' }, { name: 'q/3' }], [{ name: 'p/1' }], (o) => o.name.startsWith('p/'))).toEqual([{ name: 'p/2' }]);
  });

  it('finds unique-index clashes against OLD as it will be, replacing only rows gone on NEW in rewritten tables', () => {
    const t = (key, tuple, hasNull = false) => ({ key, tuple, has_null: hasNull });
    const base = { targetTuples: [t('o1', '["a"]'), t('o2', '["b"]'), t('o3', '["n"]', true)], planned: new Set(['n1', 'o2', 'n2']) };
    // n1 takes o1's values (o1 gone on NEW); o2 is rewritten itself, so its old values free up; NULLs are distinct.
    const sourceTuples = [t('n1', '["a"]'), t('o2', '["c"]'), t('n2', '["n"]', true)];
    expect(planClashes({ ...base, sourceTuples, sourceKeys: new Set(['n1', 'o2', 'n2']), replaceable: true })).toEqual({ replace: ['o1'], blocked: 0, moves: [] });
    expect(planClashes({ ...base, sourceTuples, sourceKeys: new Set(['n1', 'o2', 'n2']), replaceable: false })).toEqual({ replace: [], blocked: 1, moves: [] });
    // o1 still exists on NEW (its NEW copy was not planned): never replaced. Deleted by the plan itself: no clash.
    expect(planClashes({ ...base, sourceTuples, sourceKeys: new Set(['n1', 'o2', 'n2', 'o1']), replaceable: true })).toEqual({ replace: [], blocked: 1, moves: [] });
    expect(planClashes({ ...base, sourceTuples, sourceKeys: new Set(['n1', 'o2', 'n2']), removed: new Set(['o1']) })).toEqual({ replace: [], blocked: 0, moves: [] });
    expect(planClashes({ ...base, sourceTuples: [t('n2', '["n"]', true)], sourceKeys: new Set(['n2']), nullsNotDistinct: true })).toEqual({ replace: [], blocked: 1, moves: [] });
    expect(REPLACE_ON_CLASH).toContain('hq_dev_flow_station_steps');
  });

  it('orders a value moving between two OLD rows (a rename chain) and finds a swap it cannot order', () => {
    const t = (key, tuple) => ({ key, tuple, has_null: false });
    // OLD: A=1, B=2. Chain on NEW: A becomes 3, B takes 1, so A must be written first.
    const chain = planClashes({ targetTuples: [t('A', '[1]'), t('B', '[2]')], sourceTuples: [t('A', '[3]'), t('B', '[1]')], planned: new Set(['A', 'B']), sourceKeys: new Set(['A', 'B']) });
    expect(chain).toEqual({ replace: [], blocked: 0, moves: [{ first: 'A', then: 'B' }] });
    expect(orderMoves(['B', 'A'], chain.moves)).toEqual({ order: ['A', 'B'], cycle: [] });
    // Swap on NEW: A=2, B=1. Each waits for the other.
    const swap = planClashes({ targetTuples: [t('A', '[1]'), t('B', '[2]')], sourceTuples: [t('A', '[2]'), t('B', '[1]')], planned: new Set(['A', 'B']), sourceKeys: new Set(['A', 'B']) });
    expect(orderMoves(['A', 'B'], swap.moves)).toEqual({ order: [], cycle: ['A', 'B'] });
    expect(orderMoves(['A', 'B'], [])).toEqual({ order: null, cycle: [] });
  });

  it('builds an anti-join insert that keeps identity values, plain updates, carry rules, deletes by key and index reads', () => {
    const shape = { schema: 'public', table: 'hq_applications', key: ['id'], columns: ['id', 'number', 'name'], updatable: ['name'], rule: 'version' };
    const insert = insertMissingSql(shape);
    expect(insert).toContain('INSERT INTO "public"."hq_applications" ("id", "number", "name") OVERRIDING SYSTEM VALUE');
    expect(insert).toContain('WHERE NOT EXISTS (SELECT 1 FROM "public"."hq_applications" AS copy_have WHERE copy_have."id" = copy_src."id")');
    expect(insert).toContain('ON CONFLICT ("id") DO NOTHING');
    expect(updateRowsSql(shape)).toContain('SET "name" = copy_src."name"');
    expect(updateRowsSql(shape)).not.toMatch(/version/);
    expect(updateRowsSql({ ...shape, updatable: [] })).toBeNull();
    expect(carrySql(shape)).toBeNull();
    const tokens = carrySql({ schema: 'public', table: 'hq_dev_tokens', key: ['id'], updatable: ['label', 'revoked_at', 'expires_at', 'last_used_at'] });
    expect(tokens).toContain('"revoked_at" = coalesce(copy_dst."revoked_at", copy_src."revoked_at")');
    expect(tokens).toContain('"expires_at" = least(copy_dst."expires_at", copy_src."expires_at")');
    expect(tokens).not.toContain('"label"');
    expect(carrySql({ schema: 'public', table: 'fleet_alerts', key: ['id'], updatable: ['state', 'closed_at', 'last_sent_at'] }))
      .toContain(`"state" = CASE WHEN copy_dst."state" = 'open' AND copy_src."state" <> 'open' THEN copy_src."state" ELSE copy_dst."state" END`);
    expect(carrySql({ schema: 'public', table: 'fleet_operators', key: ['user_id'], updatable: ['active', 'email'] })).toContain('SET "active" = copy_src."active", "email" = copy_src."email"');
    expect(deleteRowsSql(shape)).toMatch(/^DELETE FROM "public"."hq_applications" AS copy_dst USING jsonb_populate_recordset/);
    expect(tuplesSql({ schema: 'public', table: 'fleet_alerts', key: ['id'] }, { parts: ["COALESCE(slug, '*'::text)", 'rule'], predicate: "state = 'open'::text" }))
      .toContain(`jsonb_build_array((COALESCE(slug, '*'::text)), (rule))::text AS tuple`);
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

  it('reads its arguments strictly, and refuses forward, which was dropped', () => {
    expect(() => parseArgs(['forward', '--since', SINCE, '--apply'], REF)).toThrow(/forward was dropped at Switch 1a/);
    expect(() => parseArgs(['back', '--since', SINCE], REF)).toThrow(/Unknown argument/);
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

  it('inserts what OLD lacks in foreign-key order, updates newer rows, copies the sign-ins and files, and reports what it leaves', async () => {
    const { old, neu } = await fixture();
    const storage = { old: fakeStorage(old, oldFiles()), new: fakeStorage(neu, newFiles()) };
    const dry = await copyControl({ mode: 'back', oldDb: old, newDb: neu, ref: REF });
    expect(dry.result).toBe('dry-run');
    // OLD's own newer copies (a user, a goal) and the colliding audit row (no stamp) are left, and need a look.
    expect(dry.attention).toEqual({ notLocked: 0, oldNewer: 2, stamplessDiffer: 1, blockedClashes: 0, deletedOnNewKept: 0 });
    const report = await copyControl({ mode: 'back', apply: true, confirmOld: REF, oldDb: old, newDb: neu, storage, ref: REF });
    expect(report.result).toBe('applied');
    expect(report.tables.map((t) => t.table)).toEqual([
      'auth.users', 'auth.identities', 'auth.mfa_factors',
      'public.fleet_audit', 'public.fleet_operators', 'public.hq_dev_flows', 'public.hq_dev_steps', 'public.hq_dev_goals',
      'public.hq_dev_goal_updates', 'public.hq_jobs', 'public.hq_job_uploads', 'public.hq_applications', 'public.hq_website_requests',
    ]);
    const counts = Object.fromEntries(report.tables.map((t) => [t.table, [t.inserted, t.updated, t.oldNewer ?? 0, t.stamplessDiffer ?? 0, t.onlyOnOld ?? 0]]));
    expect(counts).toEqual({
      'auth.users': [1, 1, 1, 0, 0], 'auth.identities': [1, 0, 0, 0, 0], 'auth.mfa_factors': [1, 0, 0, 0, 0],
      'public.fleet_audit': [1, 0, 0, 1, 0], 'public.fleet_operators': [1, 0, 0, 0, 0], 'public.hq_dev_flows': [1, 0, 0, 0, 0],
      'public.hq_dev_steps': [1, 0, 0, 0, 0], 'public.hq_dev_goals': [1, 1, 1, 0, 0], 'public.hq_dev_goal_updates': [1, 0, 0, 0, 0],
      'public.hq_jobs': [0, 0, 0, 0, 1], 'public.hq_job_uploads': [0, 0, 0, 0, 2], 'public.hq_applications': [0, 1, 0, 0, 1],
      'public.hq_website_requests': [0, 1, 0, 0, 2],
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
    // NEW's audit row 3 collides with the website's row 3 on OLD: no stamp, so kept as OLD's and counted (stamplessDiffer).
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

  it('mirrors rows deleted on NEW under a parent NEW still has, carries operators, a closed alert and a revoked key, and clashes with nothing', async () => {
    const { old, neu } = await clashFixture();
    const dry = await copyControl({ mode: 'back', oldDb: old, newDb: neu, ref: REF });
    const table = (report, name) => report.tables.find((t) => t.table === name);
    // Station ST rewritten (SS1 out, SS2 in) and SS3 dropped: both gone on OLD too. Station ST2 deleted on NEW with its
    // step SS4: that row's parent is gone, so it is kept and counted in attention.
    expect(table(dry, 'public.hq_dev_flow_station_steps')).toMatchObject({ insert: 1, deleteGoneOnNew: 2, deletedOnNewKept: 1, onlyOnOld: 1 });
    expect(table(dry, 'public.hq_dev_flow_station_steps').clashes).toBeUndefined();
    // A permission removed on NEW goes on OLD too.
    expect(table(dry, 'public.fleet_operator_permissions')).toMatchObject({ deleteGoneOnNew: 1 });
    // OLD's operators were locked: NEW's state is carried (operator one on, operator two stays off).
    expect(table(dry, 'public.fleet_operators')).toMatchObject({ insert: 1, carry: 1 });
    expect(table(dry, 'public.fleet_operators').stamplessDiffer).toBeUndefined();
    // The alert closed on NEW frees fleet_alerts_one_open for the new open one: carried, not a clash.
    expect(table(dry, 'public.fleet_alerts')).toMatchObject({ insert: 1, carry: 1 });
    expect(table(dry, 'public.fleet_alerts').clashes).toBeUndefined();
    expect(table(dry, 'public.hq_dev_tokens')).toMatchObject({ insert: 0, carry: 1 });
    expect(dry.attention).toMatchObject({ blockedClashes: 0, deletedOnNewKept: 1 });

    const storage = { old: fakeStorage(old, oldFiles()), new: fakeStorage(neu, newFiles()) };
    const report = await copyControl({ mode: 'back', apply: true, confirmOld: REF, oldDb: old, newDb: neu, storage, ref: REF });
    expect(report.result).toBe('applied');
    expect(table(report, 'public.hq_dev_flow_station_steps')).toMatchObject({ deleted: 2, inserted: 1 });
    expect(await all(old, 'SELECT id::text, station_id::text, step_id::text FROM public.hq_dev_flow_station_steps ORDER BY id')).toEqual([
      { id: SS2, station_id: ST, step_id: S1 }, { id: SS4, station_id: ST2, step_id: SX },
    ]);
    expect(await all(old, 'SELECT user_id::text, key FROM public.fleet_operator_permissions ORDER BY user_id, key')).toEqual([
      { user_id: U1, key: 'fleet.release' }, { user_id: U2, key: 'hq.dev.use' },
    ]);
    expect(await all(old, 'SELECT user_id::text, active FROM public.fleet_operators ORDER BY user_id')).toEqual([
      { user_id: U1, active: true }, { user_id: U2, active: false }, { user_id: U3, active: true },
    ]);
    expect(await all(old, 'SELECT id::int, state, closed_at IS NOT NULL AS closed FROM public.fleet_alerts ORDER BY id')).toEqual([
      { id: 1, state: 'closed', closed: true }, { id: 2, state: 'open', closed: false },
    ]);
    // The key revoked on NEW is revoked on OLD; its expiry is never extended.
    expect(await all(old, `SELECT revoked_at IS NOT NULL AS revoked, last_used_at IS NOT NULL AS used, expires_at::text FROM public.hq_dev_tokens WHERE id = '${T1}'`))
      .toEqual([{ revoked: true, used: true, expires_at: '2026-06-01 00:00:00+00' }]);
  });

  it('writes a value moving between two OLD rows in order (a rename chain), and blocks a swap it cannot order', async () => {
    const chain = await clashFixture({ newExtra: `UPDATE public.hq_dev_tickets SET number = 3, version = 2 WHERE id = '${K1}';
      UPDATE public.hq_dev_tickets SET number = 1, version = 2 WHERE id = '${K2}';` });
    const dryChain = await copyControl({ mode: 'back', oldDb: chain.old, newDb: chain.neu, ref: REF });
    expect(dryChain.tables.find((t) => t.table === 'public.hq_dev_tickets')).toMatchObject({ update: 2, orderedForMovingValues: true });
    const storage = { old: fakeStorage(chain.old, oldFiles()), new: fakeStorage(chain.neu, newFiles()) };
    await copyControl({ mode: 'back', apply: true, confirmOld: REF, oldDb: chain.old, newDb: chain.neu, storage, ref: REF });
    expect(await all(chain.old, 'SELECT id::text, number FROM public.hq_dev_tickets ORDER BY number')).toEqual([{ id: K2, number: 1 }, { id: K1, number: 3 }]);

    const swap = await clashFixture({ newExtra: `UPDATE public.hq_dev_tickets SET number = 99 WHERE id = '${K1}';
      UPDATE public.hq_dev_tickets SET number = 1, version = 2 WHERE id = '${K2}'; UPDATE public.hq_dev_tickets SET number = 2, version = 2 WHERE id = '${K1}';` });
    const drySwap = await copyControl({ mode: 'back', oldDb: swap.old, newDb: swap.neu, ref: REF });
    expect(drySwap.tables.find((t) => t.table === 'public.hq_dev_tickets').clashes).toEqual([{ index: '(values moving between rows)', replace: 0, blocked: 2 }]);
    await expect(copyControl({ mode: 'back', apply: true, confirmOld: REF, oldDb: swap.old, newDb: swap.neu,
      storage: { old: fakeStorage(swap.old, oldFiles()), new: fakeStorage(swap.neu, newFiles()) }, ref: REF })).rejects.toThrow(/hq_dev_tickets \(values moving between rows\)/);
    expect(Object.keys(MIRROR_DELETES)).toContain('fleet_operator_permissions');
  });

  it('blocks --apply on a clash it may not resolve, before writing anything, and shows it in the dry run', async () => {
    // A new sign-in on NEW with the email that OLD's user two still has there (OLD's copy of that user is newer).
    const { old, neu } = await clashFixture({ newExtra: `INSERT INTO auth.users (id, email, encrypted_password, created_at, updated_at)
      VALUES ('${U4}', 'two-old@example.invalid', 'hash-u4', '${AFTER}', '${AFTER}');` });
    const dry = await copyControl({ mode: 'back', oldDb: old, newDb: neu, ref: REF });
    expect(dry.tables.find((t) => t.table === 'auth.users').clashes).toEqual([{ index: 'users_email_key', replace: 0, blocked: 1 }]);
    expect(dry.attention.blockedClashes).toBe(1);
    const before = await snapshot(old);
    const storage = { old: fakeStorage(old, oldFiles()), new: fakeStorage(neu, newFiles()) };
    await expect(copyControl({ mode: 'back', apply: true, confirmOld: REF, oldDb: old, newDb: neu, storage, ref: REF }))
      .rejects.toThrow(/Unique-index clashes block the way back \(nothing written\): auth\.users users_email_key/);
    expect(await snapshot(old)).toEqual(before);
    expect(storage.new.calls).toEqual([]);
    expect(await all(old, 'SELECT count(*)::int AS n FROM public.hq_dev_flow_station_steps')).toEqual([{ n: 3 }]);
  });

  it('runs once: a second run, after OLD took changes of its own, is refused and undoes nothing', async () => {
    const { old, neu } = await clashFixture();
    const storage = () => ({ old: fakeStorage(old, oldFiles()), new: fakeStorage(neu, newFiles()) });
    const first = await copyControl({ mode: 'back', apply: true, confirmOld: REF, oldDb: old, newDb: neu, storage: storage(), ref: REF });
    expect(first).toMatchObject({ result: 'applied', lockout: { activeOperators: 0, copiedBackBefore: false, ok: true } });
    expect(await all(old, 'SELECT tool FROM fleet.copied_back')).toEqual([{ tool: 'scripts/fleet/control-copy.mjs back' }]);
    // OLD is live again: HQ switches operator one off there and grants operator two a permission.
    await old.exec(`UPDATE public.fleet_operators SET active = false WHERE user_id = '${U1}';
      INSERT INTO public.fleet_operator_permissions VALUES ('${U2}', 'fleet.view');`);
    const before = await all(old, `SELECT (SELECT jsonb_agg(to_jsonb(o) ORDER BY user_id) FROM public.fleet_operators o) AS operators,
      (SELECT jsonb_agg(to_jsonb(p) ORDER BY user_id, key) FROM public.fleet_operator_permissions p) AS permissions`);
    const dry = await copyControl({ mode: 'back', oldDb: old, newDb: neu, ref: REF });
    expect(dry.lockout).toEqual({ activeOperators: 1, copiedBackBefore: true, ok: false });
    expect(dry.attention.notLocked).toBe(1);
    await expect(copyControl({ mode: 'back', apply: true, confirmOld: REF, oldDb: old, newDb: neu, storage: storage(), ref: REF }))
      .rejects.toThrow(/OLD is not in the switch lockout \(1 active operator\(s\), fleet\.copied_back exists: copied back before\)\. The copy-back runs once/);
    expect(await all(old, `SELECT (SELECT jsonb_agg(to_jsonb(o) ORDER BY user_id) FROM public.fleet_operators o) AS operators,
      (SELECT jsonb_agg(to_jsonb(p) ORDER BY user_id, key) FROM public.fleet_operator_permissions p) AS permissions`)).toEqual(before);
  });

  it('refuses --apply while OLD has an active operator, even without a marker (OLD live again by hand)', async () => {
    const { old, neu } = await clashFixture();
    await old.exec(`UPDATE public.fleet_operators SET active = true WHERE user_id = '${U2}'`);
    const before = await snapshot(old);
    await expect(copyControl({ mode: 'back', apply: true, confirmOld: REF, oldDb: old, newDb: neu,
      storage: { old: fakeStorage(old, oldFiles()), new: fakeStorage(neu, newFiles()) }, ref: REF })).rejects.toThrow(/1 active operator\(s\)\)\. The copy-back runs once/);
    expect(await snapshot(old)).toEqual(before);
    expect(Object.keys(MIRROR_DELETES)).toEqual(expect.arrayContaining(['hq_dev_goal_people', 'hq_dev_flow_processes', 'hq_dev_ticket_stations',
      'hq_dev_flow_fields', 'hq_dev_flow_states', 'hq_dev_step_screens']));
  });
});

describe('refusals before any read', () => {
  const touchedData = (log) => log.filter((sql) => /\b(public|auth|storage)\./.test(sql) || /BEGIN|INSERT|UPDATE/.test(sql));

  it('refuses a database bound to another project', async () => {
    const { old, neu } = await fixture();
    await neu.exec("UPDATE fleet.identity SET ref = 'fakeotherproject0000'");
    const log = [];
    await expect(copyControl({ mode: 'back', oldDb: recorded(old, log), newDb: recorded(neu, log), ref: REF }))
      .rejects.toThrow(`NEW: This database is bound to fakeotherproject0000, not ${REF}`);
    expect(touchedData(log)).toEqual([]);
  });

  it('refuses a database with no identity, and the same database twice', async () => {
    const bare = new PGlite();
    await expect(copyControl({ mode: 'back', oldDb: bare, newDb: bare, ref: REF })).rejects.toThrow(/OLD: This database is bound to no company/);
    const { old, neu } = await fixture();
    const log = [];
    await expect(copyControl({ mode: 'back', oldDb: recorded(old, log), newDb: recorded(old, log), ref: REF })).rejects.toThrow(/same database/);
    expect(touchedData(log)).toEqual([]);
    // Two connections that report one system identifier are one database too.
    await expect(copyControl({ mode: 'back', oldDb: old, newDb: neu, ref: REF, systemIdOf: async () => ({ system: '7', started: null }) }))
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

  it('refuses forward before connecting, and runs the way back from the environment, exiting 3 when something needs a look', async () => {
    const connectFn = vi.fn();
    let run = io();
    expect(await main(['forward', '--since', SINCE], { env: ENV, ref: REF, connectFn, out: run.out, error: run.error })).toBe(2);
    expect(run.lines.error.join('\n')).toContain('forward was dropped at Switch 1a');
    expect(connectFn).not.toHaveBeenCalled();

    const { old, neu } = await fixture();
    run = io();
    const storageFor = vi.fn(({ endpoint }) => (endpoint.includes('old') ? fakeStorage(old, oldFiles()) : fakeStorage(neu, newFiles())));
    const code = await main(['back', '--apply', '--confirm-old', REF], {
      env: ENV, ref: REF, out: run.out, error: run.error, storageFor, disconnect: async () => {},
      connectFn: async (url) => (url === ENV.CONTROL_OLD_DB_URL ? old : neu),
    });
    expect(code).toBe(3);
    expect(JSON.parse(run.lines.out[0])).toMatchObject({ mode: 'back', result: 'applied', attention: { notLocked: 0, oldNewer: 2, stamplessDiffer: 1, blockedClashes: 0, deletedOnNewKept: 0 } });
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
