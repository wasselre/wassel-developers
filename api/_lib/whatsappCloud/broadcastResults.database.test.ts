/**
 * Campaign results per recipient (migration 20261219600000): receipt times, the report, the paged list with its
 * groups and search, who wrote back, taking a scheduled broadcast back to drafts, and sending it again to those not
 * reached for a reason that can pass (migration 20261221100000). Real migrations in a
 * throwaway database; synthetic data only.
 */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
// @ts-expect-error A plain script helper, shared with no build.
import { bootAssistantDatabase, PEOPLE, uuid } from '../../../scripts/lib/assistant-database.mjs';
import { prepareSignupDatabase } from './signupTestDatabase';

let db: PGlite;
const q = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []) => (await db.query<T>(sql, args)).rows;
const scalar = async <T = unknown>(sql: string, args: unknown[] = []): Promise<T> => Object.values((await q<Record<string, T>>(sql, args))[0] ?? { v: null })[0] as T;
const as = async <T>(person: string | null, run: () => Promise<T>): Promise<T> => {
  await db.exec(person ? `SET ROLE authenticated; SELECT set_config('test.auth_uid','${person}',false);` : 'SET ROLE service_role');
  try { return await run(); } finally { await db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`); }
};
let chatsModel = '';

beforeAll(async () => {
  db = await bootAssistantDatabase('./');
  await prepareSignupDatabase(db);
  await db.exec(readFileSync('supabase/migrations/20261219600000_whatsapp_broadcast_results.sql', 'utf8'));
  // The WhatsApp workspace (20261218400000) needs tables this foundation leaves out; its kind and its send key, held by
  // the Sales manager role, stand in for it so the resend key has someone to reach.
  await db.exec(`ALTER TABLE app_permission_catalog DROP CONSTRAINT IF EXISTS app_permission_catalog_workspace_kind_check;
    INSERT INTO app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort)
      VALUES ('whatsapp.broadcasts.send', 'whatsapp', false, false, 'Send broadcasts', 'إرسال الرسائل الجماعية', 51) ON CONFLICT (key) DO NOTHING;
    INSERT INTO app_workspace_role_permissions(role_id, permission_key, scope)
      SELECT r.id, 'whatsapp.broadcasts.send', 'all' FROM app_workspace_roles r JOIN app_workspaces w ON w.id = r.workspace_id WHERE w.kind = 'sales' AND r.key = 'manager'
      ON CONFLICT DO NOTHING;
    -- From 20261213170000, which this chain stops before: no client here is retired, and, as there, signed-in people
    -- may not run it (an audience that called it would fail for everyone).
    CREATE FUNCTION app_private.whatsapp_chat_client_retired(uuid) RETURNS boolean LANGUAGE sql STABLE AS 'SELECT false';
    REVOKE ALL ON FUNCTION app_private.whatsapp_chat_client_retired(uuid) FROM PUBLIC, anon, authenticated;`);
  await db.exec(readFileSync('supabase/migrations/20261221100000_whatsapp_broadcast_resend.sql', 'utf8'));
  chatsModel = await scalar<string>("select id from models where name='chats'");
  // As on a company: signed-in people read the chat history under its row rules (the foundation leaves the grant out).
  await db.exec('GRANT SELECT ON public.chat_messages TO authenticated');
}, 120_000);

afterAll(async () => { await db?.close(); });

async function chat(n: number, name: string) {
  const id = uuid(n);
  const wid = `9665${String(10_000_000 + n)}@c.us`;
  await q('insert into records(id, model_id, data) values ($1,$2,$3)', [id, chatsModel, JSON.stringify({ wid, name })]);
  return { id, wid };
}

async function broadcast(n: number, status = 'done', extra: Record<string, unknown> = {}) {
  const id = uuid(n);
  await q(`insert into app_whatsapp_broadcasts(id,name,session_name,template_name,template_language,status,scheduled_at,version,wallet_hold_ref,wallet_hold_amount)
    values($1,'Launch','app_cloud_a','launch','ar',$2,$3,$4,$5,$6)`,
  [id, status, extra.scheduled_at ?? '2026-12-01T09:00:00Z', extra.version ?? 1, extra.hold ?? null, extra.hold ? 10 : null]);
  return id;
}

async function recipient(b: string, c: { id: string; wid: string }, name: string, status: string, extra: Record<string, unknown> = {}) {
  await q(`insert into app_whatsapp_broadcast_recipients(broadcast_id,chat_wid,chat_record_id,name,status,message_id,error,sent_at,updated_at)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
  [b, c.wid, c.id, name, status, extra.message ?? null, extra.error ? JSON.stringify(extra.error) : null, extra.sent_at ?? null, extra.updated_at ?? '2026-12-01T10:00:00Z']);
}

