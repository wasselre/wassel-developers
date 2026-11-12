import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
// @ts-expect-error A plain script helper, shared with no build.
import { bootAssistantDatabase, uuid } from '../../../scripts/lib/assistant-database.mjs';
import { prepareSignupDatabase } from './signupTestDatabase';

// Wallet RV-H3: a broadcast hold that closes before every message is priced must not break status updates.
let db: PGlite;
const q = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []) => (await db.query<T>(sql, args)).rows;
const scalar = async <T = unknown>(sql: string, args: unknown[] = []): Promise<T> => Object.values((await q<Record<string, T>>(sql, args))[0] ?? { v: null })[0] as T;
const service = async <T>(run: () => Promise<T>): Promise<T> => {
  await db.exec('SET ROLE service_role');
  try { return await run(); } finally { await db.exec('RESET ROLE'); }
};
const prepare = (message: string, status = 'delivered') => service(() => scalar<{ hold_ref: string | null; recorded: boolean }>(
  'select public.app_whatsapp_cloud_usage_prepare($1,$2,$3,$4,$5,$6,$7,$8)',
  [message, status, 'app_cloud_a', '2026-11-05T00:00:00Z', 'marketing', 'PMP', 'regular', true]));
const answer = (value: Record<string, unknown>) => q('update test_settle_answer set answer=$1', [JSON.stringify(value)]);

beforeAll(async () => {
  db = await bootAssistantDatabase('./');
  await prepareSignupDatabase(db);
  await db.exec(readFileSync('supabase/migrations/20261112701000_whatsapp_broadcast_settle_late.sql', 'utf8'));
  // The wallet's hold table (state only) and a settle whose answer each test chooses.
  await db.exec(`CREATE TABLE public.app_wallet_holds(ref text PRIMARY KEY, state text NOT NULL DEFAULT 'open');
    CREATE TABLE public.test_settle_answer(answer jsonb NOT NULL);
    INSERT INTO public.test_settle_answer VALUES ('{"ok":true,"mode":"shadow","settled_sar":0}');
    CREATE OR REPLACE FUNCTION public.app_wallet_hold_settle(p_ref text, p_settled_total_sar numeric, p_final boolean, p_meta jsonb) RETURNS jsonb
    LANGUAGE plpgsql AS $wallet$ BEGIN
      INSERT INTO public.test_wallet_calls(action,amount,ref,meta) VALUES('settle',p_settled_total_sar,p_ref,p_meta);
      RETURN (SELECT answer FROM public.test_settle_answer);
    END $wallet$;`);
}, 120_000);

afterAll(async () => { await db?.close(); });

async function broadcast(n: number, messages: string[]) {
  const id = uuid(n);
  const ref = `wa_bcast:${id}`;
  await q(`insert into app_whatsapp_broadcasts(id,name,session_name,template_name,template_language,status,wallet_hold_ref,wallet_hold_amount)
    values($1,'Late','app_cloud_a','launch','ar','sending',$2,1)`, [id, ref]);
  await q('insert into app_wallet_holds(ref) values($1)', [ref]);
  for (const [index, message] of messages.entries()) {
    await q(`insert into app_whatsapp_broadcast_recipients(broadcast_id,chat_wid,status,message_id) values($1,$2,'sent',$3)`,
      [id, `96651111${String(1000 + n * 10 + index).padStart(4, '0')}@c.us`, message]);
  }
  return { id, ref };
}
const settledAt = (id: string) => scalar<boolean>('select wallet_settled_at is not null from app_whatsapp_broadcasts where id=$1', [id]);
const ack = (message: string, status = 'delivered') => service(() => scalar('select public.app_whatsapp_broadcast_ack($1,$2)', [message, status]));

