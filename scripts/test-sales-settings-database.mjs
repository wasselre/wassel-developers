import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

// Synthetic, memory-only Postgres. Deliberately contradictory retired/canonical
// capacity values prove that the workload contract uses the current source.
const db = new PGlite();
const ids = { workspace: '00000000-0000-0000-0000-000000000001',
  one: '00000000-0000-0000-0000-000000000002', two: '00000000-0000-0000-0000-000000000003' };
try {
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated;
    CREATE SCHEMA alkhoyool_private; GRANT USAGE ON SCHEMA alkhoyool_private TO authenticated;
    CREATE TABLE public.alk_sales_policy(id boolean PRIMARY KEY, config jsonb);
    CREATE TABLE public.alk_sales_agents(user_id uuid PRIMARY KEY, role text, available boolean, daily_limit int);
    CREATE TABLE public.alk_sales_project_mappings(signal text);
    CREATE TABLE public.alk_sales_allocations(task_id uuid, agent_id uuid, working_day date);
    CREATE INDEX ON alk_sales_allocations(working_day,agent_id);
    CREATE TABLE public.alk_workspace_members(user_id uuid,workspace_id uuid,status text);
    CREATE TABLE public.users(id uuid PRIMARY KEY,is_active boolean);
    CREATE TABLE public.alk_task_types(id uuid,workspace_id uuid,key text,active boolean);
    CREATE TABLE public.test_capacity(user_id uuid,per_day int);
    CREATE FUNCTION alkhoyool_private.sales_member() RETURNS boolean LANGUAGE sql AS $$
      SELECT coalesce(current_setting('test.member',true),'false')::boolean $$;
    CREATE FUNCTION alkhoyool_private.sales_manager() RETURNS boolean LANGUAGE sql AS $$
      SELECT coalesce(current_setting('test.manager',true),'false')::boolean $$;
    CREATE FUNCTION alkhoyool_private.sales_actor() RETURNS uuid LANGUAGE sql AS $$
      SELECT nullif(current_setting('test.actor',true),'')::uuid $$;
    CREATE FUNCTION alkhoyool_private.workspace_of_kind(text) RETURNS uuid LANGUAGE sql AS $$ SELECT '${ids.workspace}'::uuid $$;
    CREATE FUNCTION alkhoyool_private.sales_routable(uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
    CREATE FUNCTION alkhoyool_private.ws_capacity(uuid,uuid,uuid) RETURNS int LANGUAGE sql AS $$
      SELECT per_day FROM public.test_capacity WHERE user_id=$2 $$;
    CREATE FUNCTION public.alk_sales_settings() RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;
    INSERT INTO alk_sales_policy VALUES(true,'{"hot_lead_minutes":7}');
    INSERT INTO users VALUES('${ids.one}',true),('${ids.two}',true);
    INSERT INTO alk_workspace_members VALUES('${ids.one}','${ids.workspace}','active'),('${ids.two}','${ids.workspace}','active');
    INSERT INTO alk_sales_agents VALUES('${ids.one}','manager',true,8),('${ids.two}','owner',true,9);
    INSERT INTO test_capacity VALUES('${ids.one}',77),('${ids.two}',NULL);
    INSERT INTO alk_task_types VALUES('${ids.workspace}','${ids.workspace}','followup',true);
    INSERT INTO alk_sales_allocations SELECT
      ('10000000-0000-0000-0000-'||lpad(i::text,12,'0'))::uuid,'${ids.one}',
      (now() AT TIME ZONE 'Asia/Riyadh')::date-1 FROM generate_series(1,10000) i;
    INSERT INTO alk_sales_allocations VALUES('20000000-0000-0000-0000-000000000001','${ids.one}',(now() AT TIME ZONE 'Asia/Riyadh')::date),
      ('20000000-0000-0000-0000-000000000002','${ids.two}',(now() AT TIME ZONE 'Asia/Riyadh')::date);
  `);
  const migration = await readFile(new URL('../supabase/migrations/20261014130942_sales_settings_bounded_reads.sql', import.meta.url), 'utf8');
  await db.exec(migration);
  await db.exec(migration);
  await db.exec(`CREATE OR REPLACE FUNCTION public.alk_sales_settings() RETURNS jsonb
    LANGUAGE sql SECURITY INVOKER AS $$ SELECT alkhoyool_private.sales_settings() $$;
    REVOKE ALL ON FUNCTION public.alk_sales_settings(),alkhoyool_private.sales_settings() FROM PUBLIC,anon;
    GRANT EXECUTE ON FUNCTION public.alk_sales_settings(),alkhoyool_private.sales_settings() TO authenticated;`);
  await db.exec(`SELECT set_config('test.member','true',false),set_config('test.manager','true',false),set_config('test.actor','${ids.one}',false); SET ROLE authenticated;`);
  assert.deepEqual((await db.query('SELECT public.alk_sales_policy_read() AS policy')).rows[0].policy, { hot_lead_minutes: 7 });
  const manager = (await db.query('SELECT public.alk_sales_settings() AS settings')).rows[0].settings;
  assert.equal(manager.allocations.length, 2, '10,000 historical allocations excluded');
  assert.equal(manager.workload_agents[0].capacity_per_day, 77, 'canonical capacity, not retired value 8');
  assert.equal(manager.workload_agents[1].capacity_per_day, null, 'unknown capacity stays unknown');
  await db.exec("SELECT set_config('test.manager','false',false)");
  const rep = (await db.query('SELECT public.alk_sales_settings() AS settings')).rows[0].settings;
  assert.equal(rep.allocations.length, 1);
  assert.equal(rep.workload_agents.length, 1);
  assert.equal(rep.workload_agents[0].user_id, ids.one);
  await db.exec("SELECT set_config('test.member','false',false)");
  await assert.rejects(db.query('SELECT public.alk_sales_settings()'), error => error.code === '42501');
  await assert.rejects(db.query('SELECT public.alk_sales_policy_read()'), error => error.code === '42501');
  await db.exec('RESET ROLE; SET ROLE anon');
  await assert.rejects(db.query('SELECT public.alk_sales_policy_read()'), error => error.code === '42501');
  console.log('Sales settings tests passed: bounded day, manager/rep scope, canonical/unknown capacity, membership/anonymous denial, policy-only read, idempotence.');
} finally { await db.close(); }

