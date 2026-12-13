/** The stop's test database: the real migrations in a throwaway PGlite, and a small supabase client over it. */
import { readdirSync, readFileSync } from 'node:fs';
import type { PGlite } from '@electric-sql/pglite';
// @ts-expect-error A plain script helper, shared with no build.
import { bootAssistantDatabase } from '../../../scripts/lib/assistant-database.mjs';
import { prepareSignupDatabase } from './signupTestDatabase';

const migration = (name: string) => readFileSync(`supabase/migrations/${name}`, 'utf8');
export const STOP_MIGRATION = () => migration('20261214100100_whatsapp_stop_everywhere.sql') + migration('20261214200100_whatsapp_stop_confirmation_owed.sql') + migration('20261216170100_whatsapp_stop_confirmation_next.sql');

/** What the assistant's later migrations need and the shared chain leaves out, as retiredClient.test.ts boots it. */
const ASSISTANT_NEEDS = `
  CREATE TABLE IF NOT EXISTS public.app_project_payment_plans (project_id uuid PRIMARY KEY, plans jsonb NOT NULL DEFAULT '[]', updated_at timestamptz DEFAULT now(), updated_by uuid);
  CREATE TABLE IF NOT EXISTS public.app_project_buildings (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id uuid NOT NULL, name text NOT NULL, phase text, floors integer, handover_date date, sort integer NOT NULL DEFAULT 0, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now());
  CREATE TABLE IF NOT EXISTS public.app_project_messages (project_id uuid PRIMARY KEY, body_ar text, body_en text, file_ids uuid[] NOT NULL DEFAULT '{}', source text, updated_at timestamptz DEFAULT now(), updated_by uuid);
  CREATE TABLE IF NOT EXISTS public.chat_message_projects (message_wid text PRIMARY KEY, chat_wid text NOT NULL, project_id uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
  CREATE TABLE IF NOT EXISTS public.client_project_interest (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), client_id uuid NOT NULL, project_id uuid NOT NULL, source text NOT NULL, score integer, chat_wid text, suggestion_id uuid,
    detected_at timestamptz NOT NULL DEFAULT now(), portal_done_at timestamptz, portal_result jsonb, officer_done_at timestamptz, officer_result jsonb);
  CREATE TABLE IF NOT EXISTS public.app_site_leads (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), client_id uuid, data jsonb);
  CREATE TABLE IF NOT EXISTS public.file_links (file_id uuid NOT NULL, record_id uuid NOT NULL);
  CREATE TABLE IF NOT EXISTS public.app_project_type_plans (project_id uuid NOT NULL, unit_model text NOT NULL, file_id uuid NOT NULL, updated_at timestamptz DEFAULT now(), updated_by uuid, PRIMARY KEY (project_id, unit_model));
  ALTER TABLE public.files ADD COLUMN IF NOT EXISTS primary_category text, ADD COLUMN IF NOT EXISTS title text, ADD COLUMN IF NOT EXISTS size_bytes bigint;
  CREATE OR REPLACE FUNCTION app_private.call_task_types() RETURNS text[] LANGUAGE sql IMMUTABLE AS $f$ SELECT ARRAY['appointment_booking_call','follow_up_call_after_visit','evening_intro_call','promised_answer','no_show_recovery_call',
    'missed_call_callback','appointment_confirmation_call','same_day_appointment_confirmation'] $f$;
  CREATE SCHEMA IF NOT EXISTS net;
  CREATE OR REPLACE FUNCTION net.http_post(url text, body jsonb DEFAULT '{}', params jsonb DEFAULT '{}', headers jsonb DEFAULT '{}', timeout_milliseconds integer DEFAULT 5000) RETURNS bigint LANGUAGE sql AS $f$ SELECT 1::bigint $f$;
  CREATE OR REPLACE FUNCTION app_private.pm_property_contact(uuid,text) RETURNS boolean LANGUAGE sql STABLE AS $f$ SELECT false $f$;
  ALTER TABLE app_whatsapp_connections ADD COLUMN IF NOT EXISTS provider text NOT NULL DEFAULT 'waha', ADD COLUMN IF NOT EXISTS owner_user_id uuid;
  ALTER TABLE public.chat_messages ADD COLUMN IF NOT EXISTS subtype text, ADD COLUMN IF NOT EXISTS from_phone text, ADD COLUMN IF NOT EXISTS to_phone text, ADD COLUMN IF NOT EXISTS media_file_id text,
    ADD COLUMN IF NOT EXISTS media_mime text, ADD COLUMN IF NOT EXISTS media_size bigint, ADD COLUMN IF NOT EXISTS reference text, ADD COLUMN IF NOT EXISTS quoted jsonb, ADD COLUMN IF NOT EXISTS meta jsonb;`;
const BLOCK_REASONS = '_whatsapp_agent_block_reasons.sql';
/**
 * The shared chain ran these already, but BLOCK_REASONS, which is older and not in it, writes wa_agent_block afresh.
 * Their changes to that one function are applied again after it, as in a company's own order.
 */
