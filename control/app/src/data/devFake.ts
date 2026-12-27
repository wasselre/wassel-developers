// The development space in sample-data mode: the real control chain on an in-browser PGlite, so every screen runs
// the same database rules as wd-control. Loaded only when HQ has no control project (see fakeHq.ts). Nothing here
// leaves the page; stored files are kept in memory until reload.
import { seedFlows } from './flowsFake';
import { seedProducts } from './productsFake';
import { seedSales } from './salesFake';
import type { RpcResult } from './hq';

export const FAKE_OPERATOR = '00000000-0000-4000-8000-000000000999';
const PRODUCT_OWNER = '00000000-0000-4000-8000-000000000998';

type Db = {
  exec: (sql: string) => Promise<unknown>;
  query: <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<{ rows: T[] }>;
};

const migrationFiles = import.meta.glob('../../../supabase/migrations/*.sql', { query: '?raw', import: 'default' }) as Record<string, () => Promise<string>>;

const STUBS = `
  CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
  CREATE SCHEMA storage;
  CREATE TABLE storage.buckets(id text PRIMARY KEY, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  CREATE TABLE storage.objects(id uuid DEFAULT gen_random_uuid(), bucket_id text, name text);
  ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
  GRANT USAGE ON SCHEMA storage TO authenticated, anon, service_role;
  GRANT SELECT, INSERT, DELETE ON storage.objects TO authenticated;
  CREATE SCHEMA auth;
  CREATE TABLE auth.users(id uuid PRIMARY KEY, banned_until timestamptz, last_sign_in_at timestamptz);
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.auth_uid', true), '')::uuid $$;
  CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('test.jwt', true), ''), '{}')::jsonb $$;
  GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;
`;

async function boot(keys: readonly string[]): Promise<Db> {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite() as unknown as Db;
  await db.exec(STUBS);
  const names = Object.keys(migrationFiles).sort();
  for (const name of names) await db.exec(await migrationFiles[name]!());
  await db.query(`INSERT INTO auth.users VALUES ($1), ($2)`, [FAKE_OPERATOR, PRODUCT_OWNER]);
  await db.query(`INSERT INTO public.fleet_operators(user_id, email) VALUES ($1, 'owner@example.test'), ($2, 'product@example.test')`, [FAKE_OPERATOR, PRODUCT_OWNER]);
  await db.query(`INSERT INTO public.fleet_operator_permissions(user_id, key) SELECT $1, unnest($2::text[])`, [FAKE_OPERATOR, [...keys]]);
  await db.query(`INSERT INTO public.fleet_operator_permissions(user_id, key) VALUES ($1, 'hq.dev.use')`, [PRODUCT_OWNER]);
  // The sample map is written as the signed-in operator; one signed in without the development space (a sales-only
  // sample) holds it only while it is written, so the other sample areas still load.
  await db.query(`INSERT INTO public.fleet_operator_permissions(user_id, key) VALUES ($1, 'hq.dev.use') ON CONFLICT DO NOTHING`, [FAKE_OPERATOR]);
  try {
    await seed(db);
  } finally {
    if (!keys.includes('hq.dev.use')) await db.query(`DELETE FROM public.fleet_operator_permissions WHERE user_id = $1 AND key = 'hq.dev.use'`, [FAKE_OPERATOR]);
  }
  await seedProducts(db, FAKE_OPERATOR, PRODUCT_OWNER, keys);
  // The sample flow is written by the product owner, who always holds the development space here.
  await seedFlows(db, PRODUCT_OWNER);
  // Sample sales companies, people, contacts, brokers and referrals (docs/hq/sales.md).
  await seedSales(db, FAKE_OPERATOR);
  return db;
}

const run = async (db: Db, op: string, args: Record<string, unknown>, actor = FAKE_OPERATOR, via = 'app') =>
  (await db.query<{ r: any }>(`SELECT control_private.hq_dev_run($1, $2, $3, $4::jsonb) AS r`, [actor, via, op, JSON.stringify(args)])).rows[0]!.r;

