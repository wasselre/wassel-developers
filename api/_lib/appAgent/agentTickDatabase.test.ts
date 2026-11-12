/**
 * app-wa-agent-tick (migration 20261112500004) on the real migrations in a throwaway database:
 * the due check says yes only for work the claims would take, and the timer's own statement posts
 * nothing without due work, without the vault's secret or without the company's address.
 * pg_cron and pg_net are absent here; `net.http_post` and `vault.decrypted_secrets` are stand-ins
 * that record what would have been sent. Synthetic data only.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import type { PGlite } from '@electric-sql/pglite';
// @ts-expect-error A plain script helper, shared with no build.
import { bootAssistantDatabase, uuid } from '../../../scripts/lib/assistant-database.mjs';

const MIGRATION = readdirSync('supabase/migrations').find((n) => n.endsWith('_wa_agent_tick.sql'))!;
const SQL = readFileSync(`supabase/migrations/${MIGRATION}`, 'utf8');
/** The statement pg_cron would run every 5 seconds, exactly as the migration schedules it. */
const JOB = /\$job\$([\s\S]*?)\$job\$/.exec(SQL)![1]!;

let db: PGlite;
const q = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []) => (await db.query<T>(sql, args)).rows;
const scalar = async <T = unknown>(sql: string, args: unknown[] = []): Promise<T> => Object.values((await q<Record<string, T>>(sql, args))[0] ?? { v: null })[0] as T;
const json = (v: unknown) => (v && typeof v === 'object' ? JSON.stringify(v) : v);
const service = async <T>(run: () => Promise<T>): Promise<T> => { await db.exec('SET ROLE service_role'); try { return await run(); } finally { await db.exec('RESET ROLE'); } };
const call = (name: string, ...args: unknown[]) => scalar(`select public.${name}(${args.map((_, i) => `$${i + 1}`).join(',')})`, args.map(json));
const model = (name: string) => scalar<string>('select id from models where name=$1', [name]);
const insert = async (name: string, data: unknown, id: string = crypto.randomUUID()) => { await q('insert into records(id,model_id,data) values($1,$2,$3)', [id, await model(name), JSON.stringify(data)]); return id; };
const LINE = 'app_sales';

let seq = 9100;
async function customer() {
  const n = seq++;
  const digits = `96650${String(n).padStart(7, '0')}`;
  const client = await insert('clients', { client_name: `Client ${n}`, phone_number: `+${digits}`, initial_action: 'none' });
  const chat = `${digits}@c.us`;
  const record = await insert('chats', { client_link: client, wid: chat });
  const id = `m-${crypto.randomUUID()}`;
  await q('insert into chat_messages(id,device_id,chat_wid,conversation_record_id,flow,kind,body,date,send_source) values($1,$2,$3,$4,$5,$6,$7,$8,$9)', [id, LINE, chat, record, 'in', 'text', 'Need three bedrooms', new Date().toISOString(), null]);
  return { chat, message: id };
}
const due = () => service(() => call('app_wa_agent_due')) as Promise<boolean>;
const posts = () => scalar<number>('select count(*)::int from net_posts');
const tick = async () => { await db.exec(JOB); return posts(); };
const clear = () => db.exec(`update app_wa_agent_jobs set status='suppressed' where status in ('queued','running'); update app_wa_agent_outbox set status='cancelled' where status in ('pending','sending'); delete from net_posts;`);

beforeAll(async () => {
  db = await bootAssistantDatabase('./');
  await db.exec(`
    CREATE SCHEMA vault; CREATE TABLE vault.decrypted_secrets(name text PRIMARY KEY, decrypted_secret text);
    CREATE SCHEMA net; CREATE TABLE public.net_posts(url text, headers jsonb, body jsonb);
    CREATE FUNCTION net.http_post(url text, body jsonb DEFAULT '{}', params jsonb DEFAULT '{}', headers jsonb DEFAULT '{}', timeout_milliseconds integer DEFAULT 5000) RETURNS bigint
      LANGUAGE sql AS $$ INSERT INTO public.net_posts VALUES (url, headers, body); SELECT 1::bigint $$;
    INSERT INTO app_whatsapp_connections(session_name,expected_phone,purpose,pairing_enabled,paired_phone,inbound_enabled) VALUES ('${LINE}','+966500000000','sales',true,'+966500000000',true);`);
  await db.exec(SQL);
  const project = await insert('all_projects', { project_name: 'Synthetic Project' }, uuid(100));
  await q('insert into app_wa_agent_projects(project_id,enabled) values($1,true)', [project]);
  await q(`update app_wa_agent_policy set runtime_enabled=true, config=config||$1::jsonb`, [JSON.stringify({ mode: 'on', schedule_mode: 'always', max_turns: 20 })]);
}, 120_000);
afterAll(async () => { await db?.close(); });

