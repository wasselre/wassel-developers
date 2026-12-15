// Local PGlite check for migration 20261224700000_project_material_plan_lookup.sql: Project material's count of
// offered units without a plan answers exactly as before, for people who may and may not see each plan file.
// The real app_project_material comes from its last full definition (Library reach); the tables and access
// helpers it reads are minimal stand-ins. Synthetic data only; nothing is sent anywhere.
// Run with: node scripts/test-project-material-plan-database.mjs
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const migrations = readdirSync('supabase/migrations');
const text = (suffix) => readFileSync('supabase/migrations/' + migrations.find((n) => n.endsWith(suffix)), 'utf8');
const statement = (suffix, head) => {
  const t = text(suffix);
  const start = t.indexOf(head);
  if (start < 0) throw new Error(`${head} not in ${suffix}`);
  const open = t.indexOf('$$', start);
  return t.slice(start, t.indexOf(';', t.indexOf('$$', open + 2)) + 1);
};

const db = new PGlite();
await db.exec(`
  CREATE ROLE authenticated;
  CREATE SCHEMA app_private;
  GRANT USAGE ON SCHEMA app_private TO authenticated;
  CREATE TABLE public.models(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text UNIQUE);
  CREATE TABLE public.records(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), model_id uuid REFERENCES models, data jsonb NOT NULL DEFAULT '{}');
  CREATE TABLE public.files(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), kind text, document_type text, primary_category text,
    reach_waiting boolean DEFAULT false, archived_at timestamptz, valid_until timestamptz, may_leave boolean DEFAULT true, seen_by text[] DEFAULT '{a,b}');
  CREATE TABLE public.file_links(file_id uuid, record_id uuid);
  ALTER TABLE public.files ENABLE ROW LEVEL SECURITY;
  CREATE POLICY seen ON public.files FOR SELECT TO authenticated USING (current_setting('test.who') = ANY (seen_by));
  GRANT SELECT ON public.models, public.records, public.files, public.file_links TO authenticated;
  CREATE FUNCTION app_private.has(p_kind text, p_key text) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
  CREATE FUNCTION app_private.file_may_leave(f public.files, p_to text) RETURNS boolean LANGUAGE sql AS $$ SELECT f.may_leave $$;
  CREATE FUNCTION app_private.unit_offered(d jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$ SELECT d->>'unit_status' = 'available' $$;
  GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app_private TO authenticated;`);
// Its last full definition, as on TEST (no later migration rewrites it).
await db.exec(statement('_library_reach.sql', 'CREATE FUNCTION public.app_project_material()'));

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const [{ id: projects }] = await q(`insert into models(name) values ('all_projects') returning id`);
const [{ id: units }] = await q(`insert into models(name) values ('units') returning id`);
const P1 = (await q(`insert into records(model_id, data) values ($1, '{"project_name":"One"}') returning id`, [projects]))[0].id;
const P2 = (await q(`insert into records(model_id, data) values ($1, '{"project_name":"Two"}') returning id`, [projects]))[0].id;
const file = async (cols) => (await q(`insert into files(kind, document_type, may_leave, seen_by) values ('image', 'plan', $1, $2) returning id`,
  [cols.leave ?? true, cols.seen ?? ['a', 'b']]))[0].id;
const ok = await file({});
const onlyA = await file({ seen: ['a'] });
const kept = await file({ leave: false });
const unit = (project, plan, status = 'available') => q(`insert into records(model_id, data) values ($1, $2)`,
  [units, JSON.stringify({ project_id: project, unit_status: status, ...(plan === undefined ? {} : { unit_plan: plan }) })]);
await unit(P1, ok);                        // a plan anyone sees
await unit(P1, ok.toUpperCase());          // the same id in capitals: never matched by the text compare
await unit(P1, onlyA);                     // a plan only a sees
await unit(P1, kept);                      // a plan that may not leave
await unit(P1, 'not-an-id');               // a value that is not an id
await unit(P1, '');                        // empty
await unit(P1, undefined);                 // none
await unit(P2, '00000000-0000-4000-8000-000000000000'); // a file that does not exist
await unit(P2, ok, 'sold');                // not offered
await unit(P2, onlyA);

const answer = async (who) => {
  await db.exec(`SET ROLE authenticated; SELECT set_config('test.who', '${who}', false);`);
  try { return (await q('select public.app_project_material() m'))[0].m; } finally { await db.exec('RESET ROLE'); }
};
const before = { a: await answer('a'), b: await answer('b') };
await db.exec(text('_project_material_plan_lookup.sql'));
const def = (await q(`select pg_get_functiondef('public.app_project_material()'::regprocedure) d`))[0].d;
assert.match(def, /OFFSET 0/, 'the migration rewrote the plan lookup');
const after = { a: await answer('a'), b: await answer('b') };

assert.deepEqual(after, before, 'the same answer for each person');
const wp = (m, name) => m.find((r) => r.name === name).units_without_plan;
assert.deepEqual([wp(before.a, 'One'), wp(before.b, 'One'), wp(before.a, 'Two'), wp(before.b, 'Two')], [5, 6, 1, 2],
  'the cases are counted as before: only a visible plan that may leave counts as a plan');
console.log('ok project material counts the same units without a plan, for each person');
console.log('1 project material check passed');