/** A small Property Management map so every screen has something to show. Synthetic, no real company or person. */
async function seed(db: Db) {
  await run(db, 'screens.sync', { items: [
    { key: 'property_management', kind: 'page', workspace: 'property', route: '/property-management', labelEn: 'Property management', labelAr: 'إدارة الأملاك' },
    { key: 'pm_today', kind: 'tab', workspace: 'property', route: '/property-management/today', labelEn: 'Today', labelAr: 'اليوم' },
    { key: 'pm_properties', kind: 'tab', workspace: 'property', route: '/property-management/properties', labelEn: 'Properties', labelAr: 'العقارات' },
    { key: 'pm_people', kind: 'tab', workspace: 'property', route: '/property-management/people', labelEn: 'People', labelAr: 'الأشخاص' },
    { key: 'pm_agreements', kind: 'tab', workspace: 'property', route: '/property-management/agreements', labelEn: 'Agreements', labelAr: 'العقود' },
    { key: 'pm_money', kind: 'tab', workspace: 'property', route: '/property-management/money', labelEn: 'Money', labelAr: 'المال' },
    { key: 'sales_workspace', kind: 'page', workspace: 'sales', route: '/sales-workspace', labelEn: 'Sales', labelAr: 'المبيعات' },
    { key: 'sw_clients', kind: 'tab', workspace: 'sales', route: '/sales-workspace/clients', labelEn: 'Clients (Sales)', labelAr: 'العملاء — المبيعات' },
  ], release: 'sample' }, FAKE_OPERATOR, 'connector');
  await run(db, 'screen.view_save', { pageKey: 'pm_agreements', name: 'renew-dialog', labelEn: 'Renew a lease', labelAr: 'تجديد العقد', viewKind: 'dialog' });

  const rent = await run(db, 'process.save', { workspace: 'property', title: 'تحصيل الإيجار', description: 'من إصدار الفاتورة حتى تسجيل الدفعة وإبلاغ المالك.', status: 'not_usable', statusNote: 'تسجيل الدفعات النقدية غير متاح.' });
  await run(db, 'process.save', { workspace: 'property', title: 'متابعة المتأخرات', parentId: rent.id });
  const lease = await run(db, 'process.save', { workspace: 'property', title: 'تجديد عقد الإيجار' });
  await run(db, 'process.save', { workspace: 'property', title: 'طلبات الصيانة' });
  const s1 = await run(db, 'step.save', { processId: rent.id, title: 'إصدار فاتورة الإيجار', roles: ['المحاسب'], rules: 'تصدر الفاتورة قبل الاستحقاق بسبعة أيام.', exceptions: ['المستأجر يدفع نقداً في المكتب'], x: 0, y: 0 });
  const s2 = await run(db, 'step.save', { processId: rent.id, title: 'تسجيل الدفعة', roles: ['المحاسب'], after: s1.id, x: 320, y: 0 });
  await run(db, 'step.save', { processId: rent.id, title: 'إبلاغ المالك', roles: ['مدير العقار'], after: s2.id, x: 640, y: 0 });
  await run(db, 'step.screens', { stepId: s1.id, add: ['pm_money'] });
  await run(db, 'step.screens', { stepId: s2.id, add: ['pm_money', 'pm_agreements'] });
  const l1 = await run(db, 'step.save', { processId: lease.id, title: 'تنبيه قبل انتهاء العقد', roles: ['مدير العقار'], x: 0, y: 0 });
  await run(db, 'step.save', { processId: lease.id, title: 'الاتفاق على السعر الجديد', after: l1.id, x: 320, y: 0 });
  await run(db, 'step.screens', { stepId: l1.id, add: ['pm_agreements/renew-dialog'] });

  const person = await run(db, 'source.save', { kind: 'person', title: 'مدير مكتب إدارة أملاك (نموذج)', details: { role: 'مدير المكتب', person_kind: 'operator' }, consent: { status: 'given', how: 'verbal', on: '2026-11-20', note: '' }, links: [{ kind: 'workspace', id: 'property' }] });
  await run(db, 'source.save', { kind: 'competitor', title: 'منافس نموذجي لإدارة الأملاك', url: 'https://example.com', details: { sites: [{ url: 'https://example.com', label: 'الموقع' }] }, links: [{ kind: 'workspace', id: 'property' }, { kind: 'process', id: rent.id }] });
  await run(db, 'source.save', { kind: 'interview', title: 'مقابلة عن التحصيل النقدي (نموذج)', details: { person_source: person.id, held_on: '2026-11-20', medium: 'in_person' }, summary: 'يدفع ثلث المستأجرين نقداً في المكتب.', links: [{ kind: 'step', id: s2.id }] });
  await run(db, 'process.save', { id: lease.id, confirmed: true, confirmedSource: person.id, status: 'works' });

  await run(db, 'ticket.save', { workspace: 'property', title: 'تسجيل الدفعة النقدية', problem: 'لا يوجد طريقة لتسجيل دفعة نقدية استلمها المكتب.', checkText: 'سجّل دفعة نقدية لمستأجر في شركة الاختبار وتأكد من ظهورها في كشف المالك.', targets: [{ kind: 'step', id: s2.id }], assignee: PRODUCT_OWNER });
  await run(db, 'ticket.save', { workspace: 'property', title: 'التنبيه قبل انتهاء العقد', problem: 'لا يصل تنبيه لمدير العقار.', targets: [{ kind: 'process', id: lease.id }] });
}

