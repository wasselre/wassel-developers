/**
 * Local preview of the Workspaces settings. Runs the real access migration in
 * an in-browser PGlite database with synthetic people, so every screen talks
 * to the actual RPCs and guards. Nothing leaves the browser.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { PGlite } from '@electric-sql/pglite';
import { useAppStore } from '@/stores/appStore';
import { installAccessPreviewRpc } from '@/lib/access/client';
import { useAccessStore } from '@/lib/access/useAccess';
import WorkspacesSettings from '@/pages/Settings/Workspaces/WorkspacesSettings';
import migration from '../../supabase/migrations/20261008120000_alkhoyool_workspaces_access.sql?raw';
import coverageMigration from '../../supabase/migrations/20261010005256_alkhoyool_level_zero_coverage.sql?raw';
// Vite pre-bundling hides PGlite's own assets, so hand them over explicitly.
import wasmUrl from '../../node_modules/@electric-sql/pglite/dist/pglite.wasm?url';
import dataUrl from '../../node_modules/@electric-sql/pglite/dist/pglite.data?url';
import '@/index.css';
import '@/lib/i18n';

if (!import.meta.env.DEV) throw new Error('Synthetic preview is development-only');
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const PEOPLE: Array<[number, string, string, boolean]> = [
  [1, 'Owner · sample', 'المالك · نموذج', true], [2, 'Mona · sample', 'منى · نموذج', false], [3, 'Fahad · sample', 'فهد · نموذج', false],
  [4, 'Lama · sample', 'لمى · نموذج', false], [5, 'Saad · sample', 'سعد · نموذج', false], [6, 'Hind · sample', 'هند · نموذج', false],
];

async function boot() {
  const [wasmModule, fsBundle] = await Promise.all([WebAssembly.compileStreaming(fetch(wasmUrl)), fetch(dataUrl).then((r) => r.blob())]);
  const db = new PGlite({ wasmModule, fsBundle });
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth; CREATE SCHEMA alkhoyool_private;
    GRANT USAGE ON SCHEMA public, auth, alkhoyool_private TO authenticated, service_role;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.auth_uid',true),'')::uuid $$;
    CREATE TABLE public.profiles(id uuid PRIMARY KEY, is_admin boolean DEFAULT false);
    CREATE TABLE public.users(id uuid PRIMARY KEY, name_ar text NOT NULL, name_en text NOT NULL, email text NOT NULL UNIQUE,
      auth_uid uuid, is_active boolean DEFAULT true, profile_id uuid REFERENCES profiles);
    CREATE FUNCTION alkhoyool_private.is_authorized_actor() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS
      $$ SELECT EXISTS(SELECT 1 FROM public.users WHERE auth_uid = auth.uid() AND is_active) $$;
    CREATE FUNCTION alkhoyool_private.is_foundation_administrator() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    CREATE FUNCTION public.alk_sales_sweep(p_now timestamptz DEFAULT now()) RETURNS integer LANGUAGE sql AS $$ SELECT 0 $$;
    INSERT INTO profiles VALUES ('ed8349bc-e083-46cb-9bcb-34727fb7fb78', true), ('${id(100)}', false);`);
  for (const [n, en, ar, owner] of PEOPLE) {
    await db.query('insert into users values($1,$2,$3,$4,$1,true,$5)', [id(n), ar, en, `person${n}@example.invalid`, owner ? 'ed8349bc-e083-46cb-9bcb-34727fb7fb78' : id(100)]);
  }
  await db.exec(migration);
  await db.exec(coverageMigration);
  await db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${id(1)}',false);`);
  const call = async (sql: string, args: unknown[]) => Object.values((await db.query<Record<string, unknown>>(sql, args)).rows[0] ?? {})[0];
  // Seed a few memberships through the real RPC so the audit trail is realistic.
  const mk = await call(`select id from alk_workspaces where kind='marketing'`, []) as string;
  const role = async (key: string) => call(`select id from alk_workspace_roles where workspace_id=$1 and key=$2`, [mk, key]);
  await call('select public.alk_access_save($1,$2,$3)', [mk, 'member_save', JSON.stringify({ user_id: id(2), role_ids: [await role('manager')] })]);
  await call('select public.alk_access_save($1,$2,$3)', [mk, 'member_save', JSON.stringify({ user_id: id(3), role_ids: [await role('content_writer')] })]);
  await call('select public.alk_access_save($1,$2,$3)', [mk, 'member_save', JSON.stringify({ user_id: id(4), role_ids: [await role('designer')] })]);
  // Sales: a customer-service person and two salespeople staff the seeded shifts.
  const sl = await call(`select id from alk_workspaces where kind='sales'`, []) as string;
  const sRole = async (key: string) => call(`select id from alk_workspace_roles where workspace_id=$1 and key=$2`, [sl, key]);
  for (const [n, key] of [[5, 'customer_service'], [6, 'agent'], [3, 'agent'], [2, 'manager']] as const) {
    await call('select public.alk_access_save($1,$2,$3)', [sl, 'member_save', JSON.stringify({ user_id: id(n), role_ids: [await sRole(key)] })]);
  }
  const cov = await call('select public.alk_coverage_workspace($1)', [sl]) as { shifts: Array<Record<string, unknown> & { coverage: string }> };
  for (const s of cov.shifts) {
    const members = s.coverage === 'customer_service' ? [{ user_id: id(5), level: 'primary' }, { user_id: id(2), level: 'backup' }] : [{ user_id: id(6), level: 'primary' }, { user_id: id(3), level: 'primary' }];
    await call('select public.alk_coverage_save($1,$2,$3)', [sl, 'shift_save', JSON.stringify({ ...s, members })]);
  }
  await call('select public.alk_coverage_save($1,$2,$3)', [sl, 'absence_save', JSON.stringify({ user_id: id(5), starts_at: new Date(Date.now() + 86400_000).toISOString(), ends_at: new Date(Date.now() + 2 * 86400_000).toISOString(), cover_user_id: id(6), note: 'Leave (sample)' })]);
  installAccessPreviewRpc(async (name, args) => {
    if (name === 'alk_access_me') return call('select public.alk_access_me()', []);
    if (name === 'alk_access_workspace') return call('select public.alk_access_workspace($1)', [args.p_workspace]);
    if (name === 'alk_access_save') return call('select public.alk_access_save($1,$2,$3)', [args.p_workspace, args.p_action, JSON.stringify(args.p_payload)]);
    if (name === 'alk_coverage_workspace') return call('select public.alk_coverage_workspace($1)', [args.p_workspace]);
    if (name === 'alk_coverage_save') return call('select public.alk_coverage_save($1,$2,$3)', [args.p_workspace, args.p_action, JSON.stringify(args.p_payload)]);
    throw new Error('Synthetic preview: ' + name + ' is not available');
  });
  (window as unknown as { previewAs: (n: number) => Promise<void> }).previewAs = async (n: number) => {
    await db.exec(`SELECT set_config('test.auth_uid','${id(n)}',false);`);
    await useAccessStore.getState().load(true);
  };
}

function Preview() {
  const language = useAppStore((s) => s.language);
  React.useEffect(() => { document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr'; document.documentElement.lang = language; }, [language]);
  return (
    <>
      <div style={{ padding: '8px 16px', background: '#4c3c70', color: 'white', fontSize: 12, display: 'flex', justifyContent: 'space-between' }}>
        <span>LOCAL PREVIEW · SYNTHETIC DATA · IN-BROWSER DATABASE</span>
        <button onClick={() => useAppStore.setState((s) => ({ language: s.language === 'ar' ? 'en' : 'ar' }))}>العربية / English</button>
      </div>
      <div className="p-4 sm:p-8 bg-cream min-h-screen"><div className="max-w-6xl mx-auto"><WorkspacesSettings /></div></div>
    </>
  );
}

useAppStore.setState({ initialized: true, currentUserId: id(1), language: 'en' });
void boot().then(() => createRoot(document.getElementById('root')!).render(<Preview />))
  .catch((e) => { document.getElementById('root')!.textContent = 'Preview failed: ' + String(e); });
