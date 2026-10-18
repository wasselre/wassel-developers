// Shared PGlite harness for marketing database checks. Real table definitions
// come from the reviewed baseline; people and projects are synthetic.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';

export async function marketingDatabase({ through = '_alkhoyool_marketing_access.sql' } = {}) {
  const migrations = readdirSync('supabase/migrations');
  const read = (suffix) => readFileSync('supabase/migrations/' + migrations.find((n) => n.endsWith(suffix)), 'utf8');
  const baseline = read('_alkhoyool_foundation_02.sql').replace(/\r/g, '');
  const table = (name) => {
    const i = baseline.indexOf(`CREATE TABLE IF NOT EXISTS public."${name}" (`);
    if (i < 0) throw new Error('missing table ' + name);
    return baseline.slice(i, baseline.indexOf('\n);', i) + 3);
  };
  const TABLES = ['workflows', 'workflow_versions', 'workflow_role_tasks', 'mos_content', 'mos_content_types', 'mos_content_rows', 'mos_campaigns',
    'files', 'mos_assets', 'mos_asset_links', 'mos_comments', 'mos_completion_events', 'mos_content_events', 'mos_content_versions',
    'mos_content_approvals', 'mos_publications', 'mos_platform_accounts', 'mos_holidays'];

  const db = new PGlite();
  const ADMIN_PROFILE = 'ed8349bc-e083-46cb-9bcb-34727fb7fb78';
  await db.exec(`
  CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
  CREATE SCHEMA auth; CREATE SCHEMA alkhoyool_private; CREATE SCHEMA extensions;
  GRANT USAGE ON SCHEMA public, auth, alkhoyool_private TO authenticated, service_role;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.auth_uid',true),'')::uuid $$;
  CREATE FUNCTION public.uuid_generate_v4() RETURNS uuid LANGUAGE sql AS $$ SELECT gen_random_uuid() $$;
  CREATE FUNCTION public.wassell_search_norm(t text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT lower(t) $$;
  CREATE FUNCTION public.wassell_tags_text(t text[]) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT array_to_string(t,' ') $$;
  CREATE TABLE public.profiles(id uuid PRIMARY KEY, is_admin boolean DEFAULT false);
  CREATE TABLE public.users(id uuid PRIMARY KEY, name_ar text NOT NULL, name_en text NOT NULL, email text NOT NULL UNIQUE,
    auth_uid uuid, is_active boolean DEFAULT true, profile_id uuid REFERENCES profiles);
  CREATE TABLE public.models(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text UNIQUE);
  CREATE TABLE public.records(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), model_id uuid NOT NULL REFERENCES models, data jsonb NOT NULL DEFAULT '{}');
  CREATE FUNCTION alkhoyool_private.is_authorized_actor() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS
    $$ SELECT EXISTS(SELECT 1 FROM public.users WHERE auth_uid = auth.uid() AND is_active) $$;
  CREATE FUNCTION alkhoyool_private.is_foundation_administrator() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT false $$;
  ${TABLES.map(table).join('\n')}
  CREATE UNIQUE INDEX ON public.mos_content_versions(content_id, round);
  CREATE UNIQUE INDEX ON public.mos_completion_events(event_id);
  CREATE VIEW public.v_all_projects WITH (security_invoker=true) AS
    SELECT r.id, r.data->>'project_name' AS project_name FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'all_projects';
  -- The inherited workflow trigger creates an immutable version on insert.
  CREATE FUNCTION public.test_workflow_version() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
    INSERT INTO public.workflow_versions(workflow_id, version_no, definition) VALUES (NEW.id, 1, jsonb_build_object('metadata', NEW.metadata)); RETURN NEW; END $$;
  CREATE TRIGGER test_workflow_version AFTER INSERT ON public.workflows FOR EACH ROW EXECUTE FUNCTION public.test_workflow_version();
  CREATE FUNCTION public.test_touch() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.updated_at := clock_timestamp(); RETURN NEW; END $$;
  CREATE TRIGGER test_touch BEFORE UPDATE ON public.mos_content FOR EACH ROW EXECUTE FUNCTION public.test_touch();
  INSERT INTO public.mos_content_types(key,label_ar,label_en,prefix,sort_order) VALUES
    ('post','منشور','Post','P',1),('carousel','كاروسيل','Carousel','C',2),('story','ستوري','Story','S',3),('video','فيديو','Video','V',4);
  INSERT INTO public.models(name) VALUES ('all_projects'),('clients');
  `);
  for (const t of TABLES) await db.exec(`ALTER TABLE public.${t} ENABLE ROW LEVEL SECURITY; GRANT SELECT ON public.${t} TO authenticated;`);
  await db.exec('ALTER TABLE public.records ENABLE ROW LEVEL SECURITY; GRANT SELECT ON public.records, public.models, public.v_all_projects TO authenticated; ALTER TABLE public.users ENABLE ROW LEVEL SECURITY; GRANT SELECT ON public.users TO authenticated;');

  const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const U = { owner: uuid(1), manager: uuid(2), w1: uuid(3), w2: uuid(4), designer: uuid(5), outsider: uuid(6) };
  await db.exec(`INSERT INTO profiles VALUES ('${ADMIN_PROFILE}', true), ('${uuid(100)}', false);`);
  for (const [name, id] of Object.entries(U)) {
    await db.query('insert into users values($1,$2,$2,$3,$1,true,$4)', [id, name, `${name}@example.test`, name === 'owner' ? ADMIN_PROFILE : uuid(100)]);
  }
  const PROJECT = uuid(500);
  await db.query(`insert into records(id,model_id,data) select $1, id, '{"project_name":"Synthetic project"}' from models where name='all_projects'`, [PROJECT]);

  for (const m of ['_alkhoyool_workspaces_access.sql', '_alkhoyool_marketing_workspace.sql', '_alkhoyool_marketing_integrity.sql', '_alkhoyool_marketing_access.sql', '_alkhoyool_content_planning.sql',
    '_alkhoyool_placement_shapes.sql', '_alkhoyool_never_raise_40001.sql', '_alkhoyool_batch_planner_checks.sql',
    '_alkhoyool_platform_first_formats.sql']) {
    await db.exec(read(m));
    if (m === through) break;
  }

  const q = async (sql, args = []) => (await db.query(sql, args)).rows;
  const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? {})[0];
  const as = (user) => db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user}',false);`);
  const reset = () => db.exec('RESET ROLE');
  const mk = (action, payload) => scalar('select public.alkhoyool_marketing($1,$2)', [action, JSON.stringify(payload)]);
  const access = async (action, payload) => scalar(`select public.alk_access_save((select id from alk_workspaces where kind='marketing'),$1,$2)`, [action, JSON.stringify(payload)]);
  const role = (key) => scalar(`select r.id from alk_workspace_roles r join alk_workspaces w on w.id=r.workspace_id and w.kind='marketing' where r.key=$1`, [key]);
  const typeId = (key) => scalar('select id from mos_content_types where key=$1', [key]);
  const tasksOf = (content) => q(`select * from workflow_role_tasks where subject_id=$1 order by created_at, id`, [content]);
  const riyadh = (ts) => new Date(ts).toLocaleString('en-CA', { timeZone: 'Asia/Riyadh', hour12: false }).slice(0, 10);
  const PUBLISH = '2026-10-22T07:00:00Z'; // Thursday 10:00 Riyadh
  let seq = 0;
  const create = async (title, extra = {}) => (await mk('content_create', { title, content_type_id: await typeId('post'), project_id: PROJECT, target_publish_at: PUBLISH, brief: 'Synthetic brief', ...extra })).id;
  const complete = async (task, result, note) => mk('task_complete', { task_id: task, result, note, event_id: uuid(9000 + ++seq) });

  return { db, q, scalar, as, reset, mk, access, role, typeId, tasksOf, riyadh, U, uuid, PROJECT, read, PUBLISH, create, complete };
}