// The sales calls (data/sales.ts): each argument with its type, in the order of the database function.
const SALES_CALLS: Record<string, [string, 'uuid' | 'jsonb' | 'text' | 'bigint' | 'date' | 'uuid[]' | 'boolean'][]> = {
  hq_sales_list: [], hq_sales_prospect: [['p_id', 'uuid']], hq_sales_prospect_save: [['p_id', 'uuid'], ['p_fields', 'jsonb']],
  hq_sales_activity_add: [['p_prospect', 'uuid'], ['p_activity', 'jsonb']],
  hq_sales_contact_save: [['p_prospect', 'uuid'], ['p_id', 'uuid'], ['p_contact', 'jsonb']], hq_sales_contact_delete: [['p_id', 'uuid']],
  hq_sales_brokers: [], hq_sales_broker_save: [['p_id', 'uuid'], ['p_broker', 'jsonb']],
  hq_sales_referral_save: [['p_prospect', 'uuid'], ['p_broker', 'uuid'], ['p_referral', 'jsonb']], hq_sales_referral_delete: [['p_id', 'uuid']],
  hq_sales_referral_unpay: [['p_id', 'uuid'], ['p_reason', 'text']],
  hq_sales_geo: [['p_level', 'text'], ['p_parent', 'uuid']],
  hq_sales_file_reserve: [['p_prospect', 'uuid'], ['p_name', 'text']], hq_sales_file_register: [['p_prospect', 'uuid'], ['p_file', 'jsonb']],
  hq_sales_file_get: [['p_id', 'uuid']], hq_sales_activity_outcome: [['p_id', 'bigint'], ['p_outcome', 'text']],
  hq_sales_visits: [['p_day', 'date'], ['p_user', 'uuid']], hq_sales_visit_add: [['p_day', 'date'], ['p_prospects', 'uuid[]'], ['p_user', 'uuid']],
  hq_sales_followups: [], hq_sales_next_save: [['p_prospect', 'uuid'], ['p_next', 'jsonb']],
  hq_sales_visit_remove: [['p_id', 'uuid']], hq_sales_visit_move: [['p_id', 'uuid'], ['p_day', 'date']], hq_sales_visit_drop: [['p_id', 'uuid'], ['p_undo', 'boolean']],
};

type Bucket = 'hq-dev' | 'hq-sales';

type FakeStorage = {
    upload: (path: string, file: Blob) => Promise<{ data: unknown; error: unknown }>;
    remove: (paths: string[]) => Promise<{ data: unknown; error: unknown }>;
    download: (path: string) => Promise<{ data: Blob | null; error: unknown }>;
    createSignedUrls: (paths: string[], seconds: number) => Promise<{ data: { path: string; signedUrl: string }[] | null; error: unknown }>;
};