describe('receipt times', () => {
  it('keeps when a message was delivered and read, from Meta\'s time, and a read without a delivery counts as delivered', async () => {
    const b = await broadcast(9001);
    const a = await chat(9101, 'Ahmad');
    const s = await chat(9102, 'Sara');
    await recipient(b, a, 'Ahmad', 'sent', { message: 'wamid.T1', sent_at: '2026-12-01T09:00:00Z' });
    await recipient(b, s, 'Sara', 'sent', { message: 'wamid.T2', sent_at: '2026-12-01T09:00:00Z' });
    await as(null, () => q("select public.app_whatsapp_broadcast_ack('wamid.T1','delivered',null,'2026-12-01T09:01:00Z')"));
    await as(null, () => q("select public.app_whatsapp_broadcast_ack('wamid.T1','read',null,'2026-12-01T09:05:00Z')"));
    await as(null, () => q("select public.app_whatsapp_broadcast_ack('wamid.T2','read',null,'2026-12-01T09:07:00Z')"));
    const rows = await q<{ chat_wid: string; status: string; delivered_at: Date; read_at: Date }>(
      'select chat_wid, status, delivered_at, read_at from app_whatsapp_broadcast_recipients where broadcast_id=$1 order by name', [b]);
    expect(rows.map((r) => [r.status, r.delivered_at.toISOString(), r.read_at.toISOString()])).toEqual([
      ['read', '2026-12-01T09:01:00.000Z', '2026-12-01T09:05:00.000Z'],
      ['read', '2026-12-01T09:07:00.000Z', '2026-12-01T09:07:00.000Z'],
    ]);
  });

  it('still takes the old three-argument call, and never stamps a time later than now', async () => {
    const b = await broadcast(9002);
    const c = await chat(9103, 'Huda');
    await recipient(b, c, 'Huda', 'sent', { message: 'wamid.T3' });
    await as(null, () => q("select public.app_whatsapp_broadcast_ack('wamid.T3','failed','{\"code\":131026}'::jsonb)"));
    await as(null, () => q("select public.app_whatsapp_broadcast_ack('wamid.T3','delivered',null,'2999-01-01T00:00:00Z')"));
    const row = (await q<{ status: string; failed_at: Date | null; error: { code: number } }>('select status, failed_at, error from app_whatsapp_broadcast_recipients where message_id=$1', ['wamid.T3']))[0]!;
    expect(row.status).toBe('failed');
    expect(row.error.code).toBe(131026);
    expect(row.failed_at!.getTime()).toBeLessThanOrEqual(Date.now() + 1000);
  });

  it('stamps a send that failed before Meta took it', async () => {
    const b = await broadcast(9003, 'sending');
    const c = await chat(9104, 'Omar');
    await recipient(b, c, 'Omar', 'sending');
    await as(null, () => q(`select public.app_whatsapp_broadcast_sent($1,$2,null,'{"code":"LINE_NOT_ACTIVE"}'::jsonb,false)`, [b, c.wid]));
    expect(await scalar('select failed_at is not null from app_whatsapp_broadcast_recipients where broadcast_id=$1', [b])).toBe(true);
  });

  it('is for the service only', async () => {
    await expect(as(PEOPLE.owner, () => q("select public.app_whatsapp_broadcast_ack('wamid.T1','read')"))).rejects.toThrow(/permission denied/);
  });
});

