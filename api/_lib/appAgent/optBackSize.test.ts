/**
 * The way back on a company with many conversations: 12,000 chats, the live index on a chat's number and the live rule
 * for who may read a record. A stop, START and a person's undo each read a handful of records, never all of them.
 * The measure is the rows Postgres reads, so a busy computer does not change the result. Synthetic data only.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import type { PGlite } from '@electric-sql/pglite';
// @ts-expect-error A plain script helper, shared with no build.
import { bootAssistantLatestDatabase, PEOPLE, uuid } from '../../../scripts/lib/assistant-database.mjs';

const CHATS = 12_000;
let db: PGlite;
const q = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []) => (await db.query<T>(sql, args)).rows;
const scalar = async <T = unknown>(sql: string, args: unknown[] = []): Promise<T> => Object.values((await q<Record<string, T>>(sql, args))[0] ?? { v: null })[0] as T;
const migration = (name: string) => readFileSync(`supabase/migrations/${name}`, 'utf8');

beforeAll(async () => {
  db = await bootAssistantLatestDatabase('./');
  // Who may read a record, as companies have it: the rule and its functions from their own migrations, in order.
  for (const name of ['20261012150100_sales_read_all_fast.sql', '20261019130454_sales_read_scope_once.sql']) await db.exec(migration(name));
  const last = migration('20261117950000_geography_view.sql');
  await db.exec(last.slice(last.indexOf('CREATE OR REPLACE FUNCTION app_private.sales_model_ids'), last.indexOf('$function$;', last.indexOf('sales_model_ids')) + 11));
  await db.exec(`GRANT EXECUTE ON FUNCTION app_private.sales_id(jsonb) TO authenticated;
    CREATE INDEX IF NOT EXISTS idx_records_model_id ON public.records USING btree (model_id);
    CREATE INDEX IF NOT EXISTS records_wid_idx ON public.records USING btree (((data ->> 'wid'::text)));
    INSERT INTO app_whatsapp_connections(session_name,expected_phone,purpose,pairing_enabled,paired_phone,inbound_enabled) VALUES ('app_sales','+12025550100','sales',true,'+12025550100',true)`);
  await db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${PEOPLE.owner}',false)`);
  const sales = await scalar<string>(`select id from app_workspaces where kind='sales'`);
  await scalar('select public.app_access_save($1,$2,$3)', [sales, 'member_save', JSON.stringify({ user_id: PEOPLE.agent, role_ids: [await scalar(`select id from app_workspace_roles where workspace_id=$1 and key='agent'`, [sales])] })]);
  await db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false)`);
  await q(`insert into records(id,model_id,data) values($1,(select id from models where name='all_projects'),'{"project_name":"Synthetic Heights"}')`, [uuid(3400)]);
  await q('insert into app_wa_agent_projects(project_id,enabled) values($1,true)', [uuid(3400)]);
  await q(`update app_wa_agent_policy set config=config||'{"mode":"on","schedule_mode":"always","max_turns":40}'`);
  // Every second chat belongs to the salesperson's own clients; two chats a client.
  await db.exec(`SET session_replication_role=replica;
    CREATE TEMP TABLE person AS SELECT g, gen_random_uuid() id FROM generate_series(0, ${CHATS / 2 - 1}) g;
    INSERT INTO records(id,model_id,data) SELECT id,(SELECT id FROM models WHERE name='clients'),jsonb_build_object('client_name','Client '||g,'client_owner',(SELECT id FROM users WHERE auth_uid=CASE WHEN g%2=0 THEN '${PEOPLE.agent}'::uuid ELSE '${PEOPLE.manager}'::uuid END)) FROM person;
    INSERT INTO records(id,model_id,data) SELECT gen_random_uuid(),(SELECT id FROM models WHERE name='chats'),jsonb_build_object('wid','1202'||lpad((g*2+k)::text,7,'0')||'@c.us','client_link',id) FROM person, generate_series(0,1) k;
    SET session_replication_role=origin; ANALYZE public.records;`);
}, 240_000);
afterAll(async () => { await db?.close(); });

const chatsOf = (g: number) => [0, 1].map((k) => `1202${String(g * 2 + k).padStart(7, '0')}@c.us`) as [string, string];
/** Runs it in one transaction and says how many rows of `records` Postgres read for it. */
async function reading(run: () => Promise<unknown>): Promise<{ answer: unknown; read: number; scans: number }> {
  const count = () => q<{ read: number; scans: number }>(`select (seq_tup_read+coalesce(idx_tup_fetch,0))::int read, seq_scan::int scans from pg_stat_xact_user_tables where relid='public.records'::regclass`).then((r) => r[0] ?? { read: 0, scans: 0 });
  await db.exec('BEGIN');
  const before = await count();
  const answer = await run();
  await db.exec('RESET ROLE');
  const after = await count();
  await db.exec('COMMIT');
  return { answer, read: after.read - before.read, scans: after.scans - before.scans };
}
const FEW = 300;
const list = (chats: string[]) => scalar<number>('select count(*)::int from app_whatsapp_opt_outs where chat_wid=any($1)', [chats]);
const stopBoth = (chats: string[]) => q(`insert into app_whatsapp_opt_outs(chat_wid,source,opted_out_at) select x,'keyword',now()-interval '1 hour' from unnest($1::text[]) x`, [chats]);

