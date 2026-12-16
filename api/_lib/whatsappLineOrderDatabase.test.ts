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
  kind: 'wassel';
  state: string;
  phone_e164: string;
  connection_session: string | null;
  attempts: number;
  wallet_subscription_ref: string | null;
};
type WalletCall = { action: string; item: string | null; amount: number | string | null; ref: string | null; meta: Record<string, unknown> | null };
type Outbox = { id: string; order_id: string; action: 'create' | 'cancel'; payload: Record<string, unknown>; attempts: number; last_error: string | null; delivered_at: string | null };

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
  wassel_module_on: boolean;
}>;
const outbox = (order?: Order) => q<Outbox>(`select * from public.app_whatsapp_line_order_outbox ${order ? 'where order_id=$1' : ''} order by created_at,action`, order ? [order.id] : []);
const observeWorking = (order: Order) => service(() => call('app_whatsapp_line_observe', order.connection_session, 'WORKING', 'probe', null, null));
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

async function toLiveChecklist(order: Order): Promise<Order> {
  let current = await toCodeChecking(order);
  for (const state of ['registered', 'linking', 'checking_number', 'live']) {
    current = await advance(current, state, `normal-${state}`);
  }
  return current;
}

beforeAll(async () => {
  db = await bootAssistantDatabase('./');
  await db.exec(`
    ALTER TABLE public.app_whatsapp_connections ADD COLUMN IF NOT EXISTS provider text NOT NULL DEFAULT 'waha';
    CREATE TABLE IF NOT EXISTS public.whatsapp_numbers(
      device_id text PRIMARY KEY,
      is_active boolean NOT NULL DEFAULT true,
      updated_at timestamptz NOT NULL DEFAULT now()
    );
  `);
  await db.exec(readFileSync('supabase/migrations/20261112700000_whatsapp_line_orders.sql', 'utf8'));
  await db.exec(readFileSync('supabase/migrations/20261112700100_whatsapp_usage.sql', 'utf8'));
  await db.exec(readFileSync('supabase/migrations/20261112700300_whatsapp_line_failure_kind.sql', 'utf8'));
  await db.exec(readFileSync('supabase/migrations/20261208600000_whatsapp_line_order_live_success.sql', 'utf8'));
  await db.exec(readFileSync('supabase/migrations/20261228800000_whatsapp_line_live_inbound.sql', 'utf8'));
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
    DROP FUNCTION IF EXISTS app_private.price_for(text,date);
    DROP FUNCTION IF EXISTS app_private.module_on(text);
    DROP TABLE IF EXISTS public.test_wallet_calls;
    DELETE FROM public.app_whatsapp_line_orders;
    DELETE FROM public.app_whatsapp_connections WHERE session_name LIKE 'app\\_line\\_%' OR session_name LIKE 'app\\_mine\\_line\\_%' OR session_name='app_busy';
    DELETE FROM public.app_whatsapp_usage;
    DELETE FROM public.notifications WHERE kind='whatsapp_line_order';
    UPDATE public.app_whatsapp_line_service_settings SET ordering_enabled=true;
  `);
});

describe('WhatsApp line orders on the real migrations', () => {
  it('seeds the three permissions and keeps settings readable only through the RPC', async () => {
    const result = await list();
    expect(result.settings).toMatchObject({ ordering_enabled: true, new_contact_daily_cap: 20, gentle_period_days: 14, gentle_new_contact_daily_cap: 5, included_proxy_gb: 5, grace_days: 7 });
    expect(result.settings).not.toHaveProperty('line_service_configured');
    expect(result.wassel_module_on).toBe(true);
    expect(result.prices).toEqual({ [WHATSAPP_LINE_ITEMS.wassel]: null, [WHATSAPP_LINE_ITEMS.official]: null });
    await expect(as(PEOPLE.other, () => q('select * from app_whatsapp_line_service_settings'))).rejects.toThrow(/permission denied/);
    await expect(as(PEOPLE.other, () => q('update app_whatsapp_line_service_settings set ordering_enabled=false'))).rejects.toThrow(/permission denied/);
  });

  it('requires the risk notice and refuses official orders on this WAHA-only path', async () => {
    await expect(create('+966551234567', 'wassel', false)).rejects.toThrow(/risk_notice_required/);
    await expect(create('+14155550123', 'official', false)).rejects.toThrow(/invalid_kind/);
    expect(await scalar<number>('select count(*)::int from app_whatsapp_line_orders')).toBe(0);
  });

  it('normalizes Saudi and international E.164 numbers and allows one open order per number', async () => {
    const first = await create('05 5123 4567');
    expect(first.phone_e164).toBe('+966551234567');
    await expect(create('+966 (55) 123-4567')).rejects.toThrow(/duplicate_open_order/);
    await cancel(first);
    const second = await create('+966551234567');
    expect(second.id).not.toBe(first.id);
    await expect(create('not-a-phone')).rejects.toThrow(/invalid_phone/);
  });

  it('queues create and cancel with requester details in the same transactions', async () => {
    const order = await create();
    expect(await outbox(order)).toHaveLength(1);
    expect((await outbox(order))[0]).toMatchObject({ action: 'create', attempts: 0, delivered_at: null });
    expect((await outbox(order))[0].payload).toMatchObject({
      order_id: order.id, kind: 'wassel', phone_e164: order.phone_e164,
      item: WHATSAPP_LINE_ITEMS.wassel, requester_display_name: expect.any(String),
    });
    await cancel(order);
    expect((await outbox(order)).map(row => row.action).sort()).toEqual(['cancel', 'create']);
  });

  it('lets only the service role read and mark outbox deliveries', async () => {
    const order = await create();
    const row = (await outbox(order))[0];
    await expect(as(PEOPLE.owner, () => call('app_whatsapp_line_order_outbox_pending', null))).rejects.toThrow(/permission denied/);
    expect(await service(() => q('select * from public.app_whatsapp_line_order_outbox_pending($1)', [order.id]))).toHaveLength(1);
    await expect(as(PEOPLE.owner, () => call('app_whatsapp_line_order_outbox_attempt', row.id, false, 'offline'))).rejects.toThrow(/permission denied/);
    expect(await service(() => call('app_whatsapp_line_order_outbox_attempt', row.id, false, 'offline'))).toBe(true);
    expect((await outbox(order))[0]).toMatchObject({ attempts: 1, last_error: 'offline', delivered_at: null });
    expect(await service(() => call('app_whatsapp_line_order_outbox_attempt', row.id, true, null))).toBe(true);
    expect((await outbox(order))[0]).toMatchObject({ attempts: 2, last_error: null, delivered_at: expect.any(Date) });
    expect(await service(() => call('app_whatsapp_line_order_outbox_attempt', row.id, true, null))).toBe(false);
  });

  it('refuses a number that already has an open connection', async () => {
    await q(`insert into public.app_whatsapp_connections(session_name,expected_phone,purpose,label_ar,label_en,pairing_enabled,inbound_enabled,provider)
      values('app_busy','+966551234567','sales','','',true,false,'waha')`);
    await expect(create()).rejects.toThrow(/duplicate_open_order/);
  });

  it('creates a tenant-prefixed WAHA draft only after registration', async () => {
    let order = await toCodeChecking(await create());
    expect(order.connection_session).toBeNull();
    order = await advance(order, 'registered', 'registered', { session_prefix: 'app_mine_' });
    expect(order.connection_session).toMatch(/^app_mine_line_[a-f0-9]{12}$/);
    expect(await q('select expected_phone,pairing_enabled,inbound_enabled,provider from app_whatsapp_connections where session_name=$1', [order.connection_session]))
      .toEqual([{ expected_phone: order.phone_e164, pairing_enabled: true, inbound_enabled: false, provider: 'waha' }]);
    order = await advance(order, 'linking', 'linking');
    expect(order.connection_session).toMatch(/^app_mine_line_/);
    expect(await scalar<number>('select count(*)::int from app_whatsapp_connections where session_name=$1', [order.connection_session])).toBe(1);
  });

  it('treats an absent wallet as allowed and activates only after WORKING health', async () => {
    expect(await service(() => scalar('select app_private.wa_wallet_can_spend($1)', [WHATSAPP_LINE_ITEMS.wassel]))).toEqual({ ok: true, mode: 'absent', charged_sar: 0 });
    let order = await toLiveChecklist(await create());
    expect(order.wallet_subscription_ref).toBeNull();
    expect(await observeWorking(order)).toBe(true);
    order = (await list()).orders.find(row => row.id === order.id)!;
    expect(order).toMatchObject({ state: 'live', wallet_subscription_ref: `wa_line:${order.id}` });
    await expect(cancel(order)).resolves.toMatchObject({ state: 'cancelled' });
    await expect(q('select * from public.test_wallet_calls')).rejects.toThrow(/does not exist/);
  });

  it('keeps health recording successful when subscription activation is deferred', async () => {
    await installWallet();
    await db.exec(`CREATE OR REPLACE FUNCTION public.app_subscription_activate(p_item text, p_quantity integer, p_ref text, p_meta jsonb) RETURNS jsonb
      LANGUAGE sql AS $$ SELECT '{"ok":false,"reason":"insufficient_funds"}'::jsonb $$`);
    const order = await toLiveChecklist(await create());
    expect(await observeWorking(order)).toBe(true);
    expect((await list()).orders[0]).toMatchObject({ state: 'live', wallet_subscription_ref: null });
    expect(await scalar('select status from app_whatsapp_line_state where session_name=$1', [order.connection_session])).toBe('WORKING');
  });

  it('refuses an insufficient-funds pre-flight without leaving an order or a partial call log', async () => {
    await installWallet('insufficient');
    await expect(create()).rejects.toThrow(/wallet_refused: insufficient_funds/);
    expect(await scalar<number>('select count(*)::int from app_whatsapp_line_orders')).toBe(0);
    expect(await walletCalls()).toHaveLength(0);
  });

  it('accepts wallet shadow mode and takes the pre-flight amount and displayed prices from price_for', async () => {
    await db.exec(`CREATE FUNCTION app_private.price_for(p_service text, p_at date DEFAULT CURRENT_DATE)
      RETURNS numeric LANGUAGE sql STABLE AS $$
        SELECT CASE p_service
          WHEN 'whatsapp_line_unofficial' THEN 75
          WHEN 'whatsapp_line_official' THEN 140
        END
      $$`);
    await installWallet();
    await expect(create()).resolves.toMatchObject({ state: 'ordered' });
    expect((await list()).prices).toEqual({ [WHATSAPP_LINE_ITEMS.wassel]: 75, [WHATSAPP_LINE_ITEMS.official]: 140 });
    const preflight = (await walletCalls()).find(row => row.action === 'can_spend');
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

  it('answers a late registered, linking or checking_number on a live order with the live order (7 Dec 2026)', async () => {
    let current = await toCodeChecking(await create());
    current = await advance(current, 'registered', 'late-registered');
    current = await advance(current, 'linking', 'late-linking');
    current = await advance(current, 'checking_number', 'late-checking');
    current = await advance(current, 'live', 'gateway-working');
    for (const state of ['checking_number', 'linking', 'registered']) {
      const answer = await advance(current, state, `robot-${state}`);
      expect(answer.state).toBe('live');
    }
    const events = await q<{ event_id: string; state: string }>('select event_id, state from app_whatsapp_line_order_events where order_id=$1 and event_id like $2 order by event_id', [current.id, 'robot-%']);
    expect(events.map((row) => row.state)).toEqual(['live', 'live', 'live']);
    // Earlier states are still refused on a live order.
    await expect(advance(current, 'waiting_for_code', 'too-late')).rejects.toThrow(/Invalid WhatsApp line-order transition/);
  });

  it('asks the client again when WhatsApp wants a second code after the first one', async () => {
    const current = await toCodeChecking(await create());
    const again = await advance(current, 'waiting_for_code', 'second-code', { reason: 'second_code' });
    expect(again.state).toBe('waiting_for_code');
    expect(again.attempts).toBe(0);
    expect((await advance(again, 'code_checking', 'second-code-typed')).state).toBe('code_checking');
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

  it('does not charge at checklist live, charges once on WORKING, and ends once on cancellation', async () => {
    await installWallet();
    let order = await toLiveChecklist(await create());
    expect((await walletCalls()).filter(row => row.action === 'activate')).toHaveLength(0);
    await observeWorking(order);
    await observeWorking(order);
    order = (await list()).orders[0];
    await cancel(order);
    await cancel(order);
    const calls = await walletCalls();
    expect(calls.filter(row => row.action === 'activate')).toHaveLength(1);
    expect(calls.filter(row => row.action === 'end')).toHaveLength(1);
    const activation = calls.find(row => row.action === 'activate');
    expect(activation).toMatchObject({ item: WHATSAPP_LINE_ITEMS.wassel, ref: `wa_line:${order.id}` });
    expect(Number(activation?.amount)).toBe(1);
    expect(activation?.meta).toMatchObject({ order_id: order.id, kind: 'wassel', connection_session: order.connection_session });
    expect(calls.find(row => row.action === 'end')?.ref).toBe(`wa_line:${order.id}`);
    expect((await outbox(order)).map(row => row.action).sort()).toEqual(['cancel', 'create']);
  });

  it('does not activate a subscription when an order is cancelled before live', async () => {
    await installWallet();
    const order = await create();
    await cancel(order);
    expect((await walletCalls()).filter(row => row.action !== 'can_spend')).toEqual([]);
  });

  it('keeps the order, its phone and its fee when a live line is only paused in Settings, and resumes it on reopen', async () => {
    await installWallet();
    const order = await toLiveChecklist(await create());
    await observeWorking(order);
    await q('update app_whatsapp_connections set pairing_enabled=false,inbound_enabled=false where session_name=$1', [order.connection_session]);
    expect((await list()).orders[0].state).toBe('live');
    expect((await walletCalls()).filter(row => row.action === 'end')).toHaveLength(0);
    expect((await outbox(order)).map(row => row.action)).toEqual(['create']);
    await q('update app_whatsapp_connections set pairing_enabled=true where session_name=$1', [order.connection_session]);
    expect((await list()).orders[0].state).toBe('live');
  });

  describe('a stopped line ordered again takes incoming messages once live (16 Dec 2026)', () => {
    const connection = (session: string | null) => q<{ pairing_enabled: boolean; inbound_enabled: boolean; paired_phone: string | null }>(
      'select pairing_enabled,inbound_enabled,paired_phone from app_whatsapp_connections where session_name=$1', [session]);
    const numberActive = (session: string | null) => scalar<boolean>('select is_active from public.whatsapp_numbers where device_id=$1', [session]);

    async function stoppedLine(): Promise<Order> {
      const first = await toLiveChecklist(await create());
      // The gateway linked the phone: app_whatsapp_line_activate records it and opens incoming messages.
      await q('update app_whatsapp_connections set paired_phone=expected_phone,inbound_enabled=true where session_name=$1', [first.connection_session]);
      await q('insert into public.whatsapp_numbers(device_id,is_active) values($1,true) on conflict (device_id) do update set is_active=true', [first.connection_session]);
      await observeWorking(first);
      await expect(cancel(first)).resolves.toMatchObject({ state: 'cancelled' });
      expect(await connection(first.connection_session)).toEqual([{ pairing_enabled: false, inbound_enabled: false, paired_phone: first.phone_e164 }]);
      expect(await numberActive(first.connection_session)).toBe(false);
      return first;
    }

    it('switches incoming messages back on when the line service reaches live', async () => {
      const first = await stoppedLine();
      let again = await toCodeChecking(await create(), '-again');
      for (const state of ['registered', 'linking', 'checking_number']) again = await advance(again, state, `again-${state}`);
      expect(again.connection_session).toBe(first.connection_session);
      expect(await connection(again.connection_session)).toEqual([{ pairing_enabled: true, inbound_enabled: false, paired_phone: first.phone_e164 }]);
      again = await advance(again, 'live', 'again-live');
      expect(again.state).toBe('live');
      expect(await connection(again.connection_session)).toEqual([{ pairing_enabled: true, inbound_enabled: true, paired_phone: first.phone_e164 }]);
      expect(await numberActive(again.connection_session)).toBe(true);
    });

    it('switches incoming messages back on when the gateway reports WORKING first', async () => {
      const first = await stoppedLine();
      let again = await toCodeChecking(await create(), '-working');
      again = await advance(again, 'registered', 'working-registered');
      expect(again.connection_session).toBe(first.connection_session);
      expect(await observeWorking(again)).toBe(true);
      expect((await list()).orders.find(row => row.id === again.id)).toMatchObject({ state: 'live' });
      expect(await connection(again.connection_session)).toEqual([{ pairing_enabled: true, inbound_enabled: true, paired_phone: first.phone_e164 }]);
    });

    it('leaves a line that was never linked, or one paused in Settings, as it is', async () => {
      const fresh = await toLiveChecklist(await create());
      expect(await connection(fresh.connection_session)).toEqual([{ pairing_enabled: true, inbound_enabled: false, paired_phone: null }]);
      await cancel(fresh);
      await q('delete from app_whatsapp_connections where session_name=$1', [fresh.connection_session]);
      let paused = await toCodeChecking(await create(), '-paused');
      for (const state of ['registered', 'linking', 'checking_number']) paused = await advance(paused, state, `paused-${state}`);
      await q('update app_whatsapp_connections set paired_phone=expected_phone, pairing_enabled=false where session_name=$1', [paused.connection_session]);
      await advance(paused, 'live', 'paused-live');
      expect(await connection(paused.connection_session)).toEqual([{ pairing_enabled: false, inbound_enabled: false, paired_phone: paused.phone_e164 }]);
    });
  });

  it('lets the app take the code only when the line service says its automation does', async () => {
    const order = await create();
    expect(order).toMatchObject({ code_entry: 'person' });
    const ready = await advance(order, 'phone_ready', 'e-ready', { code_entry: 'person' });
    expect(ready).toMatchObject({ code_entry: 'person' });
    const sent = await advance(ready, 'number_sent', 'e-sent', { code_entry: 'app' });
    expect(sent).toMatchObject({ code_entry: 'app' });
    const ignored = await advance(sent, 'waiting_for_code', 'e-wait', { code_entry: 'robot' });
    expect(ignored).toMatchObject({ code_entry: 'app' });
  });

  it('closes billing and queues cancellation when a live connection is deleted', async () => {
    await installWallet();
    const order = await toLiveChecklist(await create());
    await observeWorking(order);
    await q('delete from app_whatsapp_connections where session_name=$1', [order.connection_session]);
    expect((await list()).orders[0]).toMatchObject({ state: 'cancelled', failure_reason: 'connection_deleted' });
    expect((await walletCalls()).filter(row => row.action === 'end')).toHaveLength(1);
    expect((await outbox(order)).map(row => row.action).sort()).toEqual(['cancel', 'create']);
  });

  it('cancels the order when its draft connection is deleted', async () => {
    const order = await advance(await toCodeChecking(await create()), 'registered', 'registered');
    await q('delete from app_whatsapp_connections where session_name=$1', [order.connection_session]);
    expect((await list()).orders[0]).toMatchObject({ state: 'cancelled', failure_reason: 'connection_deleted' });
    expect((await outbox(order)).map(row => row.action).sort()).toEqual(['cancel', 'create']);
  });

  it('honours the optional editions gate and treats its absence as on', async () => {
    await db.exec(`CREATE FUNCTION app_private.module_on(p_module text) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$`);
    await expect(create()).rejects.toThrow(/module_off/);
    expect((await list()).wassel_module_on).toBe(false);
    await db.exec('DROP FUNCTION app_private.module_on(text)');
    await expect(create()).resolves.toMatchObject({ state: 'ordered' });
  });

  it('gives a person without a key no orders, settings or direct table access', async () => {
    await create();
    await expect(list(PEOPLE.manager)).rejects.toThrow(/Permission required/);
    await expect(create('+14155550123', 'wassel', true, PEOPLE.manager)).rejects.toThrow(/Permission required/);
    await expect(as(PEOPLE.manager, () => q('select * from app_whatsapp_line_orders'))).rejects.toThrow(/permission denied/);
    await expect(as(PEOPLE.manager, () => q('select * from app_whatsapp_line_order_outbox'))).rejects.toThrow(/permission denied/);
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
    expect(month.lines.find(row => row.line === 'app_sales')).toMatchObject({ proxy_gb: 0.75, billable_count: 0, cost: 5 });
    // The card shows the line's own name, never the session id.
    const sales = month.lines.find(row => row.line === 'app_sales') as unknown as { label_en: string | null; label_ar: string | null };
    const named = (await q<{ label_en: string; label_ar: string }>('select label_en, label_ar from app_whatsapp_connections where session_name=$1', ['app_sales']))[0];
    expect(sales).toMatchObject({ label_en: named?.label_en ?? null, label_ar: named?.label_ar ?? null });
    expect(month.lines.find(row => row.line === 'cloud-line')).toMatchObject({ billable_count: 14, cost: 6.5 });
    expect(month.totals).toMatchObject({ proxy_gb: 0.75, billable_count: 14, cost: 11.5 });
    await expect(as(PEOPLE.other, () => call('app_whatsapp_usage_record', 'app_sales', 'wassel', '2026-11-03'))).rejects.toThrow(/permission denied/);
    await expect(as(PEOPLE.other, () => q('select * from app_whatsapp_usage'))).rejects.toThrow(/permission denied/);
  });
});