describe('broadcast settlement after the hold closed', () => {
  it('counts hold_closed as settled and keeps the status update', async () => {
    const { id } = await broadcast(701, ['wamid.LATE-CLOSED']);
    await prepare('wamid.LATE-CLOSED');
    await service(() => scalar('select public.app_whatsapp_cloud_usage_wallet_done($1,$2,$3)', ['wamid.LATE-CLOSED', 'delivered', 0.4]));
    await answer({ ok: false, mode: 'wallet', reason: 'hold_closed', settled_sar: 0 });
    await ack('wamid.LATE-CLOSED');
    expect(await scalar('select status from app_whatsapp_broadcast_recipients where message_id=$1', ['wamid.LATE-CLOSED'])).toBe('delivered');
    expect(await settledAt(id)).toBe(true);
    expect(Number(await scalar('select wallet_charge_total from app_whatsapp_broadcasts where id=$1', [id]))).toBe(0.4);
    // A later read receipt is a no-op, not an error.
    await ack('wamid.LATE-CLOSED', 'read');
    expect(await scalar('select status from app_whatsapp_broadcast_recipients where message_id=$1', ['wamid.LATE-CLOSED'])).toBe('read');
  });

  it('counts already and below_previous_sar answers as settled', async () => {
    for (const [n, reply] of [[702, { ok: true, mode: 'wallet', already: true, closed_state: 'settled' }], [703, { ok: true, mode: 'wallet', below_previous_sar: 0.1 }]] as const) {
      const message = `wamid.LATE-${n}`;
      const { id } = await broadcast(n, [message]);
      await answer(reply);
      await prepare(message);
      await service(() => scalar('select public.app_whatsapp_cloud_usage_wallet_done($1,$2,$3)', [message, 'delivered', 0.3]));
      await ack(message);
      expect(await settledAt(id)).toBe(true);
      expect((await service(() => scalar<{ wallet_reason: string }>('select public.app_whatsapp_cloud_settle_broadcast($1)', [id]))).settled).toBe(true);
    }
  });

  it('never raises from the trigger on any other refusal, and settles once the wallet accepts', async () => {
    const { id } = await broadcast(704, ['wamid.LATE-REFUSED']);
    await prepare('wamid.LATE-REFUSED');
    await answer({ ok: false, mode: 'wallet', reason: 'invalid_amount' });
    await service(() => scalar('select public.app_whatsapp_cloud_usage_wallet_done($1,$2,$3)', ['wamid.LATE-REFUSED', 'delivered', 0.2]));
    await ack('wamid.LATE-REFUSED');
    expect(await scalar('select status from app_whatsapp_broadcast_recipients where message_id=$1', ['wamid.LATE-REFUSED'])).toBe('delivered');
    expect(await settledAt(id)).toBe(false);
    expect(await service(() => scalar('select public.app_whatsapp_cloud_settle_broadcast($1)', [id]))).toMatchObject({ settled: false, reason: 'invalid_amount' });
    // The deferral is visible on the broadcast, and the retry settles it with no further status update.
    expect(await q('select wallet_settle_error, wallet_settle_attempted_at is not null as tried from app_whatsapp_broadcasts where id=$1', [id]))
      .toEqual([{ wallet_settle_error: 'invalid_amount', tried: true }]);
    await answer({ ok: true, mode: 'wallet', settled_sar: 0.2 });
    await q("update app_whatsapp_broadcasts set wallet_settle_attempted_at = now() - interval '2 minutes' where id=$1", [id]);
    expect(await service(() => scalar<number>('select public.app_whatsapp_cloud_settle_deferred(20)'))).toBeGreaterThanOrEqual(1);
    expect(await settledAt(id)).toBe(true);
    expect(await scalar('select wallet_settle_error from app_whatsapp_broadcasts where id=$1', [id])).toBeNull();
  });

  it('records a raised settlement error from the trigger instead of failing the status update', async () => {
    const { id } = await broadcast(707, ['wamid.LATE-RAISE']);
    await prepare('wamid.LATE-RAISE');
    await db.exec(`CREATE OR REPLACE FUNCTION public.app_wallet_hold_settle(p_ref text, p_settled_total_sar numeric, p_final boolean, p_meta jsonb) RETURNS jsonb
      LANGUAGE plpgsql AS $wallet$ BEGIN RAISE EXCEPTION 'canceling statement due to lock timeout'; END $wallet$;`);
    try {
      await service(() => scalar('select public.app_whatsapp_cloud_usage_wallet_done($1,$2,$3)', ['wamid.LATE-RAISE', 'delivered', 0.2]));
      await ack('wamid.LATE-RAISE');
      expect(await scalar('select status from app_whatsapp_broadcast_recipients where message_id=$1', ['wamid.LATE-RAISE'])).toBe('delivered');
      expect(await scalar('select wallet_settle_error from app_whatsapp_broadcasts where id=$1', [id])).toMatch(/lock timeout/);
      expect(await settledAt(id)).toBe(false);
    } finally {
      await db.exec(`CREATE OR REPLACE FUNCTION public.app_wallet_hold_settle(p_ref text, p_settled_total_sar numeric, p_final boolean, p_meta jsonb) RETURNS jsonb
        LANGUAGE plpgsql AS $wallet$ BEGIN
          INSERT INTO public.test_wallet_calls(action,amount,ref,meta) VALUES('settle',p_settled_total_sar,p_ref,p_meta);
          RETURN (SELECT answer FROM public.test_settle_answer);
        END $wallet$;`);
    }
  });

  it('settles each message once when Meta prices several of its statuses', async () => {
    const { id, ref } = await broadcast(708, ['wamid.LATE-TWICE']);
    await answer({ ok: true, mode: 'wallet', settled_sar: 0.3 });
    for (const status of ['sent', 'delivered']) {
      await prepare('wamid.LATE-TWICE', status);
      // The wallet answers the repeated message id with the same charge.
      await service(() => scalar('select public.app_whatsapp_cloud_usage_wallet_done($1,$2,$3)', ['wamid.LATE-TWICE', status, 0.3]));
    }
    await ack('wamid.LATE-TWICE');
    expect(await settledAt(id)).toBe(true);
    expect(Number(await scalar('select wallet_charge_total from app_whatsapp_broadcasts where id=$1', [id]))).toBe(0.3);
    expect(Number(await scalar("select amount from test_wallet_calls where action='settle' and ref=$1 order by id desc limit 1", [ref]))).toBe(0.3);
  });

  it('records a message priced after its hold expired as plain usage and does not wait for it', async () => {
    const { id, ref } = await broadcast(705, ['wamid.LATE-ON-TIME', 'wamid.LATE-AFTER']);
    await answer({ ok: true, mode: 'wallet', settled_sar: 0.25 });
    expect((await prepare('wamid.LATE-ON-TIME')).hold_ref).toBe(ref);
    await service(() => scalar('select public.app_whatsapp_cloud_usage_wallet_done($1,$2,$3)', ['wamid.LATE-ON-TIME', 'delivered', 0.25]));
    await ack('wamid.LATE-ON-TIME');
    // The second message was prepared while the hold was open, then the hold expired before metering.
    expect((await prepare('wamid.LATE-AFTER')).hold_ref).toBe(ref);
    await q("update app_wallet_holds set state='expired' where ref=$1", [ref]);
    // A retry keeps the hold; the wallet's hold_closed answer makes the server detach it (usage.ts).
    expect(await prepare('wamid.LATE-AFTER')).toMatchObject({ recorded: false, hold_ref: ref });
    await ack('wamid.LATE-AFTER');
    expect(await settledAt(id)).toBe(false);
    await service(() => scalar('select public.app_whatsapp_cloud_usage_unhold($1,$2)', ['wamid.LATE-AFTER', 'delivered']));
    await service(() => scalar('select public.app_whatsapp_cloud_settle_deferred(20)'));
    expect(await settledAt(id)).toBe(true);
    expect(Number(await scalar('select wallet_charge_total from app_whatsapp_broadcasts where id=$1', [id]))).toBe(0.25);
    // A status first priced after the hold closed never joins it.
    expect((await prepare('wamid.LATE-AFTER', 'read')).hold_ref).toBeNull();
  });

  it('detaches an event from its hold only through the service role, and never a completed one', async () => {
    const { ref } = await broadcast(706, ['wamid.LATE-UNHOLD', 'wamid.LATE-DONE']);
    await prepare('wamid.LATE-UNHOLD');
    await prepare('wamid.LATE-DONE');
    await service(() => scalar('select public.app_whatsapp_cloud_usage_wallet_done($1,$2,$3)', ['wamid.LATE-DONE', 'delivered', 0.1]));
    await db.exec('SET ROLE authenticated');
    try {
      await expect(q("select public.app_whatsapp_cloud_usage_unhold('wamid.LATE-UNHOLD','delivered')")).rejects.toThrow(/permission denied/);
    } finally { await db.exec('RESET ROLE'); }
    expect(await service(() => scalar('select public.app_whatsapp_cloud_usage_unhold($1,$2)', ['wamid.LATE-UNHOLD', 'delivered']))).toBe(true);
    expect(await service(() => scalar('select public.app_whatsapp_cloud_usage_unhold($1,$2)', ['wamid.LATE-DONE', 'delivered']))).toBe(false);
    expect(await q('select message_id, hold_ref from app_whatsapp_usage_events where message_id like $1 order by message_id', ['wamid.LATE-%'])).toEqual(
      expect.arrayContaining([{ message_id: 'wamid.LATE-DONE', hold_ref: ref }, { message_id: 'wamid.LATE-UNHOLD', hold_ref: null }]));
  });

  it('replays without changing settled broadcasts', async () => {
    const before = await scalar<number>('select count(*)::int from app_whatsapp_broadcasts where wallet_settled_at is not null');
    await db.exec(readFileSync('supabase/migrations/20261112701000_whatsapp_broadcast_settle_late.sql', 'utf8'));
    expect(await scalar<number>('select count(*)::int from app_whatsapp_broadcasts where wallet_settled_at is not null')).toBe(before);
  });
});
