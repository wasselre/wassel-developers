/**
 * Read-only role checks on a live company: acceptance test X01 on real data. Every query runs in a
 * read-only transaction. The checks made "as someone" set that person's identity and the signed-in
 * role inside the same transaction, so nothing is written and nobody signs in anywhere.
 *
 * Own, team and all, people who leave, files, exports and the device cache are proven on synthetic
 * data (scripts/test-role-scopes-database.mjs). These checks prove the live database still holds
 * to it: nothing open without row security, nothing visible to strangers or to people who left,
 * and no client visible to an own-scope member without a link to them.
 */
// The buckets a company publishes on purpose: the company profile's logo and public images
// (20261101110000), and the website's published photos, PDFs and videos (20261102900000).
const PUBLIC_BUCKETS = new Set(['company-public', 'company-site']);
const STRANGER = '00000000-0000-4000-8000-00000000dead';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const id = (value) => { if (!UUID.test(String(value))) throw new Error(`not an id: ${value}`); return value; };

const as = (identity) => (identity === 'anon'
  ? 'SET LOCAL ROLE anon;\n'
  : `SELECT set_config('request.jwt.claims', '${JSON.stringify({ sub: id(identity), role: 'authenticated' })}', true);\nSET LOCAL ROLE authenticated;\n`);

const TABLES = ['public.records', 'public.files', 'storage.objects', 'public.users'];

/**
 * How many rows of each business table a person sees. Each table is its own query, so a refusal
 * (which counts as seeing nothing) on one table cannot hide what another one shows.
 */
async function seen(read, identity) {
  const counts = {};
  for (const table of TABLES) {
    try {
      const [row] = await read(`${as(identity)}SELECT count(*)::int AS n FROM ${table}`);
      counts[table] = row.n;
    } catch (error) {
      if (!/permission denied|does not exist/i.test(error.message)) throw error;
      counts[table] = 0;
    }
  }
  return counts;
}
const nothing = (counts) => Object.values(counts).every((n) => n === 0);
const shown = (counts) => Object.entries(counts).filter(([, n]) => n).map(([table, n]) => `${n} in ${table}`).join(', ');

/** The schemas the data API (PostgREST) serves on every stack: PGRST_DB_SCHEMAS on the Dammam stacks, as on hosted. */
export const EXPOSED_SCHEMAS = ['public', 'graphql_public'];

/**
 * Tables in the exposed schemas that someone not signed in, or any signed-in user, may read or change while row
 * security is off: each with the client grants that make it open. Tables an extension owns are left out.
 */
export async function openTables(read, schemas = EXPOSED_SCHEMAS) {
  const list = schemas.map((schema) => {
    if (!/^[a-z_][a-z0-9_]*$/.test(schema)) throw new Error(`not a schema name: ${schema}`);
    return `'${schema}'`;
  }).join(', ');
  return read(`SELECT n.nspname || '.' || c.relname AS name,
      array_to_string(ARRAY(SELECT r || ':' || p FROM unnest(ARRAY['anon', 'authenticated']) r, unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) p
        WHERE has_table_privilege(r, c.oid, p) ORDER BY 1), ' ') AS grants
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname IN (${list}) AND c.relkind IN ('r', 'p') AND NOT c.relrowsecurity
      AND (has_table_privilege('anon', c.oid, 'SELECT, INSERT, UPDATE, DELETE') OR has_table_privilege('authenticated', c.oid, 'SELECT, INSERT, UPDATE, DELETE'))
      AND NOT EXISTS (SELECT 1 FROM pg_depend e WHERE e.deptype = 'e' AND e.classid = 'pg_class'::regclass AND e.objid = c.oid)
    ORDER BY 1`);
}

const openFailure = (open) => `tables open without row security: ${open.map((r) => `${r.name} (${r.grants})`).join(', ')}`;

/** Control's version: Control has no company data to look at as someone, so only the open-tables check. */
export async function checkControlRoles(read) {
  const open = await openTables(read);
  return { passed: open.length ? 0 : 1, failed: open.length ? [openFailure(open)] : [], notes: ['Control: open tables only'] };
}

export async function checkRoles(read) {
  const failed = [];
  const notes = [];
  let passed = 0;
  const result = (ok, failure) => { if (ok) passed += 1; else failed.push(failure); };

  const open = await openTables(read);
  result(!open.length, openFailure(open));

  const [{ present }] = await read(`SELECT to_regclass('storage.buckets') IS NOT NULL AS present`);
  if (present) {
    const buckets = (await read('SELECT id FROM storage.buckets WHERE public')).map((r) => r.id).filter((id) => !PUBLIC_BUCKETS.has(id));
    result(!buckets.length, `public buckets beyond the company's own: ${buckets.join(', ')}`);
  }

  const anon = await seen(read, 'anon');
  result(nothing(anon), `someone not signed in sees ${shown(anon)}`);
  const stranger = await seen(read, STRANGER);
  result(nothing(stranger), `a signed-in stranger sees ${shown(stranger)}`);

  const leavers = await read('SELECT id, auth_uid FROM public.users WHERE NOT is_active AND auth_uid IS NOT NULL ORDER BY id');
  for (const person of leavers) {
    const counts = await seen(read, person.auth_uid);
    result(nothing(counts), `${person.id}, who left, still sees ${shown(counts)}`);
  }
  notes.push(`${leavers.length} people who left checked`);

  const scoped = await read(`SELECT u.id, u.auth_uid FROM public.users u JOIN public.app_workspace_members m ON m.user_id = u.id
    WHERE u.is_active AND u.auth_uid IS NOT NULL AND m.workspace_id = app_private.workspace_of_kind('sales') AND m.status = 'active'
      AND NOT EXISTS (SELECT 1 FROM public.app_system_owners o WHERE o.user_id = u.id)
      AND app_private.user_scope(m.workspace_id, u.id, 'clients.view') = 'own' ORDER BY u.id`);
  for (const person of scoped) {
    const visible = (await read(`${as(person.auth_uid)}SELECT r.id FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'clients'`)).map((r) => r.id);
    if (!visible.length) { passed += 1; continue; }
    const unlinked = await read(`SELECT c.id FROM public.records c WHERE c.id = ANY ('{${visible.map(id).join(',')}}'::uuid[])
      AND app_private.sales_id(c.data->'client_owner') IS DISTINCT FROM '${id(person.id)}'
      AND NOT EXISTS (SELECT 1 FROM public.records f JOIN public.models fm ON fm.id = f.model_id AND fm.name = 'followups'
        WHERE app_private.sales_id(f.data->'client_id') = c.id::text
          AND '${id(person.id)}' IN (app_private.sales_id(f.data->'sales_rep'), app_private.sales_id(f.data->'completed_by_user')))`);
    result(!unlinked.length, `${person.id} (own scope) sees ${unlinked.length} clients with no link to them`);
  }
  notes.push(`${scoped.length} own-scope sales members checked`);
  return { passed, failed, notes };
}