const BLOCK_CHANGES = ['20261207180000_assistant_opt_out_everywhere.sql', '20261207190000_assistant_cap_handover_ack.sql', '20261208700000_assistant_pause_per_line.sql'];
const BLOCK_PATCH = /SELECT pg_temp\.fn_patch\('app_private\.wa_agent_block\([\s\S]*?\$p\$\);/g;
const ASSISTANT_LATER = ['_wa_agent_tick.sql', '_whatsapp_phone_reminder.sql', '_whatsapp_line_failure_kind.sql', '_whatsapp_line_restrictions.sql', BLOCK_REASONS, '_reservation_requests.sql'];

/** Official lines, broadcasts, flows and the assistant with its way back, up to just before the stop's own migration. */
export async function bootBeforeStop(): Promise<PGlite> {
  const db = await bootAssistantDatabase('./') as PGlite;
  await prepareSignupDatabase(db);
  for (const name of ['20261112701000_whatsapp_broadcast_settle_late.sql', '20261112701200_whatsapp_broadcast_spend.sql']) await db.exec(migration(name));
  await db.exec(ASSISTANT_NEEDS);
  for (const name of readdirSync('supabase/migrations').sort()) {
    if (name < '20261214' && (ASSISTANT_LATER.some((end) => name.endsWith(end)) || (name >= '20261209300000' && /_wa_agent_/.test(name) && !name.endsWith('_wa_agent_settings_simple.sql')))) await db.exec(migration(name));
    if (name.endsWith(BLOCK_REASONS)) for (const later of BLOCK_CHANGES) for (const patch of migration(later).match(BLOCK_PATCH)!) await db.exec(patch);
  }
  for (const name of ['20261213170000_whatsapp_broadcasts_skip_retired.sql', '20261214100000_wa_agent_opt_back.sql']) await db.exec(migration(name));
  return db;
}

type Row = Record<string, unknown>;
type Answer = { data: unknown; error: { message: string; code?: string } | null };
/** The part of supabase-js the flow runner and the stop use, on the test database. What `broken` names answers an error. */
export function supabaseOver(db: () => PGlite, broken: Set<string> = new Set()) {
  const value = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? JSON.stringify(v) : v);
  const run = async (name: string, work: () => Promise<unknown>): Promise<Answer> => {
    if (broken.has(name)) return { data: null, error: { message: `${name} is down` } };
    try { return { data: await work(), error: null }; } catch (err) { const e = err as Error & { code?: string }; return { data: null, error: { message: e.message, code: e.code } }; }
  };
  return {
    rpc: (name: string, args: Row = {}) => run(name, async () => {
      const keys = Object.keys(args);
      const rows = (await db().query<Row>(`select * from public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')})`, keys.map((k) => value(args[k])))).rows;
      const first = rows[0];
      return rows.length === 1 && first && Object.keys(first).length === 1 && name in first ? first[name] : rows;
    }),
    from(table: string) {
      const params: unknown[] = [];
      const where: string[] = [];
      let order = '', limit = '', columns = '*', conflict = '';
      let verb: 'select' | 'insert' | 'update' | 'delete' = 'select';
      let row: Row = {};
      let one: 'maybe' | 'single' | null = null;
      const put = (v: unknown) => { params.push(value(v)); return `$${params.length}`; };
      const execute = () => run(table, async () => {
        if (columns.includes('!inner')) return [];
        const filter = where.length ? ` where ${where.join(' and ')}` : '';
        let sql = `select ${columns} from public.${table}${filter}${order}${limit}`;
        if (verb === 'delete') sql = `delete from public.${table}${filter} returning *`;
        if (verb === 'update') sql = `update public.${table} set ${Object.entries(row).map(([k, v]) => `${k} = ${put(v)}`).join(', ')}${filter} returning *`;
        if (verb === 'insert') sql = `insert into public.${table}(${Object.keys(row).join(', ')}) values (${Object.values(row).map(put).join(', ')})${conflict} returning *`;
        const rows = (await db().query(sql, params)).rows;
        if (one === 'single' && rows.length !== 1) throw new Error(`${rows.length} rows`);
        return one ? rows[0] ?? null : rows;
      });
      const chain = {
        select: (c = '*') => { if (verb === 'select') columns = c; return chain; },
        insert: (r: Row) => { verb = 'insert'; row = r; return chain; },
        upsert: (r: Row, o: { onConflict: string }) => { verb = 'insert'; row = r; conflict = ` on conflict (${o.onConflict}) do nothing`; return chain; },
        update: (r: Row) => { verb = 'update'; row = r; return chain; },
        delete: () => { verb = 'delete'; return chain; },
        eq: (c: string, v: unknown) => { where.push(`${c} = ${put(v)}`); return chain; },
        neq: (c: string, v: unknown) => { where.push(`${c} <> ${put(v)}`); return chain; },
        gte: (c: string, v: unknown) => { where.push(`${c} >= ${put(v)}`); return chain; },
        like: (c: string, v: unknown) => { where.push(`${c} like ${put(v)}`); return chain; },
        in: (c: string, v: unknown[]) => { where.push(`${c} = any (${put(v)})`); return chain; },
        is: (c: string, _v: null) => { where.push(`${c} is null`); return chain; },
        not: (c: string, _op: string, _v: null) => { where.push(`${c} is not null`); return chain; },
        order: (c: string, o: { ascending?: boolean } = {}) => { order += `${order ? ',' : ' order by'} ${c}${o.ascending === false ? ' desc' : ''}`; return chain; },
        limit: (n: number) => { limit = ` limit ${n}`; return chain; },
        maybeSingle: () => { one = 'maybe'; return chain; },
        single: () => { one = 'single'; return chain; },
        then: (done: (a: Answer) => unknown, failed?: (e: unknown) => unknown) => execute().then(done, failed),
      };
      return chain;
    },
  };
}