describe('the timer is inert without work or without its secret', () => {
  it('is due for nothing in an empty database, and posts nothing even with the secret', async () => {
    await db.exec(`insert into vault.decrypted_secrets values ('app_origin','https://company.example.test/'),('wa_agent_tick_secret','${'s'.repeat(40)}')`);
    expect(await due()).toBe(false);
    expect(await tick()).toBe(0);
  });
  it('posts once for a queued turn, with the vault bearer, to the agent route', async () => {
    const c = await customer();
    expect((await service(() => call('app_wa_agent_enqueue', LINE, c.message)) as { queued: boolean }).queued).toBe(true);
    // The debounce has not passed yet: nothing the claim would take.
    expect(await due()).toBe(false);
    await q(`update app_wa_agent_jobs set run_after=now()-interval '1 second' where chat_wid=$1`, [c.chat]);
    expect(await due()).toBe(true);
    expect(await tick()).toBe(1);
    const [post] = await q<{ url: string; headers: Record<string, string>; body: unknown }>('select * from net_posts');
    expect(post).toEqual({ url: 'https://company.example.test/api/whatsapp/agent-turn', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${'s'.repeat(40)}` }, body: { action: 'tick' } });
    await clear();
  });
  it('posts nothing without the secret, or without the address, even with work due', async () => {
    const c = await customer();
    await service(() => call('app_wa_agent_enqueue', LINE, c.message));
    await q(`update app_wa_agent_jobs set run_after=now()-interval '1 second' where chat_wid=$1`, [c.chat]);
    expect(await due()).toBe(true);
    await db.exec(`delete from vault.decrypted_secrets where name='wa_agent_tick_secret'`);
    expect(await tick()).toBe(0);
    await db.exec(`insert into vault.decrypted_secrets values ('wa_agent_tick_secret','${'s'.repeat(40)}'); delete from vault.decrypted_secrets where name='app_origin'`);
    expect(await tick()).toBe(0);
    await db.exec(`insert into vault.decrypted_secrets values ('app_origin','https://company.example.test')`);
    await clear();
  });
  it('is not due for a turn on a dead line, or behind a turn already running in that chat', async () => {
    const c = await customer();
    await service(() => call('app_wa_agent_enqueue', LINE, c.message));
    await q(`update app_wa_agent_jobs set run_after=now()-interval '1 second' where chat_wid=$1`, [c.chat]);
    await q(`insert into app_whatsapp_line_state(session_name,status,status_at,down_since) values($1,'STOPPED',now(),now())
      on conflict (session_name) do update set down_since=now(), status='STOPPED'`, [LINE]);
    expect(await due()).toBe(false);
    await q(`update app_whatsapp_line_state set down_since=null, status='WORKING' where session_name=$1`, [LINE]);
    expect(await due()).toBe(true);
    const job = await q<{ session: string; chat_wid: string }>(`select session,chat_wid from app_wa_agent_jobs where chat_wid=$1 and status='queued'`, [c.chat]);
    await q(`insert into app_wa_agent_jobs(session,chat_wid,status,run_after) values($1,$2,'running',now())`, [job[0]!.session, job[0]!.chat_wid]);
    expect(await due()).toBe(false);
    await clear();
  });
  it('is due for a pending delivery, but not one held behind an uncertain send', async () => {
    const c = await customer();
    await service(() => call('app_wa_agent_enqueue', LINE, c.message));
    await q(`update app_wa_agent_jobs set run_after=now()-interval '1 second' where chat_wid=$1`, [c.chat]);
    const job = await service(() => call('app_wa_agent_claim')) as { id: string; token: string };
    await service(() => call('app_wa_agent_commit', job.id, job.token, { reply: 'Happy to help.', actions: [], language: 'en' }));
    expect(await scalar(`select count(*)::int from app_wa_agent_outbox where chat_wid=$1 and status='pending'`, [c.chat])).toBeGreaterThan(0);
    expect(await due()).toBe(true);
    const first = await q<{ job_id: string; session: string; client_id: string; conversation_version: number }>(`select job_id,session,client_id,conversation_version from app_wa_agent_outbox where chat_wid=$1 limit 1`, [c.chat]);
    await q(`insert into app_wa_agent_outbox(job_id,session,chat_wid,client_id,sequence,payload,conversation_version,status) values($1,$2,$3,$4,99,'{}',$5,'uncertain')`,
      [first[0]!.job_id, first[0]!.session, c.chat, first[0]!.client_id, first[0]!.conversation_version]);
    expect(await due()).toBe(false);
    expect(await tick()).toBe(0);
    await clear();
  });
  it('the due check is for the server only', async () => {
    await db.exec('SET ROLE authenticated');
    try { await expect(call('app_wa_agent_due')).rejects.toThrow(/permission denied/); } finally { await db.exec('RESET ROLE'); }
  });
});
