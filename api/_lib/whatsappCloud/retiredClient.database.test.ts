/**
 * Migration 20261213170000_whatsapp_broadcasts_skip_retired on the real migrations, in a throwaway database: on
 * the official lines a retired client gets no broadcast and no later step of a flow, and is still answered when
 * they write. Synthetic data only; nothing is sent.
 */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
// @ts-expect-error A plain script helper, shared with no build.
import { bootAssistantDatabase, PEOPLE, uuid } from '../../../scripts/lib/assistant-database.mjs';
import { prepareSignupDatabase, SIGNUP_WABA } from './signupTestDatabase';

const migration = (name: string) => readFileSync(`supabase/migrations/${name}`, 'utf8');
const MIGRATION = migration('20261213170000_whatsapp_broadcasts_skip_retired.sql');
const LINE = 'app_cloud_a';

let db: PGlite;
const q = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []) => (await db.query<T>(sql, args)).rows;
const scalar = async <T = unknown>(sql: string, args: unknown[] = []): Promise<T> => Object.values((await q<Record<string, T>>(sql, args))[0] ?? { v: null })[0] as T;
const as = async <T>(user: string, run: () => Promise<T>): Promise<T> => {
  await db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user}',false);`);
  try { return await run(); } finally { await db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`); }
};
const service = async <T>(run: () => Promise<T>): Promise<T> => { await db.exec('SET ROLE service_role'); try { return await run(); } finally { await db.exec('RESET ROLE'); } };

let seq = 100;
let tag = '';
let flow = '';

interface Customer { chat: string; client: string | null; wid: string }
/**
 * A tagged conversation the manager and the agent can open, and its client, which only the manager can.
 * `link` is what the conversation holds as its client; by default the client's id.
 */
async function customer(options: { retired?: boolean; link?: (client: string) => unknown } = {}): Promise<Customer> {
  const n = seq++;
  const wid = `96650${String(n).padStart(7, '0')}@c.us`;
  const client = crypto.randomUUID();
  const chat = crypto.randomUUID();
  const add = (id: string, model: string, data: unknown) => q('insert into records(id,model_id,data) select $1, id, $2::jsonb from models where name=$3', [id, JSON.stringify(data), model]);
  await add(client, 'clients', { client_name: `Client ${n}`, initial_action: 'none', visible_to: [PEOPLE.manager], ...(options.retired ? { is_retired: true } : {}) });
  // A link that is not an id is refused by the records triggers today, so one is put in past them, as an older row.
  await db.exec('SET session_replication_role = replica');
  try { await add(chat, 'chats', { wid, visible_to: [PEOPLE.manager, PEOPLE.agent], client_link: options.link ? options.link(client) : client }); }
  finally { await db.exec('SET session_replication_role = origin'); }
  await q('insert into app_whatsapp_chat_tags(chat_record_id, tag_id, chat_wid) values ($1,$2,$3)', [chat, tag, wid]);
  return { chat, client, wid };
}
const retire = (c: Customer, value = true) => q(`update records set data = data || jsonb_build_object('is_retired', $2::boolean) where id = $1`, [c.client, value]);
const optOut = (c: Customer) => q(`insert into app_whatsapp_opt_outs(chat_wid, chat_record_id, source) values ($1,$2,'keyword')`, [c.wid, c.chat]);

const audience = () => JSON.stringify({ include_tags: [tag] });
const chosen = async (person: string = PEOPLE.manager) => (await as(person, () => q<{ chat_wid: string }>('select chat_wid from app_private.whatsapp_audience($1::jsonb) order by chat_wid', [audience()]))).map((r) => r.chat_wid);
const counted = async (person: string) => (await as(person, () => scalar<{ count: number }>('select public.app_whatsapp_broadcast_audience($1::jsonb)', [audience()]))).count;
const draft = (person: string = PEOPLE.manager) => as(person, () => scalar<{ id: string; version: number }>('select public.app_whatsapp_broadcast_save($1::jsonb)',
  [JSON.stringify({ name: 'Launch', session_name: LINE, template_name: 'launch', template_language: 'ar', params: ['{{name}}'], audience: { include_tags: [tag] } })]));
async function schedule(at = new Date(Date.now() - 1000), person: string = PEOPLE.manager): Promise<string> {
  const b = await draft(person);
  await as(person, () => scalar('select public.app_whatsapp_broadcast_schedule($1,$2,$3)', [b.id, at.toISOString(), b.version]));
  return b.id;
}
const claim = async (limit = 50) => (await service(() => q<{ chat_wid: string }>('select * from public.app_whatsapp_broadcast_claim($1)', [limit]))).map((r) => r.chat_wid);
const sent = (id: string, c: Customer, message: string | null, retry = false) => service(() => q('select public.app_whatsapp_broadcast_sent($1,$2,$3,null,$4)', [id, c.wid, message, retry]));
const recipient = async (id: string, c: Customer) => (await q<{ status: string; error: unknown }>('select status, error from app_whatsapp_broadcast_recipients where broadcast_id=$1 and chat_wid=$2', [id, c.wid]))[0];
const broadcast = async (id: string) => (await q<{ status: string; finished: boolean }>('select status, finished_at is not null as finished from app_whatsapp_broadcasts where id=$1', [id]))[0];
const due = () => service(() => scalar<boolean>('select public.app_whatsapp_cloud_due()'));

const SKIPPED = { status: 'skipped', error: { reason: 'client_retired' } };
const OPTED_OUT = { status: 'skipped', error: { reason: 'opted_out' } };
const DONE = { status: 'done', finished: true };

async function run(c: Pick<Customer, 'chat' | 'wid'>, status = 'waiting_timer', wake: string | null = "now() - interval '1 minute'", lease = 'NULL'): Promise<string> {
  return scalar<string>(`insert into app_whatsapp_flow_runs(flow_id, flow_version, session_name, chat_wid, chat_record_id, trigger, status, state, wake_at, lease_until, lease_token)
    values ($1, 1, '${LINE}', $2, $3, 'first_message', $4, '{}'::jsonb, ${wake}, ${lease}, ${lease === 'NULL' ? 'NULL' : 'gen_random_uuid()'}) returning id`, [flow, c.wid, c.chat, status]);
}
const runsDue = async (limit = 10) => (await service(() => q<{ id: string; lease_token: string }>('select * from public.app_whatsapp_flow_runs_due($1)', [limit]))).map((r) => r.id);
const runRow = async (id: string) => (await q(`select status, last_error, ended_at is not null as ended, wake_at, lease_until, lease_token from app_whatsapp_flow_runs where id=$1`, [id]))[0];
const lease = (id: string) => service(() => scalar<string | null>('select public.app_whatsapp_flow_run_lease($1)', [id]));
const ENDED = { status: 'stopped', last_error: 'client_retired', ended: true, wake_at: null, lease_until: null, lease_token: null };

const FUNCTIONS = `select p.oid::regprocedure::text as name, p.prosecdef, p.provolatile, p.proconfig, p.prolang, p.proowner, p.proacl::text as acl, pg_get_function_result(p.oid) as result
  from pg_proc p where p.oid in ('app_private.whatsapp_audience(jsonb)'::regprocedure, 'public.app_whatsapp_broadcast_claim(integer)'::regprocedure, 'public.app_whatsapp_flow_runs_due(integer)'::regprocedure,
    'public.app_whatsapp_broadcast_cancel(uuid)'::regprocedure) order by 1`;
let before: unknown[] = [];

beforeAll(async () => {
  db = await bootAssistantDatabase('./');
  await prepareSignupDatabase(db);
  for (const name of ['20261112701000_whatsapp_broadcast_settle_late.sql', '20261112701200_whatsapp_broadcast_spend.sql']) await db.exec(migration(name));
  // As in production: only the named roles may read a link's id (20261010155000) and nobody signed in may ask client_is_retired.
  await db.exec('REVOKE ALL ON FUNCTION app_private.sales_id(jsonb) FROM PUBLIC');
  await db.exec(migration('20261010155000_sales_id_execute.sql'));
  const retired = migration('20261213120000_wa_agent_retired_client.sql');
  const from = retired.indexOf('CREATE OR REPLACE FUNCTION app_private.client_is_retired');
  const end = 'REVOKE ALL ON FUNCTION app_private.client_is_retired(uuid) FROM PUBLIC, anon, authenticated;';
  await db.exec(retired.slice(from, retired.indexOf(end) + end.length));
  before = await q(FUNCTIONS);
  await db.exec(MIGRATION);

  // Who can open which record is the records table's business; here each record says it.
  await db.exec(`GRANT SELECT ON public.chat_messages TO authenticated;
    CREATE POLICY test_visible ON public.records FOR SELECT TO authenticated USING (data->'visible_to' ? auth.uid()::text);
    INSERT INTO app_workspace_role_permissions(role_id, permission_key, scope)
      SELECT r.id, 'broadcasts.send', 'all' FROM app_workspace_roles r JOIN app_workspaces w ON w.id = r.workspace_id WHERE w.kind = 'sales' AND r.key = 'agent' ON CONFLICT DO NOTHING;`);
  const sales = await scalar<string>("select id from app_workspaces where kind='sales'");
  for (const [person, key] of [[PEOPLE.manager, 'manager'], [PEOPLE.agent, 'agent']] as const) {
    const role = await scalar<string>('select id from app_workspace_roles where workspace_id=$1 and key=$2', [sales, key]);
    await as(PEOPLE.owner, () => scalar('select public.app_access_save($1,$2,$3)', [sales, 'member_save', JSON.stringify({ user_id: person, role_ids: [role] })]));
  }
  await q(`insert into app_whatsapp_templates(template_id, waba_id, name, language, category, status) values ('900001', $1, 'launch', 'ar', 'MARKETING', 'APPROVED')`, [SIGNUP_WABA]);
  flow = await scalar<string>(`insert into app_whatsapp_flows(name_en, status) values ('Welcome', 'active') returning id`);
}, 180_000);
afterAll(async () => { await db?.close(); });

beforeEach(async () => {
  await db.exec('DELETE FROM app_whatsapp_broadcasts; DELETE FROM app_whatsapp_flow_runs; DELETE FROM app_whatsapp_opt_outs;');
  // A tag of its own, so each test's audience is its own customers.
  tag = await scalar<string>(`insert into app_whatsapp_tags(key, label_ar, label_en) values ($1, 'اختبار', 'Test') returning id`, [`t${seq++}`]);
});

describe('who a broadcast reaches', () => {
  it('leaves out a retired client, in the count, the estimate and the list', async () => {
    const [active, gone] = [await customer(), await customer({ retired: true })];
    expect(await chosen()).toEqual([active.wid]);
    expect(await counted(PEOPLE.manager)).toBe(1);
    const b = await draft();
    expect(await as(PEOPLE.manager, () => scalar('select public.app_whatsapp_broadcast_estimate($1)', [b.id]))).toMatchObject({ count: 1, total_sar: 0.25 });
    await as(PEOPLE.manager, () => scalar('select public.app_whatsapp_broadcast_schedule($1,now(),$2)', [b.id, b.version]));
    expect(await recipient(b.id, gone)).toBeUndefined();
    expect(await claim()).toEqual([active.wid]);
  });

  it('says nobody matches when everyone is retired', async () => {
    await customer({ retired: true });
    await expect(schedule()).rejects.toThrow(/Nobody matches/);
  });

  it('reads a link held as a list or an object, retired or not', async () => {
    const active = await customer({ link: (id) => [id] });
    await customer({ retired: true, link: (id) => [id] });
    await customer({ retired: true, link: (id) => ({ id }) });
    expect(await as(PEOPLE.manager, () => q('select chat_wid, name from app_private.whatsapp_audience($1::jsonb)', [audience()])))
      .toEqual([{ chat_wid: active.wid, name: expect.stringMatching(/^Client /) }]);
  });

  it('keeps a conversation with no client or a broken link, without an error', async () => {
    const people: Customer[] = [];
    for (const link of [null, '', [], {}, 'not-an-id', ['not-an-id'], 12, true, [[1]], [null], { id: 'x' }]) people.push(await customer({ retired: true, link: () => link }));
    const all = people.map((c) => c.wid).sort();
    expect(await chosen()).toEqual(all);
    const id = await schedule();
    expect((await claim()).sort()).toEqual(all);
    for (const c of people) await sent(id, c, `wamid.${c.wid}`);
    expect(await broadcast(id)).toEqual(DONE);
  });
});

describe('a person who can open the conversation but not the client', () => {
  it('cannot send to a retired client, and their count says nothing', async () => {
    const [active, gone] = [await customer(), await customer({ retired: true })];
    expect(await as(PEOPLE.agent, () => q('select id from records where id = any($1)', [[active.client, gone.client]]))).toEqual([]);
    expect(await counted(PEOPLE.agent)).toBe(2);
    const id = await schedule(undefined, PEOPLE.agent);
    expect(await claim()).toEqual([active.wid]);
    expect(await recipient(id, gone)).toEqual(SKIPPED);
  });

  it('cannot ask who is retired', async () => {
    const c = await customer({ retired: true });
    await expect(as(PEOPLE.agent, () => scalar('select app_private.client_is_retired($1)', [c.client]))).rejects.toThrow(/permission denied/);
    await expect(as(PEOPLE.agent, () => scalar('select app_private.whatsapp_chat_client_retired($1)', [c.chat]))).rejects.toThrow(/permission denied/);
  });
});

describe('retired between scheduling and sending', () => {
  it('is skipped, the others get theirs, and the broadcast finishes', async () => {
    const [active, gone, unlinked, listed] = [await customer(), await customer(), await customer({ link: () => null }), await customer({ link: (id) => [id] })];
    const id = await schedule();
    await retire(gone);
    await retire(listed);
    expect((await claim()).sort()).toEqual([active.wid, unlinked.wid].sort());
    expect(await recipient(id, gone)).toEqual(SKIPPED);
    expect(await recipient(id, listed)).toEqual(SKIPPED);
    await sent(id, active, 'wamid.A');
    expect(await broadcast(id)).toEqual({ status: 'sending', finished: false });
    await sent(id, unlinked, 'wamid.B');
    expect(await broadcast(id)).toEqual(DONE);
  });

  it('reaches the active ones behind more retired people than one claim takes', async () => {
    // Claimed in the order of their numbers, which is the order they are made in.
    const gone: Customer[] = [];
    for (let i = 0; i < 7; i += 1) gone.push(await customer());
    const active = [await customer(), await customer(), await customer()];
    const id = await schedule();
    for (const c of gone) await retire(c);
    expect((await claim(2)).sort()).toEqual([active[0]!.wid, active[1]!.wid]);
    for (const c of gone) expect(await recipient(id, c)).toEqual(SKIPPED);
    expect(await recipient(id, active[2]!)).toMatchObject({ status: 'pending' });
    expect(await claim(2)).toEqual([active[2]!.wid]);
  });

  it('finishes when everyone left was skipped, and the timer has nothing more to do', async () => {
    const gone = await customer();
    const id = await schedule();
    await retire(gone);
    expect(await due()).toBe(true);
    expect(await claim()).toEqual([]);
    expect(await broadcast(id)).toEqual(DONE);
    expect(await due()).toBe(false);
  });

  it('is skipped while waiting for a retry, or left by a timer that died', async () => {
    const [first, retried, left] = [await customer(), await customer(), await customer()];
    const id = await schedule();
    expect(await claim()).toHaveLength(3);
    await sent(id, first, 'wamid.FIRST');
    await sent(id, retried, null, true);
    await q(`update app_whatsapp_broadcast_recipients set claimed_at = now() - interval '11 minutes' where chat_wid=$1`, [left.wid]);
    await retire(retried);
    await retire(left);
    expect(await claim()).toEqual([]);
    expect(await recipient(id, retried)).toEqual(SKIPPED);
    expect(await recipient(id, left)).toEqual(SKIPPED);
    expect((await recipient(id, first))?.status).toBe('sent');
    expect(await broadcast(id)).toEqual(DONE);
  });

  it('leaves one being sent right now alone', async () => {
    const c = await customer();
    const id = await schedule();
    await claim();
    await retire(c);
    expect(await claim()).toEqual([]);
    expect((await recipient(id, c))?.status).toBe('sending');
    expect((await broadcast(id))?.status).toBe('sending');
  });

  it('gets it when active again before the send time', async () => {
    const c = await customer();
    const id = await schedule(new Date(Date.now() + 3_600_000));
    // The timer runs for another broadcast meanwhile, and this one is not touched.
    const other = await schedule();
    await retire(c);
    expect(await claim()).toEqual([]);
    expect(await recipient(other, c)).toEqual(SKIPPED);
    expect(await recipient(id, c)).toMatchObject({ status: 'pending' });
    expect(await broadcast(id)).toEqual({ status: 'scheduled', finished: false });
    await retire(c, false);
    await q(`update app_whatsapp_broadcasts set scheduled_at = now() - interval '1 second' where id=$1`, [id]);
    expect(await claim()).toEqual([c.wid]);
  });

  it('does not bring back or finish a cancelled broadcast', async () => {
    const c = await customer();
    const id = await schedule();
    await as(PEOPLE.manager, () => q('select public.app_whatsapp_broadcast_cancel($1)', [id]));
    await retire(c);
    expect(await claim()).toEqual([]);
    expect(await recipient(id, c)).toEqual({ status: 'skipped', error: { reason: 'cancelled' } });
    expect((await broadcast(id))?.status).toBe('cancelled');
  });
});

describe('opted out', () => {
  it('is still skipped as before, also when retired too', async () => {
    const [active, out, both] = [await customer(), await customer(), await customer()];
    const id = await schedule();
    await optOut(out);
    await optOut(both);
    await retire(both);
    expect(await claim()).toEqual([active.wid]);
    expect(await recipient(id, out)).toEqual(OPTED_OUT);
    expect(await recipient(id, both)).toEqual(OPTED_OUT);
  });

  it('is never sent the retry after a timer died', async () => {
    const [out, both] = [await customer(), await customer()];
    const id = await schedule();
    expect(await claim()).toHaveLength(2);
    await optOut(out);
    await optOut(both);
    await retire(both);
    // Being sent right now: left alone.
    expect(await claim()).toEqual([]);
    expect(await recipient(id, out)).toMatchObject({ status: 'sending' });
    await q(`update app_whatsapp_broadcast_recipients set claimed_at = now() - interval '11 minutes' where broadcast_id=$1`, [id]);
    expect(await claim()).toEqual([]);
    expect(await recipient(id, out)).toEqual(OPTED_OUT);
    expect(await recipient(id, both)).toEqual(OPTED_OUT);
    expect(await broadcast(id)).toEqual(DONE);
  });

  it('no longer leaves a broadcast open when the last waiting people opted out', async () => {
    const out = await customer();
    const id = await schedule();
    await optOut(out);
    expect(await claim()).toEqual([]);
    expect(await recipient(id, out)).toEqual(OPTED_OUT);
    expect(await broadcast(id)).toEqual(DONE);
  });
});

describe('two timers at once', () => {
  // One connection cannot show the race itself: two broadcasts due at the same minute, each timer holding one and
  // waiting for the other in the billing trigger. This keeps the line that prevents it.
  const locks = () => scalar<number>(`select count(*)::int from pg_locks, (select hashtextextended('app-whatsapp-broadcast-claim', 0) as k) x
    where locktype = 'advisory' and mode = 'ExclusiveLock' and granted and objsubid = 1
      and classid::bigint = ((k >> 32) & 4294967295) and objid::bigint = (k & 4294967295)`);
  it('take turns to claim, and the turn ends with the claim', async () => {
    const c = await customer();
    await schedule();
    await db.exec('BEGIN');
    try {
      expect(await locks()).toBe(0);
      expect(await claim()).toEqual([c.wid]);
      expect(await locks()).toBe(1);
    } finally { await db.exec('COMMIT'); }
    expect(await locks()).toBe(0);
  });

  describe('cancelling', () => {
    const cancel = (person: string, id: string) => as(person, () => scalar<Record<string, unknown>>('select public.app_whatsapp_broadcast_cancel($1)', [id]));
    const body = (sql: string) => { const from = sql.indexOf('$$', sql.indexOf('FUNCTION public.app_whatsapp_broadcast_cancel(')) + 2; return sql.slice(from, sql.indexOf('$$', from)); };

    it('takes the same turn, and the turn ends with it', async () => {
      await customer();
      const id = await schedule();
      await db.exec('BEGIN');
      try {
        expect(await cancel(PEOPLE.manager, id)).toMatchObject({ id, status: 'cancelled' });
        expect(await locks()).toBe(1);
      } finally { await db.exec('COMMIT'); }
      expect(await locks()).toBe(0);
    });

    it('is today\'s function plus the lock, after the permission check and before anything is changed', async () => {
      const lines = (await scalar<string>("select prosrc from pg_proc where oid = 'public.app_whatsapp_broadcast_cancel(uuid)'::regprocedure")).split('\n');
      const lock = lines.findIndex((line) => line.includes('pg_advisory_xact_lock'));
      // A refused call's lock would be undone with it and leave no trace here, so the order is read from the text.
      expect(lines.slice(0, lock).filter((line) => line.includes("IF NOT app_private.has('sales', 'broadcasts.send') THEN RAISE"))).toHaveLength(1);
      expect(lines.slice(0, lock).filter((line) => line.trim().startsWith('UPDATE'))).toEqual([]);
      const without = lines.filter((line, at) => at !== lock && !line.trim().startsWith('--')).join('\n');
      expect(without).toBe(body(migration('20261103210200_whatsapp_broadcasts_flows.sql')));
    });

    it('is refused without the permission, and changes nothing', async () => {
      const c = await customer();
      const id = await schedule();
      await expect(cancel(PEOPLE.other, id)).rejects.toThrow(/Broadcast permission required/);
      // Asked first: even for a broadcast that does not exist the answer is the permission.
      await expect(cancel(PEOPLE.other, uuid(1))).rejects.toThrow(/Broadcast permission required/);
      expect(await broadcast(id)).toEqual({ status: 'scheduled', finished: false });
      expect(await claim()).toEqual([c.wid]);
    });

    it('still stops what waits, keeps what was sent, and refuses a second time', async () => {
      const [first, second] = [await customer(), await customer()];
      const id = await schedule();
      expect(await claim(1)).toEqual([first.wid]);
      await sent(id, first, 'wamid.CANCEL');
      expect(await cancel(PEOPLE.manager, id)).toMatchObject({ id, status: 'cancelled', total: 2, finished_at: expect.any(String) });
      expect((await recipient(id, first))?.status).toBe('sent');
      expect(await recipient(id, second)).toEqual({ status: 'skipped', error: { reason: 'cancelled' } });
      expect(await claim()).toEqual([]);
      await expect(cancel(PEOPLE.manager, id)).rejects.toThrow(/already finished/);
    });
  });
});

describe('a wallet hold on the broadcast', () => {
  /** A broadcast to these customers with a hold open on it, claimed and sent to the first ones. */
  async function heldBroadcast(sentTo: number, people: Customer[]) {
    const b = await draft();
    await service(() => q('select public.app_whatsapp_broadcast_hold($1, 5)', [b.id]));
    await as(PEOPLE.manager, () => scalar('select public.app_whatsapp_broadcast_schedule($1,now(),$2)', [b.id, b.version]));
    expect((await claim(sentTo)).sort()).toEqual(people.slice(0, sentTo).map((c) => c.wid));
    for (const c of people.slice(0, sentTo)) await sent(b.id, c, `wamid.${c.wid}`);
    return b.id;
  }
  const ack = (c: Customer, status: string) => service(() => q('select public.app_whatsapp_broadcast_ack($1,$2)', [`wamid.${c.wid}`, status]));
  /** Meta's price for a delivered message, charged to the hold, and its receipt. */
  async function delivered(c: Customer, sar: number) {
    const message = `wamid.${c.wid}`;
    await service(() => q("select public.app_whatsapp_cloud_usage_prepare($1,'delivered',$2,now(),'marketing','PMP','regular',true)", [message, LINE]));
    await service(() => q("select public.app_whatsapp_cloud_usage_wallet_done($1,'delivered',$2)", [message, sar]));
    await ack(c, 'delivered');
  }
  const settled = async (id: string) => (await q<{ amount: string }>("select amount from test_wallet_calls where action='settle' and ref=$1", [`wa_bcast:${id}`])).map((r) => Number(r.amount));
  const wallet = async (id: string) => (await q('select wallet_charge_total::float as total, wallet_settled_at is not null as settled, wallet_settle_error as error from app_whatsapp_broadcasts where id=$1', [id]))[0];

  it('settles once, for the delivered messages only, when the last waiting people are skipped as retired', async () => {
    const people = [await customer(), await customer(), await customer(), await customer(), await customer()];
    const [first, second, refused, ...gone] = people as [Customer, Customer, Customer, Customer, Customer];
    const id = await heldBroadcast(3, people);
    await delivered(first, 0.4);
    await delivered(second, 0.3);
    await ack(refused, 'failed');
    for (const c of gone) await retire(c);
    expect(await settled(id)).toEqual([]);
    expect(await claim()).toEqual([]);
    for (const c of gone) expect(await recipient(id, c)).toEqual(SKIPPED);
    expect(await settled(id)).toEqual([0.7]);
    expect(await wallet(id)).toEqual({ total: 0.7, settled: true, error: null });
    expect(await broadcast(id)).toEqual(DONE);
    // Nothing that follows settles it again.
    await ack(first, 'read');
    expect(await claim()).toEqual([]);
    expect(await settled(id)).toEqual([0.7]);
  });

  it('waits for a message still on its way, then settles once', async () => {
    const people = [await customer(), await customer()];
    const [active, gone] = people as [Customer, Customer];
    const id = await heldBroadcast(1, people);
    await retire(gone);
    expect(await claim()).toEqual([]);
    expect(await broadcast(id)).toEqual(DONE);
    expect(await settled(id)).toEqual([]);
    await delivered(active, 0.4);
    expect(await settled(id)).toEqual([0.4]);
    expect(await wallet(id)).toEqual({ total: 0.4, settled: true, error: null });
  });

  it('settles at nothing when everyone was skipped', async () => {
    const gone = await customer();
    const b = await draft();
    await service(() => q('select public.app_whatsapp_broadcast_hold($1, 5)', [b.id]));
    await as(PEOPLE.manager, () => scalar('select public.app_whatsapp_broadcast_schedule($1,now(),$2)', [b.id, b.version]));
    await retire(gone);
    expect(await claim()).toEqual([]);
    expect(await settled(b.id)).toEqual([0]);
    expect(await broadcast(b.id)).toEqual(DONE);
  });
});

describe('flows', () => {
  it('end a retired client\'s due run and hand out the others', async () => {
    const [active, gone, listed, unlinked] = [await customer(), await customer({ retired: true }), await customer({ retired: true, link: (id) => [id] }), await customer({ link: () => 'broken' })];
    const runs = { active: await run(active), gone: await run(gone), listed: await run(listed, 'running'), unlinked: await run(unlinked, 'waiting_reply') };
    expect((await runsDue()).sort()).toEqual([runs.active, runs.unlinked].sort());
    expect(await runRow(runs.gone)).toEqual(ENDED);
    expect(await runRow(runs.listed)).toEqual(ENDED);
    expect(await runRow(runs.active)).toMatchObject({ status: 'waiting_timer', ended: false, lease_token: expect.any(String) });
    expect(await lease(runs.gone)).toBeNull();
    expect(await due()).toBe(true);
    expect(await runsDue()).toEqual([]);
  });

  it('clear the lapsed lease of a runner that died, so it can write nothing back', async () => {
    const gone = await run(await customer({ retired: true }), 'running', undefined, "now() - interval '1 second'");
    expect(await runsDue()).toEqual([]);
    expect(await runRow(gone)).toEqual(ENDED);
  });

  it('leave a retired client\'s run that is not due, or that the webhook holds', async () => {
    const later = await run(await customer({ retired: true }), 'waiting_timer', "now() + interval '1 hour'");
    const held = await run(await customer({ retired: true }), 'running', undefined, "now() + interval '1 minute'");
    expect(await runsDue()).toEqual([]);
    expect(await runRow(later)).toMatchObject({ status: 'waiting_timer', ended: false });
    expect(await runRow(held)).toMatchObject({ status: 'running', ended: false });
  });

  it('still answer a retired client who writes, and send the first step a person starts', async () => {
    const waiting = await run(await customer({ retired: true }), 'waiting_reply', 'NULL');
    expect(await runsDue()).toEqual([]);
    expect(await lease(waiting)).toEqual(expect.any(String));
    const started = await run(await customer({ retired: true }), 'running', 'NULL');
    expect(await lease(started)).toEqual(expect.any(String));
  });

  it('carry on for a client who is active again', async () => {
    const c = await customer({ retired: true });
    const id = await run(c);
    await retire(c, false);
    expect(await runsDue()).toEqual([id]);
  });
});

describe('the migration', () => {
  it('keeps each function\'s owner, rights and settings, and runs twice', async () => {
    expect(before).toHaveLength(4);
    expect(await q(FUNCTIONS)).toEqual(before);
    await db.exec(MIGRATION);
    expect(await q(FUNCTIONS)).toEqual(before);
    const active = await customer();
    await customer({ retired: true });
    expect(await chosen()).toEqual([active.wid]);
  });
});