export type DevFake = {
  rpc: (name: string, args: Record<string, unknown>) => Promise<RpcResult>;
  storage: FakeStorage;
  /** The development space's bucket, or the sales area's (hq-sales). */
  storageFor: (bucket: Bucket) => FakeStorage;
  functions: { invoke: (name: string, options: { body: Record<string, unknown> }) => Promise<{ data: any; error: any }> };
};

export function createDevFake(keys: readonly string[]): DevFake {
  let ready: Promise<Db> | null = null;
  const db = () => (ready ??= boot(keys));
  const blobs = new Map<string, Blob>();
  const links = new Map<string, string>();
  let queue = Promise.resolve();

  /** One statement at a time as the signed-in operator with the second factor, like the browser's own session. */
  async function asOperator<T>(work: (d: Db) => Promise<T>): Promise<T> {
    const d = await db();
    const next = queue.then(async () => {
      await d.query(`SELECT set_config('test.auth_uid', $1, false), set_config('test.jwt', $2, false)`, [FAKE_OPERATOR, JSON.stringify({ sub: FAKE_OPERATOR, aal: 'aal2' })]);
      await d.exec('SET ROLE authenticated');
      try {
        return await work(d);
      } finally {
        await d.exec('RESET ROLE');
      }
    });
    queue = next.then(() => undefined, () => undefined);
    return next;
  }

  function storageFor(bucket: Bucket): FakeStorage {
    return {
      async upload(path, file) {
        try {
          await asOperator((d) => d.query(`INSERT INTO storage.objects(bucket_id, name) VALUES ('${bucket}', $1)`, [path]));
          blobs.set(path, file);
          return { data: { path }, error: null };
        } catch (error) {
          return { data: null, error };
        }
      },
      async remove(paths) {
        await asOperator((d) => d.query(`DELETE FROM storage.objects WHERE bucket_id = '${bucket}' AND name = ANY($1::text[])`, [paths]));
        for (const path of paths) blobs.delete(path);
        return { data: paths, error: null };
      },
      async download(path) {
        const visible = await asOperator((d) => d.query(`SELECT 1 FROM storage.objects WHERE bucket_id = '${bucket}' AND name = $1`, [path]));
        const blob = blobs.get(path);
        return visible.rows.length && blob ? { data: blob, error: null } : { data: null, error: new Error('not_found') };
      },
      async createSignedUrls(paths) {
        const visible = await asOperator((d) => d.query<{ name: string }>(`SELECT name FROM storage.objects WHERE bucket_id = '${bucket}' AND name = ANY($1::text[])`, [paths]));
        const data = visible.rows.filter((row) => blobs.has(row.name)).map((row) => {
          let link = links.get(row.name);
          if (!link && typeof URL.createObjectURL === 'function') {
            link = URL.createObjectURL(blobs.get(row.name)!);
            links.set(row.name, link);
          }
          return { path: row.name, signedUrl: link ?? `blob:sample/${row.name}` };
        });
        return { data, error: null };
      },
    };
  }

  const failure = (error: unknown): RpcResult => {
    const e = error as { code?: string; message?: string; detail?: string };
    return { data: null, error: { code: e.code, message: e.message, details: e.detail } };
  };

  return {
    async rpc(name, args) {
      const params: Record<string, string[]> = {
        hq_products: ['p_op', 'p_args'], hq_dev: ['p_op', 'p_args'], hq_dev_goals: ['p_op', 'p_args'], hq_dev_flows: ['p_op', 'p_args'], hq_dev_tokens_list: [], hq_dev_token_create: ['p_label', 'p_days'], hq_dev_token_revoke: ['p_id'],
      };
      const sales = SALES_CALLS[name];
      if (sales) {
        try {
          const values = sales.map(([key, type]) => type === 'jsonb' ? JSON.stringify(args[key] ?? null) : args[key] ?? null);
          const cast = sales.map(([, type], index) => `$${index + 1}::${type}`);
          const rows = await asOperator((d) => d.query<{ r: unknown }>(`SELECT public.${name}(${cast.join(', ')}) AS r`, values));
          return { data: rows.rows[0]?.r ?? null, error: null };
        } catch (error) {
          return failure(error);
        }
      }
      const order = params[name];
      if (!order) return { data: null, error: { code: 'P0001', message: 'unknown_request' } };
      try {
        const values = order.map((key) => key === 'p_args' ? JSON.stringify(args[key] ?? {}) : args[key]);
        const cast = order.map((key, index) => `$${index + 1}${key === 'p_args' ? '::jsonb' : key === 'p_days' ? '::integer' : key === 'p_id' ? '::uuid' : ''}`);
        const rows = await asOperator((d) => d.query<{ r: unknown }>(`SELECT public.${name}(${cast.join(', ')}) AS r`, values));
        return { data: rows.rows[0]?.r ?? null, error: null };
      } catch (error) {
        return failure(error);
      }
    },
    storage: storageFor('hq-dev'),
    storageFor,
    functions: {
      async invoke(name, options) {
        if (name === 'hq-dev/api') {
          // As the hq-dev function does: the operation as the operator, then the stored copies it let go are removed.
          const body = options.body as { op?: string; args?: Record<string, unknown>; area?: string };
          // As the function does: area "products" and "flows" have their own entry points.
          const entry = body.area === 'flows' ? 'hq_dev_flows' : body.area === 'products' ? 'hq_products' : 'hq_dev';
          try {
            const rows = await asOperator((d) => d.query<{ r: any }>(`SELECT public.${entry}($1, $2::jsonb) AS r`, [body.op, JSON.stringify(body.args ?? {})])); // eslint-disable-line @typescript-eslint/no-explicit-any
            const result = rows.rows[0]?.r;
            const paths = [...(result?.paths ?? []), ...(result?.replaced ?? []), ...(body.op === 'file.delete' && result?.path ? [result.path] : [])];
            if (paths.length) {
              const d = await db();
              await d.query(`DELETE FROM storage.objects WHERE bucket_id = 'hq-dev' AND name = ANY($1::text[])`, [paths]);
              for (const path of paths) blobs.delete(path);
            }
            return { data: { result }, error: null };
          } catch (error) {
            const code = /^[a-z_]+$/.test((error as Error).message ?? '') ? (error as Error).message : 'failed';
            return { data: null, error: { context: { json: async () => ({ error: code }) } } };
          }
        }
        // The sales area's helpers (hq-sales function): a link to a file, and letting a file go with its stored copy.
        if (name === 'hq-sales/file-url' || name === 'hq-sales/file-delete') {
          const id = (options.body as { id?: string }).id ?? null;
          try {
            if (name === 'hq-sales/file-delete') {
              const rows = await asOperator((d) => d.query<{ r: any }>(`SELECT public.hq_sales_file_delete($1::uuid) AS r`, [id])); // eslint-disable-line @typescript-eslint/no-explicit-any
              const path = rows.rows[0]?.r?.path;
              if (path) {
                // As the function does with its service role: the stored copy goes, whoever uploaded it.
                const d = await db();
                await d.query(`DELETE FROM storage.objects WHERE bucket_id = 'hq-sales' AND name = $1`, [path]);
                blobs.delete(path);
              }
              return { data: { result: { deleted: rows.rows[0]?.r?.deleted ?? null } }, error: null };
            }
            const rows = await asOperator((d) => d.query<{ r: any }>(`SELECT public.hq_sales_file_get($1::uuid) AS r`, [id])); // eslint-disable-line @typescript-eslint/no-explicit-any
            const file = rows.rows[0]?.r;
            const links = await storageFor('hq-sales').createSignedUrls([file.path], 600);
            const url = links.data?.[0]?.signedUrl;
            if (!url) return { data: null, error: { context: { json: async () => ({ error: 'file_not_stored' }) } } };
            return { data: { result: { url, name: file.name, mime: file.mime, size: file.size } }, error: null };
          } catch (error) {
            const code = /^[a-z_]+$/.test((error as Error).message ?? '') ? (error as Error).message : 'failed';
            return { data: null, error: { context: { json: async () => ({ error: code }) } } };
          }
        }
        // Sample mode has no transcriber: say so, as the real function does without its key.
        return { data: null, error: { context: { json: async () => ({ error: 'transcription_not_set_up' }) } } };
      },
    },
  };
}