describe(`with ${CHATS.toLocaleString('en-US')} conversations`, () => {
  it('counts a full read as one, so the numbers below mean something', async () => {
    const all = await reading(() => scalar(`select count(*) from records where data->>'note' is null`));
    expect(all.read).toBeGreaterThan(CHATS);
  });
  it('the assistant\'s commit of a stop reads a few records', async () => {
    const chats = chatsOf(100);
    await q(`insert into chat_messages(id,device_id,chat_wid,conversation_record_id,flow,kind,body,date) values('m-size','app_sales',$1,(select id from records where data->>'wid'=$1),'in','text','stop',now())`, [chats[0]]);
    await scalar(`select public.app_wa_agent_enqueue('app_sales','m-size')`);
    await q(`update app_wa_agent_jobs set run_after=now()-interval '1 second'`);
    const job = await scalar<{ id: string; token: string }>('select public.app_wa_agent_claim()');
    const r = await reading(() => scalar('select public.app_wa_agent_commit($1,$2,$3)', [job.id, job.token, JSON.stringify({ reply: null, actions: [{ kind: 'stop', reason: 'customer_opt_out' }], language: 'en' })]));
    expect(r.answer).toMatchObject({ stopped: true });
    expect(await list(chats)).toBe(2);
    expect(r.read).toBeLessThan(FEW);
  }, 8_000);
  it('START reads a few records', async () => {
    const chats = chatsOf(102);
    await stopBoth(chats);
    const r = await reading(() => scalar(`select public.app_wa_opt_back_keyword($1,'s-size',now())`, [chats[1]]));
    expect(r.answer).toEqual({ back: true, chats });
    expect(r.read).toBeLessThan(FEW);
  }, 8_000);
  it('a salesperson\'s undo reads a few records beyond the list of their own clients, and refuses someone else\'s chat', async () => {
    const as = async (run: () => Promise<unknown>) => { await db.exec(`SET LOCAL ROLE authenticated; SELECT set_config('test.auth_uid','${PEOPLE.agent}',true)`); return run(); };
    const chats = chatsOf(104);
    await stopBoth(chats);
    // The rule for reading any record starts with the person's own clients (3,000 here); that part is not the undo's.
    const own = await reading(() => as(() => scalar(`select count(*) from app_private.sales_scope_client_ids('conversations.view')`)));
    const r = await reading(() => as(() => scalar('select public.app_wa_opt_back_staff($1)', [chats[0]])));
    expect(r.answer).toEqual({ back: true, chat_count: 2 });
    expect(await list(chats)).toBe(0);
    expect([own.scans, r.scans]).toEqual([0, 0]);
    expect(r.read - own.read).toBeLessThan(FEW);
    const theirs = chatsOf(105);
    await stopBoth(theirs);
    await expect(reading(() => as(() => scalar('select public.app_wa_opt_back_staff($1)', [theirs[0]])))).rejects.toMatchObject({ code: '42501' });
    await db.exec('ROLLBACK');
    expect(await list(theirs)).toBe(2);
    // The rows of a way back are read by the conversation's id, so the list of one chat costs the same.
    const rows = await reading(() => as(() => scalar('select count(*)::int from app_whatsapp_opt_backs where chat_wid=any($1)', [chats])));
    expect(rows.answer).toBe(2);
    expect(rows.read - own.read).toBeLessThan(FEW);
  }, 8_000);
});
