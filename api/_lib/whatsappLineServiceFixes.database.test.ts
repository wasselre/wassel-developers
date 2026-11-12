import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
// @ts-expect-error A plain script helper, shared with no build.
import { bootAssistantDatabase, PEOPLE } from '../../scripts/lib/assistant-database.mjs';

// 20261112701100: a cancel never leaves before its create, and probe replays are recognised in the database.
let db: PGlite;
const q = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []) => (await db.query<T>(sql, args)).rows;
const scalar = async <T = unknown>(sql: string, args: unknown[] = []): Promise<T> => Object.values((await q<Record<string, T>>(sql, args))[0] ?? { v: null })[0] as T;
const as = async <T>(user: string, run: () => Promise<T>): Promise<T> => {
  await db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user}',false);`);
  try { return await run(); } finally { await db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`); }
};
const service = async <T>(run: () => Promise<T>): Promise<T> => {
  await db.exec('SET ROLE service_role');
  try { return await run(); } finally { await db.exec('RESET ROLE'); }
};
type Row = { id: string; action: 'create' | 'cancel' };
const pending = (order: string) => service(() => q<Row>('select id, action from public.app_whatsapp_line_order_outbox_pending($1)', [order]));
const attempt = (id: string, delivered: boolean) => service(() => scalar('select public.app_whatsapp_line_order_outbox_attempt($1,$2,$3)', [id, delivered, delivered ? null : 'offline']));
const probe = (event: string, status: string, session = 'app_probe_line', at = '2026-11-12T00:00:00Z') => service(() => scalar<{ replayed: boolean; recorded: boolean; applied: boolean }>(
  'select public.app_whatsapp_line_probe_observe($1,$2,$3,$4,$5)', [event, session, status, at, null]));

beforeAll(async () => {
  db = await bootAssistantDatabase('./');
  await db.exec(`
    ALTER TABLE public.app_whatsapp_connections ADD COLUMN IF NOT EXISTS provider text NOT NULL DEFAULT 'waha';
    CREATE TABLE IF NOT EXISTS public.whatsapp_numbers(device_id text PRIMARY KEY, is_active boolean NOT NULL DEFAULT true, updated_at timestamptz NOT NULL DEFAULT now());
  `);
  for (const file of ['20261112700000_whatsapp_line_orders.sql', '20261112700100_whatsapp_usage.sql',
    '20261112700300_whatsapp_line_failure_kind.sql', '20261112701100_whatsapp_line_service_fixes.sql']) {
    await db.exec(readFileSync(`supabase/migrations/${file}`, 'utf8'));
  }
  const workspace = await scalar<string>(`select id from app_workspaces where kind='technical'`);
  const role = await scalar<string>(`select r.id from app_workspace_roles r where r.workspace_id=$1 and r.key='admin'`, [workspace]);
  await as(PEOPLE.owner, () => scalar('select public.app_access_save($1,$2,$3)', [workspace, 'member_save', JSON.stringify({ user_id: PEOPLE.other, role_ids: [role] })]));
  await db.exec('UPDATE public.app_whatsapp_line_service_settings SET ordering_enabled=true');
  await q(`insert into public.app_whatsapp_connections(session_name,expected_phone,purpose,label_ar,label_en,pairing_enabled,inbound_enabled,provider)
    values('app_probe_line','+966551110000','sales','','',true,false,'waha')`);
}, 120_000);

afterAll(async () => { await db?.close(); });

describe('line-order outbox order', () => {
  it('holds a cancel while its create is backing off, then releases it after the create is delivered', async () => {
    const order = await as(PEOPLE.other, () => scalar<{ id: string }>("select public.app_whatsapp_line_order_create('wassel','+966551230001',true)"));
    const [created] = await pending(order.id);
    expect(created?.action).toBe('create');
    await attempt(created!.id, false);
    await as(PEOPLE.other, () => scalar('select public.app_whatsapp_line_order_cancel($1)', [order.id]));
    // The create is backing off; the cancel must not go first.
    expect(await pending(order.id)).toEqual([]);
    await q("update public.app_whatsapp_line_order_outbox set attempted_at = now() - interval '2 hours' where id=$1", [created!.id]);
    expect((await pending(order.id)).map((row) => row.action)).toEqual(['create']);
    await attempt(created!.id, true);
    expect((await pending(order.id)).map((row) => row.action)).toEqual(['cancel']);
  });

  it('never returns a cancel alongside an undelivered create in one batch', async () => {
    const order = await as(PEOPLE.other, () => scalar<{ id: string }>("select public.app_whatsapp_line_order_create('wassel','+966551230002',true)"));
    await as(PEOPLE.other, () => scalar('select public.app_whatsapp_line_order_cancel($1)', [order.id]));
    expect((await pending(order.id)).map((row) => row.action)).toEqual(['create']);
    expect(await service(() => scalar('select public.app_whatsapp_line_order_outbox_waiting($1)', [order.id]))).toBe(true);
  });

  it('releases the cancel of a create the line service rejected outright', async () => {
    const order = await as(PEOPLE.other, () => scalar<{ id: string }>("select public.app_whatsapp_line_order_create('wassel','+966551230003',true)"));
    const [created] = await pending(order.id);
    await as(PEOPLE.other, () => scalar('select public.app_whatsapp_line_order_cancel($1)', [order.id]));
    await service(() => scalar('select public.app_whatsapp_line_order_outbox_attempt($1,false,$2)', [created!.id, 'line_service_rejected']));
    await q("update public.app_whatsapp_line_order_outbox set attempted_at = now() - interval '2 hours' where id=$1", [created!.id]);
    // The cancel goes out alone; the rejected create is never sent after it, now or on a later pass.
    expect((await pending(order.id)).map((row) => row.action)).toEqual(['cancel']);
    const [cancelRow] = await pending(order.id);
    await attempt(cancelRow!.id, true);
    await q("update public.app_whatsapp_line_order_outbox set attempted_at = now() - interval '2 hours' where id=$1", [created!.id]);
    expect(await pending(order.id)).toEqual([]);
  });

  it('keeps retrying a rejected create while the order is not cancelled', async () => {
    const order = await as(PEOPLE.other, () => scalar<{ id: string }>("select public.app_whatsapp_line_order_create('wassel','+966551230004',true)"));
    const [created] = await pending(order.id);
    await service(() => scalar('select public.app_whatsapp_line_order_outbox_attempt($1,false,$2)', [created!.id, 'line_service_rejected']));
    await q("update public.app_whatsapp_line_order_outbox set attempted_at = now() - interval '2 hours' where id=$1", [created!.id]);
    expect((await pending(order.id)).map((row) => row.action)).toEqual(['create']);
  });
});

describe('line-probe replay in the database', () => {
  it('observes an event once, across callers, and acknowledges the replay', async () => {
    expect(await probe('probe-db-1', 'WORKING')).toEqual({ recorded: true, replayed: false, applied: true });
    expect(await probe('probe-db-1', 'FAILED')).toEqual({ recorded: true, replayed: true, applied: false });
    expect(await scalar('select status from public.app_whatsapp_line_state where session_name=$1', ['app_probe_line'])).toBe('WORKING');
  });

  it('acknowledges a stale probe instead of failing it forever', async () => {
    expect(await probe('probe-db-stale', 'FAILED', 'app_probe_line', '2026-11-11T00:00:00Z')).toEqual({ recorded: true, replayed: false, applied: false });
    expect(await scalar('select status from public.app_whatsapp_line_state where session_name=$1', ['app_probe_line'])).toBe('WORKING');
    expect(await probe('probe-db-stale', 'FAILED', 'app_probe_line', '2026-11-11T00:00:00Z')).toMatchObject({ replayed: true });
  });

  it('leaves the id free when the line is unknown, and keeps one bounded row per line', async () => {
    await expect(probe('probe-db-unknown', 'WORKING', 'app_not_a_line')).rejects.toThrow(/not recorded/);
    expect(await scalar<number>("select count(*)::int from public.app_whatsapp_line_probe_seen where session_name='app_not_a_line'")).toBe(0);
    await q(`insert into public.app_whatsapp_connections(session_name,expected_phone,purpose,label_ar,label_en,pairing_enabled,inbound_enabled,provider)
      values('app_not_a_line','+966551110001','sales','','',true,false,'waha')`);
    expect(await probe('probe-db-unknown', 'WORKING', 'app_not_a_line')).toEqual({ recorded: true, replayed: false, applied: true });
    // Ids older than ten minutes are trimmed on the next write; the row count stays one per line.
    await q(`update public.app_whatsapp_line_probe_seen set recent = recent || jsonb_build_object('probe-db-old', now() - interval '11 minutes') where session_name='app_probe_line'`);
    await probe('probe-db-2', 'WORKING', 'app_probe_line', new Date().toISOString());
    const recent = await scalar<Record<string, string>>("select recent from public.app_whatsapp_line_probe_seen where session_name='app_probe_line'");
    expect(Object.keys(recent)).not.toContain('probe-db-old');
    expect(Object.keys(recent)).toContain('probe-db-2');
    expect(await scalar<number>('select count(*)::int from public.app_whatsapp_line_probe_seen')).toBe(2);
  });

  it('is service-only', async () => {
    await expect(as(PEOPLE.owner, () => scalar("select public.app_whatsapp_line_probe_observe('x','app_probe_line','WORKING',null,null)"))).rejects.toThrow(/permission denied/);
    await expect(as(PEOPLE.owner, () => q('select * from public.app_whatsapp_line_probe_seen'))).rejects.toThrow(/permission denied/);
    await expect(as(PEOPLE.owner, () => scalar("select public.app_whatsapp_line_order_outbox_waiting('00000000-0000-4000-8000-000000000001')"))).rejects.toThrow(/permission denied/);
  });

  it('replays without losing recorded ids', async () => {
    await db.exec(readFileSync('supabase/migrations/20261112701100_whatsapp_line_service_fixes.sql', 'utf8'));
    expect(await probe('probe-db-1', 'WORKING')).toMatchObject({ replayed: true });
  });
});