describe('report and list', () => {
  let b = '';
  beforeAll(async () => {
    b = await broadcast(9010);
    const people = [
      ['Ahmad', 'read'], ['Badr', 'delivered'], ['Dana', 'sent'], ['Faisal', 'failed'], ['Ghada', 'skipped'], ['Hessa', 'pending'],
    ] as const;
    for (const [index, [name, status]] of people.entries()) {
      const c = await chat(9200 + index, name);
      await recipient(b, c, name, status, {
        sent_at: ['read', 'delivered', 'sent'].includes(status) ? '2026-12-01T09:00:00Z' : null,
        updated_at: `2026-12-01T10:0${index}:00Z`,
        error: status === 'failed' ? { code: 131049 } : status === 'skipped' ? { reason: 'opted_out' } : null,
      });
      // Ahmad and Dana wrote after it reached them; Badr wrote only before; Faisal (failed) wrote after but was never reached.
      const writes: Record<string, string> = { Ahmad: '2026-12-01T09:30:00Z', Dana: '2026-12-02T08:00:00Z', Badr: '2026-11-30T08:00:00Z', Faisal: '2026-12-01T11:00:00Z' };
      if (writes[name]) await q(`insert into chat_messages(id, chat_wid, conversation_record_id, flow, body, date) values ($1,$2,$3,'in','hi',$4)`, [`in.${name}`, c.wid, c.id, writes[name]]);
      if (name === 'Ahmad') await q(`insert into chat_messages(id, chat_wid, conversation_record_id, flow, body, date) values ('out.Ahmad',$1,$2,'out','x','2026-12-01T09:40:00Z')`, [c.wid, c.id]);
    }
  });

  it('counts each group once, with delivered including read and replied only among the reached', async () => {
    const report = await as(PEOPLE.owner, () => scalar<Record<string, number>>('select public.app_whatsapp_broadcast_report($1)', [b]));
    expect(report).toEqual({ total: 6, waiting: 1, reached: 3, delivered: 2, read: 1, replied: 2, failed: 1, retryable: 1, skipped: 1 });
  });

  it('lists one page newest change first, with the total that matches, and filters by group', async () => {
    const list = (filter: string, search: string | null = null, limit = 50, offset = 0) => as(PEOPLE.owner, () => q<{ name: string; total: string | number; replied_at: Date | null }>(
      'select * from public.app_whatsapp_broadcast_recipient_list($1,$2,$3,$4,$5)', [b, filter, search, limit, offset]));
    const all = await list('all');
    expect(all.map((r) => r.name)).toEqual(['Hessa', 'Ghada', 'Faisal', 'Dana', 'Badr', 'Ahmad']);
    expect(Number(all[0]!.total)).toBe(6);
    const page = await list('all', null, 2, 2);
    expect(page.map((r) => r.name)).toEqual(['Faisal', 'Dana']);
    expect(Number(page[0]!.total)).toBe(6);
    expect((await list('delivered')).map((r) => r.name)).toEqual(['Badr', 'Ahmad']);
    expect((await list('reached')).map((r) => r.name)).toEqual(['Dana', 'Badr', 'Ahmad']);
    const replied = await list('replied');
    expect(replied.map((r) => r.name)).toEqual(['Dana', 'Ahmad']);
    expect(replied.find((r) => r.name === 'Ahmad')!.replied_at!.toISOString()).toBe('2026-12-01T09:30:00.000Z');
    expect((await list('failed')).map((r) => r.name)).toEqual(['Faisal']);
    expect((await list('waiting')).map((r) => r.name)).toEqual(['Hessa']);
  });

  it('searches by name or by digits of the number, and treats % and _ as letters', async () => {
    const list = (search: string) => as(PEOPLE.owner, () => q<{ name: string }>('select name from public.app_whatsapp_broadcast_recipient_list($1,$2,$3)', [b, 'all', search]));
    expect((await list('sar')).map((r) => r.name)).toEqual([]);
    expect((await list('ahm')).map((r) => r.name)).toEqual(['Ahmad']);
    expect((await list('10009202')).map((r) => r.name)).toEqual(['Dana']);
    expect(await list('%')).toEqual([]);
  });

  it('shows nothing to someone without a broadcasts key', async () => {
    expect(await as(PEOPLE.other, () => scalar<Record<string, number>>('select public.app_whatsapp_broadcast_report($1)', [b]))).toMatchObject({ total: 0 });
    expect(await as(PEOPLE.other, () => q('select * from public.app_whatsapp_broadcast_recipient_list($1)', [b]))).toEqual([]);
  });

  it('runs the reply helper with the caller\'s own rights, not the owner\'s', async () => {
    expect(await scalar(`select prosecdef from pg_proc where proname = 'wa_broadcast_replied_at'`)).toBe(false);
  });
});

