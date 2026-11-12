/**
 * A dead WhatsApp line, on the real migrations in a throwaway database: the one writer, the
 * alert, who is told, the recovery, and that the assistant waits with nothing recorded.
 */
import { readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
// @ts-expect-error A plain script helper, shared with no build.
import { bootAssistantDatabase, PEOPLE, uuid } from '../../scripts/lib/assistant-database.mjs';

let db: PGlite;
const q = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []) => (await db.query<T>(sql, args)).rows;
const scalar = async <T = unknown>(sql: string, args: unknown[] = []): Promise<T> => Object.values((await q<Record<string, T>>(sql, args))[0] ?? { v: null })[0] as T;
const json = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? JSON.stringify(v) : v);
const as = async <T>(user: string, run: () => Promise<T>): Promise<T> => {
  await db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user}',false);`);
  try { return await run(); } finally { await db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`); }
};
const service = async <T>(run: () => Promise<T>): Promise<T> => { await db.exec('SET ROLE service_role'); try { return await run(); } finally { await db.exec('RESET ROLE'); } };
const call = (name: string, ...args: unknown[]) => scalar(`select public.${name}(${args.map((_, i) => `$${i + 1}`).join(',')})`, args.map(json));

const LINE = 'app_sales';
const OTHER = 'app_second';
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const ahead = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
const observe = (status: string, at?: string, line = LINE, source = 'webhook') => service(() => call('app_whatsapp_line_observe', line, status, source, at ?? null));
const observeDetail = (status: string, detail: unknown, at?: string, line = LINE, source = 'webhook') => service(() => call('app_whatsapp_line_observe', line, status, source, at ?? null, detail));
const restrict = (kind: string | null, until?: string, line = LINE) => service(() => call('app_whatsapp_line_restriction_observe', line, kind, until ?? null));
const newContactBlocked = (chat: string, line = LINE) => service(() => call('app_whatsapp_new_contact_send_blocked', line, chat)) as Promise<boolean>;
const downState = (line = LINE) => service(() => call('app_whatsapp_line_down_state', line)) as Promise<{ failure_kind: string | null; banned_until: string | null; needs_relink: boolean } | null>;
const restartLock = (line = LINE) => service(() => scalar<boolean>('select app_private.whatsapp_line_restart_lock($1)', [line]));
const state = (line = LINE) => q<{ status: string; status_at: string; down_since: string | null; last_good_at: string | null; recovered_at: string | null; source: string; failure_kind: string | null; failure_detail: { reason: Record<string, unknown>; expires_at: string | null } | null; failure_at: string | null; restart_outcome: string | null; restriction_kind: string | null; restricted_until: string | null; restriction_seen_at: string | null }>('select * from app_whatsapp_line_state where session_name=$1', [line]).then((r) => r[0]);
const tick = (at = new Date().toISOString()) => scalar<{ raised: number; resolved: number; reminded: number }>('select app_private.health_tick($1)', [at]);
const openAlerts = (line = LINE) => q<{ id: string; severity: string; detail: { error: string } }>(`select * from system_alerts where kind=$1 and resolved_at is null`, [`level_zero_channel:whatsapp:${line}`]);
const alertsEver = (line = LINE) => scalar<number>(`select count(*)::int from system_alerts where kind=$1`, [`level_zero_channel:whatsapp:${line}`]);
const lineNotices = () => q<{ id: string; user_id: string; title_ar: string; title_en: string; body_ar: string; body_en: string; read_at: string | null; url: string }>(`select * from notifications where kind='whatsapp_line_down' order by created_at`);
const health = (line = LINE) => q<{ status: string; error: string | null; last_ok_at: string | null; detail: { heartbeat: string; needs_relink: boolean | null } }>(`select * from app_private.channel_health(now()) where channel_key=$1`, [`whatsapp:${line}`]).then((r) => r[0]!);
const setAlerts = (recipients: string[], grace = 3) => q('update app_whatsapp_line_alert_settings set recipient_user_ids=$1, grace_minutes=$2', [recipients, grace]);

const model = (name: string) => scalar<string>('select id from models where name=$1', [name]);
const insert = async (name: string, data: unknown) => { const id = crypto.randomUUID(); await q('insert into records(id,model_id,data) values($1,$2,$3)', [id, await model(name), JSON.stringify(data)]); return id; };
const policy = (patch: Record<string, unknown>) => q(`update app_wa_agent_policy set config=config||$1::jsonb`, [JSON.stringify(patch)]);
let seq = 8000;
async function customer(line = LINE) {
  const n = seq++;
  const digits = `96650${String(n).padStart(7, '0')}`;
  const client = await insert('clients', { client_name: `Client ${n}`, phone_number: `+${digits}`, initial_action: 'none', client_owner: PEOPLE.agent });
  const chat = `${digits}@c.us`;
  const record = await insert('chats', { client_link: client, wid: chat });
  const message = async (flow: 'in' | 'out' = 'in', body = 'Need three bedrooms') => {
    const id = `m-${crypto.randomUUID()}`;
    await q('insert into chat_messages(id,device_id,chat_wid,conversation_record_id,flow,kind,body,date) values($1,$2,$3,$4,$5,$6,$7,$8)', [id, line, chat, record, flow, 'text', body, new Date().toISOString()]);
    return id;
  };
  return { client, chat, line, message };
}
const enqueue = (id: string, line = LINE) => service(() => call('app_wa_agent_enqueue', line, id)) as Promise<{ queued: boolean; blocked_by?: string }>;
const claim = async () => {
  await q(`update app_wa_agent_jobs set run_after=now()-interval '1 second' where status='queued'`);
  return service(() => call('app_wa_agent_claim')) as Promise<{ id: string; token: string; chat_wid: string } | null>;
};
const commit = (job: { id: string; token: string }) => service(() => call('app_wa_agent_commit', job.id, job.token, { reply: 'Happy to help.', actions: [], language: 'en' })) as Promise<{ committed: boolean }>;
const deliverClaim = () => service(() => call('app_wa_agent_delivery_claim')) as Promise<{ id: string; token: string; chat_wid: string } | null>;
const finish = (o: { id: string; token: string }) => service(() => call('app_wa_agent_delivery_finish', o.id, o.token, `wid-${crypto.randomUUID()}`, false));
const outbox = (chat: string) => q<{ id: string; status: string }>('select id,status from app_wa_agent_outbox where chat_wid=$1 order by created_at,sequence', [chat]);
const job = (chat: string) => scalar<string>('select status from app_wa_agent_jobs where chat_wid=$1 order by created_at desc limit 1', [chat]);
const block = (chat: string, line = LINE) => scalar<string | null>('select app_private.wa_agent_block($1,$2)', [line, chat]);
/** Nothing else queued may answer for the row under test. */
const clearQueues = async () => {
  await q(`update app_wa_agent_jobs set status='suppressed' where status in ('queued','running')`);
  await q(`update app_wa_agent_outbox set status='cancelled' where status='pending'`);
};

beforeAll(async () => {
  db = await bootAssistantDatabase('./');
  await db.exec(`CREATE FUNCTION app_private.pm_property_contact(uuid,text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    ALTER TABLE app_whatsapp_connections ADD COLUMN provider text NOT NULL DEFAULT 'waha', ADD COLUMN owner_user_id uuid;`);
  await db.exec(readFileSync('supabase/migrations/20261112700000_whatsapp_line_orders.sql', 'utf8'));
  await db.exec(readFileSync('supabase/migrations/20261112700200_whatsapp_phone_reminder.sql', 'utf8'));
  await db.exec(readFileSync('supabase/migrations/20261112700300_whatsapp_line_failure_kind.sql', 'utf8'));
  await db.exec(readFileSync('supabase/migrations/20261112700400_whatsapp_line_restrictions.sql', 'utf8'));
  await db.exec(readFileSync('supabase/migrations/20261112700500_whatsapp_agent_block_reasons.sql', 'utf8'));
  await db.exec(`INSERT INTO app_whatsapp_connections(session_name,expected_phone,purpose,label_ar,label_en,pairing_enabled,paired_phone,inbound_enabled) VALUES
    ('${LINE}','+966500000000','sales','خط المبيعات','Sales line',true,'+966500000000',true),
    ('${OTHER}','+966500000009','sales','','',true,'+966500000009',true),
    ('app_paused','+966500000008','sales','','',false,NULL,false);`);
  const role = async (kind: string, key: string) => scalar<string>(`select r.id from app_workspace_roles r join app_workspaces w on w.id=r.workspace_id where w.kind=$1 and r.key=$2`, [kind, key]);
  const workspace = (kind: string) => scalar<string>('select id from app_workspaces where kind=$1', [kind]);
  await as(PEOPLE.owner, async () => {
    await scalar('select public.app_access_save($1,$2,$3)', [await workspace('sales'), 'member_save', JSON.stringify({ user_id: PEOPLE.manager, role_ids: [await role('sales', 'manager')] })]);
    await scalar('select public.app_access_save($1,$2,$3)', [await workspace('sales'), 'member_save', JSON.stringify({ user_id: PEOPLE.agent, role_ids: [await role('sales', 'agent')] })]);
    await scalar('select public.app_access_save($1,$2,$3)', [await workspace('technical'), 'member_save', JSON.stringify({ user_id: PEOPLE.other, role_ids: [await role('technical', 'admin')] })]);
  });
  const project = await insert('all_projects', { project_name: 'Synthetic Project' });
  await q('insert into app_wa_agent_projects(project_id,enabled) values($1,true)', [project]);
  await policy({ mode: 'on', schedule_mode: 'always', max_turns: 50 });
}, 120_000);
afterAll(async () => { await db?.close(); });

beforeEach(async () => {
  await q('delete from app_whatsapp_line_state');
  await q('delete from app_whatsapp_line_phone_state');
  await q(`delete from system_alerts where kind like 'level_zero_channel:%' or kind like 'whatsapp_cloud_phone_stale:%'`);
  await q(`delete from notifications where kind in ('whatsapp_line_down','level_zero_channel','whatsapp_phone_reminder')`);
  await q('delete from app_whatsapp_line_orders');
  await q(`DO $$ BEGIN IF to_regclass('public.app_subscriptions') IS NOT NULL THEN DELETE FROM public.app_subscriptions; END IF; END $$`);
  await q(`update app_whatsapp_connections set provider='waha',owner_user_id=NULL`);
  await q(`update app_whatsapp_line_service_settings set new_contact_daily_cap=20,gentle_new_contact_daily_cap=5,gentle_period_days=14`);
  await q(`update app_whatsapp_line_alert_settings set reminder_days=10`);
  await setAlerts([]);
  await clearQueues();
});

describe('one writer of a line\'s state', () => {
  it('records the status, since when and the last good time', async () => {
    await observe('WORKING', ago(30));
    const up = await state();
    expect(up).toMatchObject({ status: 'WORKING', down_since: null, source: 'webhook' });
    expect(up!.last_good_at).toBeTruthy();
    await observe('stopped', ago(10));
    const down = await state();
    expect(down!.status).toBe('STOPPED');
    expect(Math.abs(new Date(down!.down_since!).getTime() - (Date.now() - 10 * 60_000))).toBeLessThan(60_000);
    expect(down!.last_good_at).toEqual(up!.last_good_at);
  });
  it('keeps the start of the outage through later statuses', async () => {
    await observe('FAILED', ago(10));
    const first = (await state())!.down_since;
    await observe('STARTING', ago(9));
    await observe('SCAN_QR_CODE', ago(8));
    expect((await state())!.down_since).toEqual(first);
    expect((await state())!.status).toBe('SCAN_QR_CODE');
  });
  it('ends the outage on any WORKING, however the line came back', async () => {
    await observe('FAILED', ago(10));
    await observe('WORKING', ago(1), LINE, 'message');
    expect(await state()).toMatchObject({ status: 'WORKING', down_since: null, source: 'message' });
    expect((await state())!.recovered_at).toBeTruthy();
  });
  it('a late retry cannot undo something newer', async () => {
    await observe('WORKING', ago(1));
    expect(await observe('STOPPED', ago(5))).toBe(false);
    expect(await state()).toMatchObject({ status: 'WORKING', down_since: null });
  });
  it('ignores a session that is not a line, and an empty report', async () => {
    expect(await observe('FAILED', undefined, 'app_stray')).toBe(false);
    expect(await observe('', undefined)).toBe(false);
    expect(await scalar('select count(*)::int from app_whatsapp_line_state')).toBe(0);
  });
  it('takes no clock from the future', async () => {
    await observe('FAILED', ahead(60));
    expect(new Date((await state())!.down_since!).getTime()).toBeLessThanOrEqual(Date.now());
  });
  it('is for the server alone', async () => {
    await expect(as(PEOPLE.owner, () => call('app_whatsapp_line_observe', LINE, 'FAILED'))).rejects.toThrow(/permission denied/);
    await expect(as(PEOPLE.owner, () => q('select * from app_whatsapp_line_state'))).rejects.toThrow(/permission denied/);
  });
  it('activation goes through the one writer, in the migration that adds it', () => {
    // app_whatsapp_line_activate is not in this chain; the live proof exercises it.
    const sql = readFileSync('supabase/migrations/20261102600000_whatsapp_line_state.sql', 'utf8');
    expect(sql).toMatch(/public\.app_whatsapp_line_activate\(text,text\)[\s\S]*?PERFORM public\.app_whatsapp_line_observe\(p_session, 'WORKING', 'activate'\)/);
  });
});

describe('why a line failed', () => {
  it('stores a temporary ban and its expiry without asking for a re-link', async () => {
    const at = ago(10);
    const nanoseconds = 3 * 24 * 60 * 60 * 1_000_000_000;
    const reason = { event: 'TemporaryBan', Code: 402, Expire: String(nanoseconds) };
    await observeDetail('FAILED', { reason }, at);
    const current = (await state())!;
    const expectedUntil = new Date(new Date(at).getTime() + nanoseconds / 1_000_000).toISOString();
    expect(current).toMatchObject({ failure_kind: 'banned', failure_at: new Date(at), restart_outcome: null });
    expect(current.failure_detail).toMatchObject({ reason });
    expect(new Date(current.failure_detail!.expires_at!).getTime()).toBe(new Date(expectedUntil).getTime());
    const down = (await downState())!;
    expect(down).toMatchObject({ failure_kind: 'banned', needs_relink: false });
    expect(new Date(down.banned_until!).getTime()).toBe(new Date(expectedUntil).getTime());
    expect((await health()).detail).toMatchObject({ failure_kind: 'banned', needs_relink: false });
    const banner = await as(PEOPLE.agent, () => q<{ failure_kind: string; banned_until: string; needs_relink: boolean }>('select * from app_whatsapp_lines_down()'));
    expect(banner).toHaveLength(1);
    expect(banner[0]).toMatchObject({ failure_kind: 'banned', needs_relink: false });
    expect(await restartLock()).toBe(true);
  });

  it('distinguishes an outdated client from a logout', async () => {
    const outdated = { reason: { event: 'ClientOutdated' } };
    await observeDetail('FAILED', outdated, ago(10));
    expect(await state()).toMatchObject({ failure_kind: 'outdated', failure_detail: outdated });
    expect(await downState()).toMatchObject({ failure_kind: 'outdated', banned_until: null, needs_relink: false });

    await observe('WORKING', ago(5));
    await observeDetail('FAILED', { reason: { event: 'LoggedOut', Reason: 401 } }, ago(2));
    expect(await state()).toMatchObject({ failure_kind: 'logged_out' });
    expect(await downState()).toMatchObject({ failure_kind: 'logged_out', needs_relink: true });
  });

  it('maps the documented numeric reasons and leaves an unknown reason empty', async () => {
    expect(await service(() => call('_waha_failure_kind', { event: 'LoggedOut', Reason: 406 }))).toBe('banned');
    expect(await service(() => call('_waha_failure_kind', { event: 'ConnectFailure', Reason: 405 }))).toBe('outdated');
    expect(await service(() => call('_waha_failure_kind', { event: 'LoggedOut', Reason: 401 }))).toBe('logged_out');
    expect(await service(() => call('_waha_failure_kind', { event: 'CATRefreshError' }))).toBeNull();
  });

  it('lets a late webhook explain the current outage without reordering it, and WORKING clears it', async () => {
    const probeAt = ago(5);
    const webhookAt = ago(6);
    await observe('FAILED', probeAt, LINE, 'send');
    expect(await observeDetail('FAILED', { reason: { event: 'ClientOutdated' } }, webhookAt)).toBe(false);
    const current = (await state())!;
    expect(new Date(current.status_at).getTime()).toBe(new Date(probeAt).getTime());
    expect(current).toMatchObject({ source: 'send', failure_kind: 'outdated', failure_at: new Date(webhookAt) });
    await observe('WORKING', ago(1));
    expect(await state()).toMatchObject({ failure_kind: null, failure_detail: null, failure_at: null, restart_outcome: null });
  });

  it('locks automatic restarts after one lands on QR until the line works again', async () => {
    await observe('WORKING', ago(30));
    await observe('STARTING', ago(11), LINE, 'automatic_restart');
    expect(await restartLock()).toBe(false);
    await observe('SCAN_QR_CODE', ago(10), LINE, 'automatic_restart');
    expect(await restartLock()).toBe(true);
    await observe('STARTING', ago(9), LINE, 'automatic_restart');
    expect((await state())!.restart_outcome).toBe('SCAN_QR_CODE');
    expect(await restartLock()).toBe(true);
    await observe('WORKING', ago(1));
    expect(await restartLock()).toBe(false);
    await observe('SCAN_QR_CODE', ago(1), LINE, 'settings');
    expect(await restartLock()).toBe(false);
  });
});

describe('restrictions on a WORKING line', () => {
  it('blocks a new contact but not a reply, and never becomes a down-line reason', async () => {
    const existing = await customer();
    await observe('WORKING', ago(2));
    await enqueue(await existing.message());
    expect(await restrict('timelock', ahead(60))).toBe(true);
    expect(await state()).toMatchObject({ status: 'WORKING', down_since: null, restriction_kind: 'timelock' });
    expect((await state())!.restriction_seen_at).toBeTruthy();
    expect(await newContactBlocked(existing.chat)).toBe(false);
    expect(await block(existing.chat)).toBeNull();
    expect(await as(PEOPLE.agent, () => q('select is_outage,status,restriction_kind from app_whatsapp_lines_down()'))).toEqual([
      { is_outage: false, status: 'WORKING', restriction_kind: 'timelock' },
    ]);

    const fresh = await customer();
    await fresh.message('out', 'Our first outreach');
    expect(await newContactBlocked(fresh.chat)).toBe(true);
  });

  it('blocks capping, only records warnings, and clears an expired reading', async () => {
    const c = await customer();
    await observe('WORKING');
    await restrict('capped', ahead(60));
    expect(await newContactBlocked(c.chat)).toBe(true);
    await restrict('capping_warning', ahead(30));
    expect(await state()).toMatchObject({ status: 'WORKING', restriction_kind: 'capping_warning' });
    expect(await newContactBlocked(c.chat)).toBe(false);
    await restrict('timelock', ago(1));
    expect(await state()).toMatchObject({ restriction_kind: null, restricted_until: null });
    expect((await state())!.restriction_seen_at).toBeTruthy();
    expect(await newContactBlocked(c.chat)).toBe(false);
  });

  it('is readable and writable by the service role alone', async () => {
    await observe('WORKING');
    await expect(as(PEOPLE.owner, () => call('app_whatsapp_line_restriction_observe', LINE, 'capped', ahead(60)))).rejects.toThrow(/permission denied/);
    await expect(as(PEOPLE.owner, () => call('app_whatsapp_new_contact_send_blocked', LINE, '966500000001@c.us'))).rejects.toThrow(/permission denied/);
  });
});

describe('connection health reads that state', () => {
  it('a line nobody has reported on yet stays ok and says so', async () => {
    expect(await health()).toMatchObject({ status: 'ok', error: null, last_ok_at: null });
    expect((await health()).detail.heartbeat).toBe('unavailable');
  });
  it('a working line is ok with its last good time', async () => {
    await observe('WORKING');
    const h = await health();
    expect(h.status).toBe('ok');
    expect(h.last_ok_at).toBeTruthy();
    expect(h.detail.heartbeat).toBe('session_status');
  });
  it('a restart inside the grace is not an outage', async () => {
    await observe('STARTING', ago(1));
    expect((await health()).status).toBe('ok');
    expect(await tick()).toMatchObject({ raised: 0 });
    expect(await lineNotices()).toHaveLength(0);
  });
  it('a line down past the grace reports an error naming its status', async () => {
    await observe('SCAN_QR_CODE', ago(10));
    const h = await health();
    expect(h).toMatchObject({ status: 'error', error: 'SCAN_QR_CODE' });
    expect(h.detail.needs_relink).toBe(true);
  });
  it('a paused line is off, whatever it last said', async () => {
    await observe('FAILED', ago(10), 'app_paused');
    expect((await health('app_paused')).status).toBe('off');
    await tick();
    expect(await openAlerts('app_paused')).toHaveLength(0);
  });
  it('the grace is the setting', async () => {
    await setAlerts([], 30);
    await observe('FAILED', ago(10));
    expect((await health()).status).toBe('ok');
    await setAlerts([], 5);
    expect((await health()).status).toBe('error');
  });
});

describe('the alert', () => {
  it('opens one alert and one notification per person, however many ticks see it', async () => {
    await setAlerts([PEOPLE.manager, PEOPLE.other]);
    await observe('FAILED', ago(10));
    for (let i = 0; i < 5; i += 1) await tick();
    expect(await openAlerts()).toHaveLength(1);
    expect((await openAlerts())[0]!.severity).toBe('error');
    const notes = await lineNotices();
    expect(notes.map((n) => n.user_id).sort()).toEqual([PEOPLE.manager, PEOPLE.other].sort());
  });
  it('says which line, since when and what to do, in both languages', async () => {
    await setAlerts([PEOPLE.manager]);
    await observe('SCAN_QR_CODE', ago(10));
    await tick();
    const [n] = await lineNotices();
    expect(n!.title_en).toContain('Sales line');
    expect(n!.title_ar).toContain('خط المبيعات');
    expect(n!.body_en).toMatch(/Since (Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday) \d{1,2} [A-Z][a-z]+ · \d{1,2}:\d{2} (AM|PM)\./);
    expect(n!.body_ar).toMatch(/منذ (الأحد|الاثنين|الثلاثاء|الأربعاء|الخميس|الجمعة|السبت) \d{1,2} (يناير|فبراير|مارس|أبريل|مايو|يونيو|يوليو|أغسطس|سبتمبر|أكتوبر|نوفمبر|ديسمبر) · \d{1,2}:\d{2} (ص|م)\./);
    expect(n!.body_ar).not.toMatch(/[A-Za-z]{3,}|[٠-٩]/);
    expect(n!.body_en).toContain('re-link it from the company phone');
    expect(n!.body_ar).toContain('أعد ربطه من جوال الشركة');
    expect(n!.url).toBe('/settings/whatsapp?tab=numbers');
  });
  it('never promises that something restarts the line by itself', async () => {
    await setAlerts([PEOPLE.manager]);
    await observe('STOPPED', ago(10));
    await tick();
    const [n] = await lineNotices();
    expect(n!.body_en).toContain('Restart it from Settings');
    expect(`${n!.body_en} ${n!.body_ar}`).not.toMatch(/trying to bring it back|يحاول إعادته/);
  });
  it('is not an escalation, so log-only mode cannot swallow it', async () => {
    expect(await scalar('select $1 = any(app_private.lz_escalation_kinds())', ['whatsapp_line_down'])).toBe(false);
  });
  it('closes by itself when the line is back, and the notice with it', async () => {
    await setAlerts([PEOPLE.manager]);
    await observe('FAILED', ago(10));
    await tick();
    expect(await openAlerts()).toHaveLength(1);
    await observe('WORKING');
    expect(await tick()).toMatchObject({ resolved: 1 });
    expect(await openAlerts()).toHaveLength(0);
    expect((await lineNotices())[0]!.read_at).toBeTruthy();
  });
  it('the next outage gets its own alert and notification', async () => {
    await setAlerts([PEOPLE.manager]);
    await observe('FAILED', ago(30));
    await tick();
    await observe('WORKING', ago(20));
    await tick();
    await observe('FAILED', ago(10));
    await tick();
    expect(await alertsEver()).toBe(2);
    expect(await openAlerts()).toHaveLength(1);
    expect(await lineNotices()).toHaveLength(2);
  });
  it('one dead line does not touch another', async () => {
    await observe('WORKING', undefined, OTHER);
    await observe('FAILED', ago(10));
    await tick();
    expect(await openAlerts()).toHaveLength(1);
    expect(await openAlerts(OTHER)).toHaveLength(0);
  });
  it('pausing a dead line closes its alert', async () => {
    await observe('FAILED', ago(10));
    await tick();
    await q(`update app_whatsapp_connections set inbound_enabled=false where session_name=$1`, [LINE]);
    await tick();
    await q(`update app_whatsapp_connections set inbound_enabled=true where session_name=$1`, [LINE]);
    expect(await openAlerts()).toHaveLength(0);
  });
  it('with nobody chosen it goes to the Sales supervisor, as other connections do', async () => {
    await observe('FAILED', ago(10));
    await tick();
    expect((await lineNotices()).map((n) => n.user_id)).toEqual([await scalar(`select app_private.ws_supervisor(app_private.workspace_of_kind('sales'),NULL)`)]);
  });
  it('someone who left falls back the same way', async () => {
    await q(`update users set is_active=false where id=$1`, [PEOPLE.other]);
    await setAlerts([PEOPLE.other]);
    expect(await scalar(`select app_private.whatsapp_line_recipients(app_private.workspace_of_kind('sales'))`)).not.toContain(PEOPLE.other);
    await q(`update users set is_active=true where id=$1`, [PEOPLE.other]);
  });
  it('reminds the people chosen every hour, and stops at recovery', async () => {
    await setAlerts([PEOPLE.manager]);
    await observe('FAILED', ago(10));
    await tick();
    expect(await tick(ahead(30))).toMatchObject({ reminded: 0 });
    expect(await tick(ahead(70))).toMatchObject({ reminded: 1 });
    expect(await tick(ahead(71))).toMatchObject({ reminded: 0 });
    const r = await q<{ user_id: string; body_en: string }>(`select user_id,body_en from notifications where dedupe_key like 'level_zero_channel_reminder:%'`);
    expect(r.map((x) => x.user_id)).toEqual([PEOPLE.manager]);
    await observe('WORKING');
    await tick(ahead(72));
    expect(await tick(ahead(130))).toMatchObject({ reminded: 0 });
  });
  it('keeps telling the supervisor about every other connection', async () => {
    await db.exec(`CREATE TABLE IF NOT EXISTS public.app_maqsam_sync(last_success_at timestamptz, last_error text, cursor_at timestamptz); DELETE FROM public.app_maqsam_sync;
      INSERT INTO public.app_maqsam_sync VALUES (now()-interval '1 hour', 'boom', now());`);
    await setAlerts([PEOPLE.manager]);
    await tick();
    const told = await q<{ user_id: string; dedupe_key: string }>(`select user_id,dedupe_key from notifications where kind='level_zero_channel'`);
    expect(told).toHaveLength(1);
    expect(told[0]!.user_id).toBe(await scalar(`select app_private.ws_supervisor(app_private.workspace_of_kind('sales'),NULL)`));
    await db.exec('DROP TABLE public.app_maqsam_sync');
    await q(`delete from system_alerts where kind='level_zero_channel:maqsam_sync'`);
  });
});

describe('who may do what', () => {
  it('both permissions are in the catalog with labels in both languages', async () => {
    const rows = await q<{ key: string; workspace_kind: string; label_ar: string; label_en: string }>(`select key,workspace_kind,label_ar,label_en from app_permission_catalog where key in ('connections.alerts.manage','conversations.line_status') order by key`);
    expect(rows.map((r) => [r.key, r.workspace_kind])).toEqual([['connections.alerts.manage', 'technical'], ['conversations.line_status', 'sales']]);
    for (const r of rows) { expect(r.label_ar).toMatch(/[ء-ي]/); expect(r.label_en).toMatch(/[a-z]/); }
  });
  it('every role that holds the connections holds the setting', async () => {
    const missing = await scalar<number>(`select count(*)::int from app_workspace_role_permissions p where p.permission_key='connections.manage'
      and not exists (select 1 from app_workspace_role_permissions a where a.role_id=p.role_id and a.permission_key='connections.alerts.manage')`);
    expect(missing).toBe(0);
    expect(await scalar(`select count(*)::int from app_workspace_role_permissions where permission_key='connections.alerts.manage'`)).toBeGreaterThan(0);
  });
  it('every Sales role sees the banner', async () => {
    const missing = await scalar<number>(`select count(*)::int from app_workspace_roles r where r.workspace_id=app_private.workspace_of_kind('sales')
      and not exists (select 1 from app_workspace_role_permissions a where a.role_id=r.id and a.permission_key='conversations.line_status')`);
    expect(missing).toBe(0);
  });
  it('the setting refuses without its permission, on the server', async () => {
    await expect(as(PEOPLE.agent, () => call('app_whatsapp_line_alerts'))).rejects.toThrow(/Permission required/);
    await expect(as(PEOPLE.agent, () => call('app_whatsapp_line_alerts_save', [], 3, 1))).rejects.toThrow(/Permission required/);
  });
  it('saves who is told, checks every value and logs it', async () => {
    const before = await as(PEOPLE.other, () => call('app_whatsapp_line_alerts')) as { version: number; people: Array<{ id: string }> };
    expect(before.people.length).toBeGreaterThan(0);
    await expect(as(PEOPLE.other, () => scalar('select public.app_whatsapp_line_alerts_save($1,$2,$3)', [[PEOPLE.manager], 3, before.version + 9]))).rejects.toMatchObject({ code: 'WS409' });
    await expect(as(PEOPLE.other, () => scalar('select public.app_whatsapp_line_alerts_save($1,$2,$3)', [[PEOPLE.manager], 99, before.version]))).rejects.toMatchObject({ code: 'WS422' });
    await expect(as(PEOPLE.other, () => scalar('select public.app_whatsapp_line_alerts_save($1,$2,$3)', [[uuid(999)], 3, before.version]))).rejects.toMatchObject({ code: 'WS422' });
    const saved = await as(PEOPLE.other, () => scalar('select public.app_whatsapp_line_alerts_save($1,$2,$3)', [[PEOPLE.manager, PEOPLE.manager], 7, before.version])) as { recipient_user_ids: string[]; grace_minutes: number; version: number };
    expect(saved).toMatchObject({ recipient_user_ids: [PEOPLE.manager], grace_minutes: 7, version: before.version + 1 });
    expect(await scalar(`select count(*)::int from app_access_audit where action='whatsapp_line_alerts_save'`)).toBe(1);
  });
  it('the banner opens to Sales roles and to those who read connection status, and to nobody else', async () => {
    await observe('SCAN_QR_CODE', ago(10));
    await observe('STARTING', ago(1), OTHER);
    const lines = await as(PEOPLE.agent, () => q<{ session_name: string; is_outage: boolean; needs_relink: boolean; label_en: string; time_zone: string }>('select * from app_whatsapp_lines_down()'));
    expect(lines.map((l) => [l.session_name, l.is_outage, l.needs_relink])).toEqual([[LINE, true, true], [OTHER, false, false]]);
    expect(lines[0]!.label_en).toBe('Sales line');
    expect(lines[0]!.time_zone).toBeTruthy();
    await expect(as(PEOPLE.other, () => q('select * from app_whatsapp_lines_down()'))).resolves.toHaveLength(2);
    await q(`delete from app_workspace_role_permissions where permission_key in ('conversations.line_status') and role_id in (select r.id from app_workspace_roles r where r.key='agent')`);
    await expect(as(PEOPLE.agent, () => q('select * from app_whatsapp_lines_down()'))).rejects.toMatchObject({ code: 'WS403' });
    await q(`insert into app_workspace_role_permissions(role_id,permission_key,scope) select r.id,'conversations.line_status','all' from app_workspace_roles r where r.key='agent' and r.workspace_id=app_private.workspace_of_kind('sales')`);
  });
  it('a person reads and closes only their own notices', async () => {
    await setAlerts([PEOPLE.manager]);
    await observe('FAILED', ago(10));
    await tick();
    const mine = await as(PEOPLE.manager, () => call('app_whatsapp_line_notices')) as Array<{ id: string }>;
    expect(mine).toHaveLength(1);
    expect(await as(PEOPLE.agent, () => call('app_whatsapp_line_notices'))).toEqual([]);
    await as(PEOPLE.agent, () => call('app_whatsapp_line_notice_read', mine[0]!.id));
    expect(await as(PEOPLE.manager, () => call('app_whatsapp_line_notices'))).toHaveLength(1);
    await as(PEOPLE.manager, () => call('app_whatsapp_line_notice_read', mine[0]!.id));
    expect(await as(PEOPLE.manager, () => call('app_whatsapp_line_notices'))).toEqual([]);
  });
});

describe('the assistant waits for a dead line', () => {
  const held = (client: string) => q<{ id: string; status: string; cancel_reason: string | null }>(`select id,status,cancel_reason from app_customer_outbox where client_id=$1 and kind='sequence_step' order by scheduled_for`, [client]);
  const followupTick = () => service(() => call('app_wa_agent_followup_tick')) as Promise<{ queued: number; waiting: number; ended: number }>;
  const due = (client: string, at: string) => q(`update app_customer_outbox set scheduled_for=$2 where id=(select id from app_customer_outbox where client_id=$1 and status='held_capability_off' order by scheduled_for limit 1)`, [client, at]);
  const conversation = (chat: string) => scalar<number>('select turns from app_wa_agent_conversations where chat_wid=$1', [chat]);
  const firstTurn = async (c: Awaited<ReturnType<typeof customer>>) => {
    await enqueue(await c.message(), c.line);
    const j = await claim();
    await commit(j!);
  };

  it('is the last reason, so any other reason keeps its name', async () => {
    const c = await customer();
    await enqueue(await c.message());
    await observe('FAILED');
    expect(await block(c.chat)).toBe('line_down');
    await policy({ mode: 'off' });
    expect(await block(c.chat)).toBe('mode_off');
    await policy({ mode: 'on' });
  });
  it('acts at once, with no grace: a message must not leave on a restarting line', async () => {
    const c = await customer();
    await enqueue(await c.message());
    expect(await block(c.chat)).toBeNull();
    await observe('STARTING');
    expect(await block(c.chat)).toBe('line_down');
    await observe('WORKING');
    expect(await block(c.chat)).toBeNull();
  });
  it('a customer who writes during an outage is answered when the line is back', async () => {
    const c = await customer();
    await observe('FAILED');
    expect(await enqueue(await c.message())).toMatchObject({ queued: true });
    expect(await claim()).toBeNull();
    expect(await job(c.chat)).toBe('queued');
    await observe('WORKING');
    expect((await claim())?.chat_wid).toBe(c.chat);
  });
  it('a dead line does not hold up a line that works', async () => {
    const dead = await customer();
    const alive = await customer(OTHER);
    await observe('FAILED');
    await enqueue(await dead.message());
    await enqueue(await alive.message(), OTHER);
    expect((await claim())?.chat_wid).toBe(alive.chat);
  });
  it('a reply made just before the line died waits in the outbox', async () => {
    const c = await customer();
    await enqueue(await c.message());
    const j = await claim();
    await observe('FAILED');
    expect(await commit(j!)).toMatchObject({ committed: true });
    expect(await outbox(c.chat)).toMatchObject([{ status: 'pending' }]);
    expect(await deliverClaim()).toBeNull();
    expect(await outbox(c.chat)).toMatchObject([{ status: 'pending' }]);
    await observe('WORKING');
    const o = await deliverClaim();
    expect(o?.chat_wid).toBe(c.chat);
    await finish(o!);
    expect(await outbox(c.chat)).toMatchObject([{ status: 'sent' }]);
  });
  it('one line\'s waiting rows do not hold up another line\'s delivery', async () => {
    const dead = await customer();
    const alive = await customer(OTHER);
    await firstTurn(dead);
    await firstTurn(alive);
    await observe('FAILED');
    expect((await deliverClaim())?.chat_wid).toBe(alive.chat);
  });
  it('a delivery that met a dead line goes back to waiting with nothing recorded', async () => {
    const c = await customer();
    await firstTurn(c);
    const o = await deliverClaim();
    const turns = await conversation(c.chat);
    await observe('FAILED');
    expect(await service(() => call('app_wa_agent_delivery_ready', o!.id, o!.token))).toBe(false);
    expect(await service(() => call('app_wa_agent_delivery_release', o!.id, o!.token))).toBe(true);
    expect(await outbox(c.chat)).toMatchObject([{ status: 'pending' }]);
    expect(await conversation(c.chat)).toBe(turns);
    expect(await scalar(`select count(*)::int from app_wa_agent_outbox where chat_wid=$1 and status in ('failed','uncertain')`, [c.chat])).toBe(0);
    await observe('WORKING');
    const again = await deliverClaim();
    expect(again?.id).toBe(o!.id);
    expect(await service(() => call('app_wa_agent_delivery_ready', again!.id, again!.token))).toBe(true);
    await finish(again!);
  });
  it('release cannot touch a delivery it does not hold, or one already sent', async () => {
    const c = await customer();
    await firstTurn(c);
    const o = await deliverClaim();
    expect(await service(() => call('app_wa_agent_delivery_release', o!.id, uuid(1)))).toBe(false);
    await finish(o!);
    expect(await service(() => call('app_wa_agent_delivery_release', o!.id, o!.token))).toBe(false);
    expect(await outbox(c.chat)).toMatchObject([{ status: 'sent' }]);
  });
  it('a person\'s message still ends the assistant\'s part during an outage', async () => {
    const c = await customer();
    await enqueue(await c.message());
    await observe('FAILED');
    await c.message('out', 'I will take this one');
    expect(await block(c.chat)).toBe('human');
  });
  describe('follow-up rounds', () => {
    beforeAll(async () => {
      const version = await scalar<number>('select version from app_wa_agent_policy');
      const project = await scalar<string>('select project_id from app_wa_agent_projects limit 1');
      await as(PEOPLE.manager, () => call('app_wa_agent_save', { followups: { enabled: true, gaps_days: [2, 5] } }, [{ id: project, enabled: true, knowledge: {} }], version));
    });
    beforeEach(async () => { await q(`update app_customer_outbox set status='cancelled' where status='held_capability_off'`); });
    const round = async () => {
      const c = await customer();
      await firstTurn(c);
      const o = await deliverClaim();
      await finish(o!);
      return c;
    };
    it('wait on a dead line, whatever their age, and nothing is cancelled', async () => {
      const c = await round();
      await due(c.client, ago(60 * 24 * 5));
      await observe('FAILED', ago(60 * 24 * 5));
      expect(await followupTick()).toMatchObject({ queued: 0, ended: 0 });
      expect((await held(c.client))[0]).toMatchObject({ status: 'held_capability_off', cancel_reason: null });
    });
    it('their days count from when the line came back, so an outage eats no round', async () => {
      const c = await round();
      await due(c.client, ago(60 * 24 * 5));
      await observe('FAILED', ago(60 * 24 * 5));
      await observe('WORKING', ago(1));
      expect(await followupTick()).toMatchObject({ queued: 1, ended: 0 });
      expect((await held(c.client))[0]).toMatchObject({ status: 'queued' });
    });
    it('a round truly too late is still dropped once the line has long been back', async () => {
      const c = await round();
      await due(c.client, ago(60 * 24 * 5));
      await observe('FAILED', ago(60 * 24 * 5));
      await observe('WORKING', ago(60 * 24 * 3));
      expect(await followupTick()).toMatchObject({ queued: 0, ended: 1 });
      expect((await held(c.client))[0]).toMatchObject({ status: 'cancelled', cancel_reason: 'too_late' });
    });
    it('a dead line\'s rounds do not fill the batch', async () => {
      const dead = await round();
      await due(dead.client, ago(60));
      const alive = await customer(OTHER);
      await firstTurn(alive);
      await finish((await deliverClaim())!);
      await due(alive.client, ago(10));
      await observe('FAILED', ago(30));
      expect(await service(() => scalar('select public.app_wa_agent_followup_tick(1)'))).toMatchObject({ queued: 1 });
      expect((await held(alive.client))[0]).toMatchObject({ status: 'queued' });
    });
  });
});


describe('assistant line reasons', () => {
  const open = async (line = LINE, inboundMinutesAgo: number | null = null) => {
    const c = await customer(line);
    let id: string | null = null;
    let inbound: string | null = null;
    if (inboundMinutesAgo !== null) {
      id = await c.message();
      inbound = ago(inboundMinutesAgo);
      await q('update chat_messages set date=$2 where id=$1', [id, inbound]);
    }
    await q(`insert into app_wa_agent_conversations(session,chat_wid,client_id,last_inbound,status) values($1,$2,$3,$4,'active')`, [line, c.chat, c.client, inbound ?? '-infinity']);
    return { ...c, id };
  };
  const order = async (line = LINE, liveDaysAgo = 30, kind: 'wassel' | 'official' = 'wassel') => scalar<string>(`
    WITH x AS (SELECT gen_random_uuid() AS id)
    INSERT INTO app_whatsapp_line_orders(id,kind,phone_e164,connection_session,state,wallet_subscription_ref,risk_notice_accepted_at,updated_at)
    SELECT id,$2,$3,$1,'live','wa_line:'||id::text,now(),now()-($4||' days')::interval FROM x RETURNING id`, [line, kind, `+96651${String(seq++).padStart(7, '0')}`, liveDaysAgo]);
  const pause = (id: string) => q('insert into app_subscriptions(ref,state) values($1,$2)', [`wa_line:${id}`, 'paused']);

  it('does not require the optional wallet objects', async () => {
    const c = await open();
    expect(await block(c.chat)).toBeNull();
  });

  describe('with the wallet boundary installed', () => {
    beforeAll(async () => {
      await db.exec(`CREATE TABLE public.app_subscriptions(ref text PRIMARY KEY, state text NOT NULL);
        CREATE FUNCTION public.app_wallet_status() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT '{"ok":true}'::jsonb $$;`);
    });

    it('holds new outreach for paused billing, but never a reply within 24 hours', async () => {
      const id = await order();
      await pause(id);
      const fresh = await open();
      const reply = await open(LINE, 60);
      expect(await block(fresh.chat)).toBe('line_paused_billing');
      expect(await block(reply.chat)).toBeNull();
    });

    it('keeps line_down first and still waits', async () => {
      const c = await open(LINE, 60 * 25);
      await pause(await order());
      await observe('FAILED');
      expect(await block(c.chat)).toBe('line_down');
      await observe('WORKING');
      expect(await block(c.chat)).toBe('line_paused_billing');
    });

    it('queues, commits and delivers again after a billing wait without cancelling work', async () => {
      const c = await open(LINE, 60 * 25);
      expect(await enqueue(c.id!)).toMatchObject({ queued: true });
      const j = await claim();
      const id = await order();
      await pause(id);
      expect(await claim()).toBeNull();
      expect(await commit(j!)).toMatchObject({ committed: true });
      expect(await outbox(c.chat)).toMatchObject([{ status: 'pending' }]);
      expect(await deliverClaim()).toBeNull();
      await q('delete from app_subscriptions where ref=$1', [`wa_line:${id}`]);
      expect((await deliverClaim())?.chat_wid).toBe(c.chat);
      expect(await outbox(c.chat)).toMatchObject([{ status: 'sending' }]);
    });
  });

  it('refuses a restricted new chat but not a customer reply', async () => {
    await observe('WORKING');
    await restrict('timelock', ahead(60));
    const fresh = await open();
    const reply = await open(LINE, 60);
    expect(await block(fresh.chat)).toBe('restricted_new_contact');
    expect(await block(reply.chat)).toBeNull();
  });

  it('requires a template on an official line outside the 24-hour window', async () => {
    await q(`update app_whatsapp_connections set provider='meta_cloud' where session_name=$1`, [OTHER]);
    const fresh = await open(OTHER);
    const stale = await open(OTHER, 60 * 25);
    const reply = await open(OTHER, 60 * 23);
    expect(await block(fresh.chat, OTHER)).toBe('window_closed');
    expect(await block(stale.chat, OTHER)).toBe('window_closed');
    expect(await block(reply.chat, OTHER)).toBeNull();
  });

  it('counts new chats once per day and permits replies', async () => {
    await order();
    const first = await open();
    const outbound = await first.message('out');
    await q(`update chat_messages set send_source='ai' where id=$1`, [outbound]);
    await q('update app_whatsapp_line_service_settings set new_contact_daily_cap=1');
    const capped = await open();
    const reply = await open(LINE, 60);
    expect(await block(capped.chat)).toBe('new_contact_cap');
    expect(await block(reply.chat)).toBeNull();
  });

  it('uses the gentle cap after the line goes live, then the ordinary cap', async () => {
    await order(LINE, 0);
    await q('update app_whatsapp_line_service_settings set new_contact_daily_cap=20,gentle_new_contact_daily_cap=0,gentle_period_days=14');
    const c = await open();
    expect(await block(c.chat)).toBe('new_contact_cap');
    await q('update app_whatsapp_line_service_settings set gentle_period_days=0');
    expect(await block(c.chat)).toBeNull();
  });

  it('holds a capped turn in the queue and claims it when the cap opens', async () => {
    const c = await open();
    await q('insert into app_wa_agent_jobs(session,chat_wid) values($1,$2)', [LINE, c.chat]);
    await q('update app_whatsapp_line_service_settings set new_contact_daily_cap=0,gentle_period_days=0');
    expect(await block(c.chat)).toBe('new_contact_cap');
    expect(await claim()).toBeNull();
    expect(await job(c.chat)).toBe('queued');
    await q('update app_whatsapp_line_service_settings set new_contact_daily_cap=20');
    expect((await claim())?.chat_wid).toBe(c.chat);
  });

  it('exposes the same check to the server send gate, not browser roles', async () => {
    const c = await open();
    expect(await service(() => call('app_wa_agent_block', LINE, c.chat))).toBeNull();
    await expect(as(PEOPLE.owner, () => call('app_wa_agent_block', LINE, c.chat))).rejects.toThrow(/permission denied/);
  });
});


describe('physical phone reminders', () => {
  beforeEach(async () => {
    await q('delete from chat_messages');
    await q(`update app_whatsapp_connections set inbound_enabled=(session_name=$1)`, [LINE]);
  });
  afterEach(async () => {
    await q(`update app_whatsapp_connections set inbound_enabled=true where session_name=$1`, [OTHER]);
  });
  const sweep = (at = new Date().toISOString()) => service(() => call('app_whatsapp_phone_reminder_sweep', at)) as Promise<{ reminded: number; alerts: number }>;
  const phoneNotices = () => q<{ user_id: string; dedupe_key: string }>(`select user_id,dedupe_key from notifications where kind='whatsapp_phone_reminder' order by created_at,dedupe_key`);
  const typed = (id: string, at: string, line = LINE) => q(`insert into chat_messages(id,device_id,chat_wid,flow,kind,body,date) values($1,$2,'966500000001@c.us','out','text','Typed on the phone',$3)`, [id, line, at]);
  const ownerOrder = () => q('update app_whatsapp_connections set owner_user_id=$2 where session_name=$1', [LINE, PEOPLE.agent]);

  it('uses only a typed phone message, then tells the owner and recipients once per cycle', async () => {
    await observe('WORKING');
    await setAlerts([PEOPLE.manager]);
    await ownerOrder();
    const seen = ago(60);
    await typed('typed-on-phone', seen);
    await typed('gateway_3EB0ABCDEF_', new Date().toISOString());
    await q(`insert into chat_messages(id,device_id,chat_wid,flow,date) values('app-sent',$1,'966500000001@c.us','out',now())`, [LINE]);
    await q(`update chat_messages set send_source='app' where id='app-sent'`);
    await typed('failed:also-not-proof', new Date().toISOString());
    await sweep();
    expect(new Date(await scalar<string>('select phone_seen_at from app_whatsapp_line_phone_state where session_name=$1', [LINE])).getTime()).toBe(new Date(seen).getTime());

    const at = ahead(60 * 24 * 11);
    expect(await sweep(at)).toMatchObject({ reminded: 1 });
    expect((await phoneNotices()).map((n) => n.user_id).sort()).toEqual([PEOPLE.agent, PEOPLE.manager].sort());
    expect(await sweep(at)).toMatchObject({ reminded: 0 });
    expect(await phoneNotices()).toHaveLength(2);
    await sweep(ahead(60 * 24 * 22));
    expect(await phoneNotices()).toHaveLength(4);
  });

  it('honours the 13-day ceiling and skips a line that is down', async () => {
    await observe('WORKING');
    await setAlerts([PEOPLE.manager]);
    await typed('typed-before-reminder', new Date().toISOString());
    await q('update app_whatsapp_line_alert_settings set reminder_days=13');
    await expect(q('update app_whatsapp_line_alert_settings set reminder_days=14')).rejects.toThrow();
    expect(await sweep(ahead(60 * 24 * 12))).toMatchObject({ reminded: 0 });
    await observe('FAILED', new Date().toISOString());
    expect(await sweep(ahead(60 * 24 * 14))).toMatchObject({ reminded: 0 });
    expect(await phoneNotices()).toHaveLength(0);
    await observe('WORKING');
    expect(await sweep(ahead(60 * 24 * 14))).toMatchObject({ reminded: 1 });
  });

  it('does not mistake a gateway-generated id or an app send for phone activity', async () => {
    await observe('WORKING');
    await setAlerts([PEOPLE.manager]);
    await typed('outgoing_3EB0A0A0A0_', new Date().toISOString());
    await q(`insert into chat_messages(id,device_id,chat_wid,flow,date,send_source) values('application-send',$1,'966500000001@c.us','out',now(),'workflow')`, [LINE]);
    expect(await sweep()).toMatchObject({ reminded: 1 });
    expect(await scalar('select phone_seen_at from app_whatsapp_line_phone_state where session_name=$1', [LINE])).toBeNull();
  });

  it('alerts on a stale Wassel cloud phone without notifying a person', async () => {
    const at = '2026-11-01T12:00:00.000Z';
    await observe('WORKING', at);
    await setAlerts([PEOPLE.manager]);
    await q(`insert into app_whatsapp_line_phone_state(session_name,phone_kind) values($1,'wassel_cloud')`, [LINE]);
    await typed('cloud-phone-last-seen', '2026-10-20T12:00:00.000Z');
    expect(await sweep(at)).toMatchObject({ alerts: 0 });
    expect(await sweep('2026-11-01T12:00:01.000Z')).toMatchObject({ alerts: 1 });
    expect(await sweep('2026-11-01T12:00:02.000Z')).toMatchObject({ alerts: 0 });
    expect(await phoneNotices()).toHaveLength(0);
    expect(await scalar(`select count(*)::int from system_alerts where kind=$1 and resolved_at is null`, [`whatsapp_cloud_phone_stale:${LINE}`])).toBe(1);
    await typed('cloud-phone-opened', '2026-11-01T13:00:00.000Z');
    await sweep('2026-11-01T13:00:00.000Z');
    expect(await scalar(`select count(*)::int from system_alerts where kind=$1 and resolved_at is null`, [`whatsapp_cloud_phone_stale:${LINE}`])).toBe(0);
  });

  it('runs from the existing health tick only when the line module is on', async () => {
    await observe('WORKING');
    await setAlerts([PEOPLE.manager]);
    await db.exec(`CREATE FUNCTION app_private.module_on(text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT $1='whatsapp_line' $$;`);
    try {
      await tick(ahead(60 * 24 * 11));
      expect(await phoneNotices()).toHaveLength(1);
    } finally {
      await db.exec('DROP FUNCTION app_private.module_on(text)');
    }
  });

  it('is service-role only and does not replace app_ops_tick', async () => {
    await expect(as(PEOPLE.owner, () => call('app_whatsapp_phone_reminder_sweep', new Date().toISOString()))).rejects.toThrow(/permission denied/);
    expect(readFileSync('supabase/migrations/20261112700200_whatsapp_phone_reminder.sql', 'utf8')).not.toMatch(/app_ops_tick/);
  });
});
