import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { WHATSAPP_LINE_ITEMS } from './whatsappBilling';
// @ts-expect-error A plain script helper, shared with no build.
import { bootAssistantDatabase, PEOPLE } from '../../scripts/lib/assistant-database.mjs';

let db: PGlite;
const q = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []) => (await db.query<T>(sql, args)).rows;
const scalar = async <T = unknown>(sql: string, args: unknown[] = []): Promise<T> => Object.values((await q<Record<string, T>>(sql, args))[0] ?? { v: null })[0] as T;
const json = (value: unknown) => value && typeof value === 'object' && !Array.isArray(value) ? JSON.stringify(value) : value;
const as = async <T>(user: string, run: () => Promise<T>): Promise<T> => {
  await db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user}',false);`);
  try { return await run(); } finally { await db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`); }
};
const service = async <T>(run: () => Promise<T>): Promise<T> => {
  await db.exec('SET ROLE service_role');
  try { return await run(); } finally { await db.exec('RESET ROLE'); }
};
const call = (name: string, ...args: unknown[]) => scalar(`select public.${name}(${args.map((_, index) => `$${index + 1}`).join(',')})`, args.map(json));

type Order = {
  id: string;
  kind: 'wassel' | 'official';
  state: string;
  phone_e164: string;
  attempts: number;
  wallet_subscription_ref: string | null;
};
type WalletCall = { action: string; item: string | null; amount: number | string | null; ref: string | null; meta: Record<string, unknown> | null };

const create = (phone = '+966551234567', kind: 'wassel' | 'official' = 'wassel', risk = true, user: string = PEOPLE.other) =>
  as(user, () => call('app_whatsapp_line_order_create', kind, phone, risk)) as Promise<Order>;
const advance = (order: Order | string, state: string, event: string, detail: Record<string, unknown> = {}) =>
  service(() => call('app_whatsapp_line_order_advance', typeof order === 'string' ? order : order.id, state, event, detail)) as Promise<Order>;
const cancel = (order: Order | string, user: string = PEOPLE.other) =>
  as(user, () => call('app_whatsapp_line_order_cancel', typeof order === 'string' ? order : order.id)) as Promise<Order>;
const list = (user: string = PEOPLE.other) => as(user, () => call('app_whatsapp_line_orders_list')) as Promise<{
  orders: Order[];
  settings: { ordering_enabled: boolean; new_contact_daily_cap: number; gentle_period_days: number; gentle_new_contact_daily_cap: number; included_proxy_gb: number; grace_days: number };
  prices: Record<string, number | null>;
}>;
const walletCalls = () => q<WalletCall>('select * from public.test_wallet_calls order by created_at, action');
const installWallet = (canSpend: 'allow' | 'insufficient' = 'allow') => db.exec(`
  CREATE TABLE public.test_wallet_calls(
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    action text NOT NULL,
    item text,
    amount numeric,
    ref text,
    meta jsonb,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE FUNCTION public.app_wallet_can_spend(p_item text, p_amount numeric) RETURNS jsonb
  LANGUAGE plpgsql AS $wallet$
  BEGIN
    INSERT INTO public.test_wallet_calls(action,item,amount) VALUES('can_spend',p_item,p_amount);
    RETURN '${canSpend === 'allow' ? '{"ok":true,"mode":"shadow","charged_sar":0}' : '{"ok":false,"reason":"insufficient_funds"}'}'::jsonb;
  END $wallet$;
  CREATE FUNCTION public.app_subscription_activate(p_item text, p_quantity integer, p_ref text, p_meta jsonb) RETURNS jsonb
  LANGUAGE plpgsql AS $wallet$
  BEGIN
    INSERT INTO public.test_wallet_calls(action,item,amount,ref,meta) VALUES('activate',p_item,p_quantity,p_ref,p_meta);
    RETURN '{"ok":true,"mode":"shadow","charged_sar":0}'::jsonb;
  END $wallet$;
  CREATE FUNCTION public.app_subscription_end(p_ref text, p_immediate boolean) RETURNS jsonb
  LANGUAGE plpgsql AS $wallet$
  BEGIN
    INSERT INTO public.test_wallet_calls(action,ref) VALUES('end',p_ref);
    RETURN '{"ok":true,"mode":"shadow","charged_sar":0}'::jsonb;
  END $wallet$;
`);

async function toCodeChecking(order: Order, suffix = ''): Promise<Order> {
  let current = await advance(order, 'phone_ready', `phone${suffix}`);
  current = await advance(current, 'number_sent', `number${suffix}`);
  current = await advance(current, 'waiting_for_code', `waiting${suffix}`);
  return advance(current, 'code_checking', `checking${suffix}`);
}

async function toLive(order: Order): Promise<Order> {
  let current = await toCodeChecking(order);
  for (const state of ['registered', 'linking', 'checking_number', 'live']) {
    current = await advance(current, state, `normal-${state}`);
  }
  return current;
}

beforeAll(async () => {
  db = await bootAssistantDatabase('./');
  await db.exec(readFileSync('supabase/migrations/20261112400000_whatsapp_line_orders.sql', 'utf8'));
  await db.exec(readFileSync('supabase/migrations/20261112400100_whatsapp_usage.sql', 'utf8'));
  const workspace = await scalar<string>(`select id from app_workspaces where kind='technical'`);
  const role = await scalar<string>(`select r.id from app_workspace_roles r where r.workspace_id=$1 and r.key='admin'`, [workspace]);
  await as(PEOPLE.owner, async () => {
    await scalar('select public.app_access_save($1,$2,$3)', [workspace, 'member_save', JSON.stringify({ user_id: PEOPLE.other, role_ids: [role] })]);
  });
}, 120_000);

afterAll(async () => { await db?.close(); });

beforeEach(async () => {
  await db.exec(`
    DROP FUNCTION IF EXISTS public.app_wallet_can_spend(text,numeric);
    DROP FUNCTION IF EXISTS public.app_subscription_activate(text,integer,text,jsonb);
    DROP FUNCTION IF EXISTS public.app_subscription_end(text,boolean);
    DROP FUNCTION IF EXISTS public.app_price_list();
    DROP TABLE IF EXISTS public.app_price_list;
    DROP FUNCTION IF EXISTS app_private.module_on(text);
    DROP TABLE IF EXISTS public.test_wallet_calls;
    DELETE FROM public.app_whatsapp_line_orders;
    DELETE FROM public.app_whatsapp_usage;
    UPDATE public.app_whatsapp_line_service_settings SET ordering_enabled=true, line_service_configured=false;
  `);
});

describe('WhatsApp line orders on the real migrations', () => {
  it('seeds the three permissions and keeps settings readable only through the RPC', async () => {
    const result = await list();
    expect(result.settings).toMatchObject({ ordering_enabled: true, new_contact_daily_cap: 20, gentle_period_days: 14, gentle_new_contact_daily_cap: 5, included_proxy_gb: 5, grace_days: 7 });
    expect(result.prices).toEqual({ [WHATSAPP_LINE_ITEMS.wassel]: null, [WHATSAPP_LINE_ITEMS.official]: null });
    await expect(as(PEOPLE.other, () => q('select * from app_whatsapp_line_service_settings'))).rejects.toThrow(/permission denied/);
    await expect(as(PEOPLE.other, () => q('update app_whatsapp_line_service_settings set ordering_enabled=false'))).rejects.toThrow(/permission denied/);
  });

  it('requires the risk notice for a Wassel line, not for an official line', async () => {
    await expect(create('+966551234567', 'wassel', false)).rejects.toThrow(/risk notice/);
    expect(await scalar<number>('select count(*)::int from app_whatsapp_line_orders')).toBe(0);
    const official = await create('+14155550123', 'official', false);
    expect(official).toMatchObject({ kind: 'official', state: 'ordered', phone_e164: '+14155550123' });
  });

  it('normalizes Saudi and international E.164 numbers and allows one open order per number', async () => {
    const first = await create('05 5123 4567');
    expect(first.phone_e164).toBe('+966551234567');
    await expect(create('+966 (55) 123-4567')).rejects.toThrow(/open order/);
    await cancel(first);
    const second = await create('+966551234567');
    expect(second.id).not.toBe(first.id);
    await expect(create('not-a-phone', 'official')).rejects.toThrow(/valid phone/);
  });

  it('treats an absent wallet as allowed and charges nothing', async () => {
    expect(await service(() => scalar('select app_private.wa_wallet_can_spend($1)', [WHATSAPP_LINE_ITEMS.wassel]))).toEqual({ ok: true, mode: 'absent', charged_sar: 0 });
    const order = await toLive(await create());
    expect(order).toMatchObject({ state: 'live', wallet_subscription_ref: `wa_line:${order.id}` });
    await expect(cancel(order)).resolves.toMatchObject({ state: 'cancelled' });
    await expect(q('select * from public.test_wallet_calls')).rejects.toThrow(/does not exist/);
  });

  it('refuses an insufficient-funds pre-flight without leaving an order or a partial call log', async () => {
    await installWallet('insufficient');
    await expect(create()).rejects.toThrow(/insufficient_funds/);
    expect(await scalar<number>('select count(*)::int from app_whatsapp_line_orders')).toBe(0);
    expect(await walletCalls()).toHaveLength(0);
  });

  it('accepts wallet shadow mode and takes the pre-flight amount and displayed prices from the price list', async () => {
    await q('create table public.app_price_list(item text primary key, monthly_sar numeric, active boolean default true)');
    await q('insert into public.app_price_list(item,monthly_sar) values($1,$2),($3,$4)', [WHATSAPP_LINE_ITEMS.wassel, 75, WHATSAPP_LINE_ITEMS.official, 140]);
    await installWallet();
    await expect(create()).resolves.toMatchObject({ state: 'ordered' });
    expect((await list()).prices).toEqual({ [WHATSAPP_LINE_ITEMS.wassel]: 75, [WHATSAPP_LINE_ITEMS.official]: 140 });
    const preflight = (await walletCalls()).find((row) => row.action === 'can_spend');
    expect(preflight).toMatchObject({ item: WHATSAPP_LINE_ITEMS.wassel });
    expect(Number(preflight?.amount)).toBe(75);
  });

  it('enforces the state order and the optional code-expired recovery', async () => {
    const order = await create();
    await expect(advance(order, 'live', 'too-soon')).rejects.toThrow(/Invalid WhatsApp line-order transition/);
    let current = await toCodeChecking(order);
    current = await advance(current, 'code_expired', 'expired');
    expect(current.state).toBe('code_expired');
    expect((await advance(current, 'waiting_for_code', 'new-code')).state).toBe('waiting_for_code');
  });

  it('allows only the service role to advance, even for a system owner', async () => {
    const order = await create();
    await expect(as(PEOPLE.other, () => call('app_whatsapp_line_order_advance', order.id, 'phone_ready', 'not-service', {}))).rejects.toThrow(/permission denied/);
    await expect(as(PEOPLE.owner, () => call('app_whatsapp_line_order_advance', order.id, 'phone_ready', 'owner-not-service', {}))).rejects.toThrow(/permission denied/);
    expect((await advance(order, 'phone_ready', 'service-event')).state).toBe('phone_ready');
  });

  it('ignores a replayed event id even when its payload changes', async () => {
    const order = await create();
    const ready = await advance(order, 'phone_ready', 'same-event');
    expect(await advance(order, 'number_sent', 'same-event')).toEqual(ready);
    expect(await scalar<number>('select count(*)::int from app_whatsapp_line_order_events where order_id=$1', [order.id])).toBe(1);
    expect(await advance(order, 'phone_ready', 'same-state-event')).toEqual(ready);
    expect(await advance(order, 'number_sent', 'same-state-event')).toEqual(ready);
    expect(await scalar<number>('select count(*)::int from app_whatsapp_line_order_events where order_id=$1', [order.id])).toBe(2);
    expect((await advance(order, 'number_sent', 'next-event')).state).toBe('number_sent');
  });

  it('moves three wrong codes to assisted setup and permits a person-assisted forward transition', async () => {
    let current = await toCodeChecking(await create());
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      current = await advance(current, 'wrong_code', `wrong-${attempt}`);
      expect(current.attempts).toBe(attempt);
      expect(current.state).toBe(attempt === 3 ? 'needs_help' : 'wrong_code');
      if (attempt < 3) {
        current = await advance(current, 'waiting_for_code', `waiting-again-${attempt}`);
        current = await advance(current, 'code_checking', `checking-again-${attempt}`);
      }
    }
    expect((await advance(current, 'registered', 'person-finished-registration')).state).toBe('registered');
  });

  it('activates a live subscription exactly once across replay and ends it once on cancellation', async () => {
    await installWallet();
    const order = await toLive(await create());
    expect(order.state).toBe('live');
    await advance(order, 'live', 'normal-live', { reason: 'a replay cannot alter the order' });
    await cancel(order);
    await cancel(order);
    const calls = await walletCalls();
    expect(calls.filter((row) => row.action === 'activate')).toHaveLength(1);
    expect(calls.filter((row) => row.action === 'end')).toHaveLength(1);
    const activation = calls.find((row) => row.action === 'activate');
    expect(activation).toMatchObject({ item: WHATSAPP_LINE_ITEMS.wassel, ref: `wa_line:${order.id}` });
    expect(Number(activation?.amount)).toBe(1);
    expect(calls.find((row) => row.action === 'activate')?.meta).toMatchObject({ order_id: order.id, kind: 'wassel' });
    expect(calls.find((row) => row.action === 'end')?.ref).toBe(`wa_line:${order.id}`);
  });

  it('does not activate a subscription when an order is cancelled before live', async () => {
    await installWallet();
    const order = await create();
    await cancel(order);
    expect((await walletCalls()).filter((row) => row.action !== 'can_spend')).toEqual([]);
  });

  it('honours the optional editions gate and treats its absence as on', async () => {
    await db.exec(`CREATE FUNCTION app_private.module_on(p_module text) RETURNS boolean LANGUAGE sql AS $$ SELECT p_module = 'whatsapp_official' $$`);
    await expect(create('+966551234567', 'wassel')).rejects.toThrow(/module is not enabled/);
    await expect(create('+14155550123', 'official')).resolves.toMatchObject({ state: 'ordered' });
    await db.exec('DROP FUNCTION app_private.module_on(text)');
    await expect(create('+966551234567', 'wassel')).resolves.toMatchObject({ state: 'ordered' });
  });

  it('gives a person without a key no orders, settings or direct table access', async () => {
    await create();
    await expect(list(PEOPLE.manager)).rejects.toThrow(/Permission required/);
    await expect(create('+14155550123', 'official', false, PEOPLE.manager)).rejects.toThrow(/Permission required/);
    await expect(as(PEOPLE.manager, () => q('select * from app_whatsapp_line_orders'))).rejects.toThrow(/permission denied/);
    await expect(as(PEOPLE.manager, () => call('app_whatsapp_usage_month', '2026-11-01'))).rejects.toThrow(/Permission required/);
  });

  it('records daily usage additively and aggregates only the requested month', async () => {
    await service(() => call('app_whatsapp_usage_record', 'app_sales', 'wassel', '2026-11-02', 0.5, 0, 0, 0, 0, 0, 2));
    await service(() => call('app_whatsapp_usage_record', 'app_sales', 'wassel', '2026-11-02', 0.25, 0, 0, 0, 0, 0, 3));
    await service(() => call('app_whatsapp_usage_record', 'cloud-line', 'official', '2026-11-03', 0, 2, 3, 4, 5, 14, 6.5));
    await service(() => call('app_whatsapp_usage_record', 'old-line', 'official', '2026-10-31', 9, 9, 9, 9, 9, 9, 9));
    const month = await as(PEOPLE.other, () => call('app_whatsapp_usage_month', '2026-11-20')) as {
      month: string;
      lines: { line: string; proxy_gb: number; billable_count: number; cost: number | null }[];
      totals: { proxy_gb: number; billable_count: number; cost: number };
    };
    expect(month.month).toBe('2026-11-01');
    expect(month.lines).toHaveLength(2);
    expect(month.lines.find((row) => row.line === 'app_sales')).toMatchObject({ proxy_gb: 0.75, billable_count: 0, cost: 5 });
    expect(month.lines.find((row) => row.line === 'cloud-line')).toMatchObject({ billable_count: 14, cost: 6.5 });
    expect(month.totals).toMatchObject({ proxy_gb: 0.75, billable_count: 14, cost: 11.5 });
    await expect(as(PEOPLE.other, () => call('app_whatsapp_usage_record', 'app_sales', 'wassel', '2026-11-03'))).rejects.toThrow(/permission denied/);
    await expect(as(PEOPLE.other, () => q('select * from app_whatsapp_usage'))).rejects.toThrow(/permission denied/);
  });
});