describe('what counts as a reply', () => {
  const replied = (record: string, wid: string, since: string) => as(PEOPLE.owner, () => scalar<Date | null>(
    'select app_private.wa_broadcast_replied_at($1, $2, $3)', [record, wid, since]));
  const write = (id: string, c: { id: string; wid: string }, at: string) =>
    q(`insert into chat_messages(id, chat_wid, conversation_record_id, flow, body, date) values ($1,$2,$3,'in','hi',$4)`, [id, c.wid, c.id, at]);

  it('counts a message within 7 days, not one weeks later', async () => {
    const late = await chat(9400, 'Late');
    await write('in.late', late, '2026-12-09T10:00:00Z');
    expect(await replied(late.id, late.wid, '2026-12-01T09:00:00Z')).toBeNull();
    await write('in.ontime', late, '2026-12-07T10:00:00Z');
    expect((await replied(late.id, late.wid, '2026-12-01T09:00:00Z'))?.toISOString()).toBe('2026-12-07T10:00:00.000Z');
  });

  it('gives an answer to the latest broadcast before it, never to two', async () => {
    const c = await chat(9401, 'Weekly');
    const first = await broadcast(9030);
    const second = await broadcast(9031);
    await recipient(first, c, 'Weekly', 'delivered', { sent_at: '2026-12-01T09:00:00Z' });
    await recipient(second, c, 'Weekly', 'delivered', { sent_at: '2026-12-03T09:00:00Z' });
    await write('in.weekly', c, '2026-12-03T12:00:00Z');
    expect(await replied(c.id, c.wid, '2026-12-01T09:00:00Z')).toBeNull();
    expect(await replied(c.id, c.wid, '2026-12-03T09:00:00Z')).not.toBeNull();
  });

  it('does not count a customer who asked to stop after it was sent', async () => {
    const c = await chat(9402, 'Stopped');
    await write('in.stop', c, '2026-12-01T10:00:00Z');
    expect(await replied(c.id, c.wid, '2026-12-01T09:00:00Z')).not.toBeNull();
    await q(`insert into app_whatsapp_opt_outs(chat_wid, chat_record_id, source, opted_out_at) values ($1,$2,'keyword','2026-12-01T10:00:01Z')`, [c.wid, c.id]);
    expect(await replied(c.id, c.wid, '2026-12-01T09:00:00Z')).toBeNull();
  });
});

describe('back to drafts', () => {
  const unschedule = (id: string, version: number) => as(null, () => scalar<{ broadcast: Record<string, unknown>; hold: string | null }>(
    'select public.app_whatsapp_broadcast_unschedule($1,$2)', [id, version]));

  it('takes a scheduled broadcast that has not started back to drafts, drops its waiting rows and hands back the hold', async () => {
    const b = await broadcast(9020, 'scheduled', { scheduled_at: '2099-01-01T00:00:00Z', version: 3, hold: 'wa_bcast:test-9020' });
    await recipient(b, await chat(9300, 'Lama'), 'Lama', 'pending');
    await recipient(b, await chat(9301, 'Maha'), 'Maha', 'skipped', { error: { reason: 'opted_out' } });
    const result = await unschedule(b, 3);
    expect(result.hold).toBe('wa_bcast:test-9020');
    expect(result.broadcast).toMatchObject({ status: 'draft', scheduled_at: null, total: 0, version: 4, wallet_hold_ref: null });
    expect(await scalar('select count(*)::int from app_whatsapp_broadcast_recipients where broadcast_id=$1', [b])).toBe(0);
  });

  it('refuses once anyone was taken, on a stale version, and for anything but a scheduled broadcast', async () => {
    const started = await broadcast(9021, 'scheduled', { version: 2 });
    await recipient(started, await chat(9302, 'Nora'), 'Nora', 'sending');
    await expect(unschedule(started, 2)).rejects.toThrow('broadcast_started');
    const stale = await broadcast(9022, 'scheduled', { version: 5 });
    await expect(unschedule(stale, 4)).rejects.toThrow('broadcast_changed');
    const done = await broadcast(9023, 'done');
    await expect(unschedule(done, 1)).rejects.toThrow('broadcast_not_scheduled');
    await expect(unschedule(uuid(9999), 1)).rejects.toThrow('broadcast_not_found');
    expect(await scalar('select status from app_whatsapp_broadcasts where id=$1', [started])).toBe('scheduled');
  });

  it('opens a new hold under a new reference when it is scheduled again', async () => {
    const b = await broadcast(9025, 'scheduled', { scheduled_at: '2099-01-01T00:00:00Z', version: 1, hold: 'wa_bcast:first' });
    await unschedule(b, 1);
    await as(null, () => q('select public.app_whatsapp_broadcast_hold($1, $2, $3)', [b, 4, `wa_bcast:${b}:second`]));
    expect(await scalar('select wallet_hold_ref from app_whatsapp_broadcasts where id=$1', [b])).toBe(`wa_bcast:${b}:second`);
    const other = await broadcast(9026, 'draft');
    await expect(as(null, () => q('select public.app_whatsapp_broadcast_hold($1, $2, $3)', [other, 4, `wa_bcast:${b}:x`]))).rejects.toThrow(/must name this broadcast/);
  });

  it('is for the service only: a person goes through the endpoint, which releases the hold', async () => {
    const b = await broadcast(9024, 'scheduled', { version: 1 });
    await expect(as(PEOPLE.owner, () => q('select public.app_whatsapp_broadcast_unschedule($1,$2)', [b, 1]))).rejects.toThrow(/permission denied/);
  });
});

describe('sending again', () => {
  let b = '';
  const people: Record<string, { id: string; wid: string }> = {};
  beforeAll(async () => {
    b = await broadcast(9600);
    const rows: Array<[string, string, Record<string, unknown> | null]> = [
      ['Held', 'failed', { code: 131049 }], ['Busy', 'failed', { code: 'RATE_LIMITED', meta_code: 130429 }], ['Down', 'failed', { code: 'LINE_NOT_ACTIVE' }],
      ['Gone', 'failed', { code: 131026 }], ['NoMarketing', 'failed', { code: 131050 }], ['Reached', 'delivered', null], ['Stopped', 'failed', { code: 131049 }],
      ['HeldToday', 'failed', { code: 131049 }],
    ];
    for (const [index, [name, status, error]] of rows.entries()) {
      people[name] = await chat(9700 + index, name);
      await recipient(b, people[name]!, name, status, { error, sent_at: status === 'delivered' ? '2026-12-01T09:00:00Z' : null,
        // Meta held it back an hour ago: too soon to send again.
        ...(name === 'HeldToday' ? { updated_at: new Date(Date.now() - 3_600_000).toISOString() } : {}) });
    }
    await q(`insert into app_whatsapp_opt_outs(chat_wid, source) values ($1, 'keyword')`, [people.Stopped!.wid]);
  });
  const audience = (person: string, value: Record<string, unknown>) => as(person, () => q<{ name: string }>(
    'select name from app_private.whatsapp_audience($1) order by name', [JSON.stringify(value)]));

  it('takes only those not reached for a reason that can pass, leaving out who asked to stop', async () => {
    expect((await audience(PEOPLE.owner, { resend_of: b })).map((r) => r.name)).toEqual(['Busy', 'Down', 'Held']);
    const report = await as(PEOPLE.owner, () => scalar<Record<string, number>>('select public.app_whatsapp_broadcast_report($1)', [b]));
    // The button's number is who a draft would take: not who asked to stop, not Meta's limit within the day.
    expect(report).toMatchObject({ failed: 7, retryable: 3 });
  });

  it('still counts an ordinary audience for a signed-in person (no function they may not run)', async () => {
    const tag = uuid(9650);
    await q(`insert into app_whatsapp_tags(id, key, label_ar, label_en) values ($1, 'fair', 'المعرض', 'Fair') on conflict do nothing`, [tag]);
    await q(`insert into app_whatsapp_chat_tags(chat_record_id, chat_wid, tag_id) values ($1, $3, $2) on conflict do nothing`, [people.Held!.id, tag, people.Held!.wid]);
    // The name there is the linked client's; this conversation has none, so one row with no name.
    expect(await audience(PEOPLE.owner, { include_tags: [tag], exclude_tags: [] })).toHaveLength(1);
  });

  it('ignores tags and days on a resend, and a resend of nothing gives nobody', async () => {
    expect((await audience(PEOPLE.owner, { resend_of: b, wrote_within_days: 1 })).map((r) => r.name)).toEqual(['Busy', 'Down', 'Held']);
    expect(await audience(PEOPLE.owner, { resend_of: 'not-an-id' })).toEqual([]);
    expect(await audience(PEOPLE.owner, { resend_of: uuid(9601) })).toEqual([]);
  });

  it('refuses a person without the resend key in words, and never asks for it on an ordinary audience', async () => {
    expect(await as(PEOPLE.other, () => scalar('select app_private.has($1,$2)', ['whatsapp', 'whatsapp.broadcasts.resend']))).toBe(false);
    await expect(audience(PEOPLE.other, { resend_of: b })).rejects.toThrow(/needs its own permission/);
    await expect(audience(PEOPLE.other, { include_tags: [], wrote_within_days: 30 })).resolves.toBeDefined();
  });

  it('seeds the key to every role that sends broadcasts, once, and keeps the owner\'s removal on a replay', async () => {
    const missing = await scalar<number>(`select count(*)::int from app_workspace_role_permissions s where s.permission_key = 'whatsapp.broadcasts.send'
      and not exists (select 1 from app_workspace_role_permissions r where r.role_id = s.role_id and r.permission_key = 'whatsapp.broadcasts.resend')`);
    expect(missing).toBe(0);
    const removed = await scalar<number>(`with d as (delete from app_workspace_role_permissions where permission_key = 'whatsapp.broadcasts.resend' returning 1) select count(*)::int from d`);
    expect(removed).toBe(1);
    await db.exec(readFileSync('supabase/migrations/20261221100000_whatsapp_broadcast_resend.sql', 'utf8'));
    expect(await scalar<number>(`select count(*)::int from app_workspace_role_permissions where permission_key = 'whatsapp.broadcasts.resend'`)).toBe(0);
    expect(await scalar('select workspace_kind from app_permission_catalog where key = $1', ['whatsapp.broadcasts.resend'])).toBe('whatsapp');
  });

  it('schedules a resend draft for the chosen recipients, as the caller', async () => {
    await q(`insert into app_whatsapp_templates(template_id, waba_id, name, language, category, status, components)
      select '900961', l.waba_id, 'launch', 'ar', 'MARKETING', 'APPROVED', '[]'::jsonb from app_whatsapp_cloud_lines l where l.session_name = 'app_cloud_a'
      on conflict do nothing`);
    const draft = uuid(9602);
    await q(`insert into app_whatsapp_broadcasts(id,name,session_name,template_name,template_language,status,audience,version)
      values ($1,'Launch again','app_cloud_a','launch','ar','draft',$2,1)`, [draft, JSON.stringify({ include_tags: [], exclude_tags: [], wrote_within_days: null, resend_of: b })]);
    await as(PEOPLE.owner, () => q('select public.app_whatsapp_broadcast_schedule($1, null, 1)', [draft]));
    expect((await q<{ name: string }>('select name from app_whatsapp_broadcast_recipients where broadcast_id = $1 order by name', [draft])).map((r) => r.name))
      .toEqual(['Busy', 'Down', 'Held']);
  });

  it('never takes anyone twice: while the first send-again waits, after it reached them, and on a copy', async () => {
    // The draft above is scheduled with Busy, Down and Held waiting.
    expect(await audience(PEOPLE.owner, { resend_of: b })).toEqual([]);
    expect(await as(PEOPLE.owner, () => scalar<Record<string, number>>('select public.app_whatsapp_broadcast_report($1)', [b]))).toMatchObject({ retryable: 0 });
    const again = uuid(9602);
    await q(`update app_whatsapp_broadcast_recipients set status = case name when 'Busy' then 'delivered' when 'Down' then 'failed' else 'sent' end,
      error = case name when 'Down' then '{"code":"LINE_NOT_ACTIVE"}'::jsonb end where broadcast_id = $1`, [again]);
    await q(`update app_whatsapp_broadcasts set status = 'done' where id = $1`, [again]);
    // Down failed again, so it may go once more; the others were reached.
    expect((await audience(PEOPLE.owner, { resend_of: b })).map((r) => r.name)).toEqual(['Down']);
    // A send-again of the send-again counts from the first broadcast: nobody it already reached, and its own sheet offers none.
    expect((await audience(PEOPLE.owner, { resend_of: again })).map((r) => r.name)).toEqual(['Down']);
    expect(await as(PEOPLE.owner, () => scalar<Record<string, number>>('select public.app_whatsapp_broadcast_report($1)', [again]))).toMatchObject({ retryable: 0 });
    // A send-again's own 131049 waits a day too.
    await q(`update app_whatsapp_broadcast_recipients set error = '{"code":131049}'::jsonb, updated_at = now() where broadcast_id = $1 and name = 'Down'`, [again]);
    expect(await audience(PEOPLE.owner, { resend_of: b })).toEqual([]);
    await q(`update app_whatsapp_broadcast_recipients set error = '{"code":"LINE_NOT_ACTIVE"}'::jsonb where broadcast_id = $1 and name = 'Down'`, [again]);
    // A cancelled send-again before their turn gives them back.
    await q(`update app_whatsapp_broadcasts set status = 'cancelled' where id = $1`, [again]);
    await q(`update app_whatsapp_broadcast_recipients set status = 'pending', error = null where broadcast_id = $1`, [again]);
    expect((await audience(PEOPLE.owner, { resend_of: b })).map((r) => r.name)).toEqual(['Busy', 'Down', 'Held']);
  });
});
