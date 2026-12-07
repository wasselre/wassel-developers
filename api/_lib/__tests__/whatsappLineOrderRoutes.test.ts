import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WhatsAppLineOrder, WhatsAppLineOrderState } from '../../../src/lib/whatsappLineOrders/types';
import { signedLineServiceHeaders } from '../whatsappLineOrderCallback';
import { verifyWasselSignature } from '../../../control/whatsapp/lib/security.mjs';
import { companyForRequest, lineServiceKeyName, receive } from '../../../control/whatsapp/lineService/index.mjs';

const f = vi.hoisted(() => ({
  requirePermission: vi.fn(),
  scopedRpc: vi.fn(),
  serviceRpc: vi.fn(),
  pairingCode: vi.fn(),
  ensureSession: vi.fn(),
  orderState: vi.fn(),
  fetch: vi.fn(),
}));

vi.mock('../isolation', () => ({ isolatedHandler: (handler: unknown) => handler }));
vi.mock('../auth', () => ({
  AuthError: class extends Error { constructor(public status: number, message: string) { super(message); } },
  withAuth: async (_req: Request, handler: (user: unknown) => Promise<Response>) => {
    try { return await handler({ userId: 'synthetic-user' }); }
    catch (error) { return Response.json({ error: (error as Error).message }, { status: (error as { status?: number }).status ?? 500 }); }
  },
  jsonOk: (body: unknown, status = 200) => Response.json(body, { status }),
  jsonError: (status: number, error: string) => Response.json({ error }, { status }),
}));
vi.mock('../workspaceAccess', () => ({ requirePermission: f.requirePermission }));
vi.mock('../whatsappChatAccess', () => ({ scopedClient: () => ({ rpc: f.scopedRpc }) }));
vi.mock('../serviceClient', () => ({ makeServiceClient: () => ({ rpc: f.serviceRpc }) }));
vi.mock('../whatsappLineOrderPairing', () => ({ lineOrderPairingCode: f.pairingCode, ensureLineSession: f.ensureSession, lineOrderState: f.orderState }));

import orderHandler from '../../whatsapp/line-order';
import callbackHandler from '../../whatsapp/line-order-callback';

const id = '123e4567-e89b-42d3-a456-426614174000';
const outboxId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const key = 'synthetic-line-service-key';
const origin = 'https://alpha.app.example.test';
const secret = '123456';
const order = (state: WhatsAppLineOrderState = 'ordered', codeEntry: 'person' | 'app' = 'app'): WhatsAppLineOrder => ({
  id, kind: 'wassel', state, phone_e164: '+966551234567', connection_session: null, code_entry: codeEntry,
  wallet_subscription_ref: null, requested_by: null, risk_notice_accepted_at: '2026-11-11T00:00:00Z',
  attempts: 0, failure_reason: null, last_event_id: null,
  created_at: '2026-11-11T00:00:00Z', updated_at: '2026-11-11T00:00:00Z',
});
const outbox = (current: WhatsAppLineOrder, action: 'create' | 'cancel' = 'create') => ({
  id: outboxId,
  order_id: current.id,
  action,
  payload: {
    order_id: current.id,
    kind: current.kind,
    phone_e164: current.phone_e164,
    item: 'whatsapp_line_unofficial',
    company_slug: 'alpha',
    requester_display_name: 'Synthetic Requester',
  },
  created_at: '2026-11-11T00:00:00Z',
  attempts: 0,
  last_error: null,
  delivered_at: null,
});
const listData = (current: WhatsAppLineOrder) => ({
  orders: [current],
  settings: { ordering_enabled: true, new_contact_daily_cap: 20, gentle_period_days: 14, gentle_new_contact_daily_cap: 5, included_proxy_gb: 5, grace_days: 7, updated_at: '2026-11-11T00:00:00Z' },
  prices: {},
  wassel_module_on: true,
});
const request = (body: Record<string, unknown>) => new Request('https://app.example.test/api/whatsapp/line-order', {
  method: 'POST', headers: { Authorization: 'Bearer synthetic-token', 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});

function callback(body: Record<string, unknown>, timestamp = Math.floor(Date.now() / 1000).toString(), signature?: string): Request {
  const raw = JSON.stringify(body);
  const signed = signature ?? createHmac('sha256', key).update(`${timestamp}.${raw}`).digest('hex');
  return new Request('https://app.example.test/api/whatsapp/line-order-callback', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-wassel-timestamp': timestamp, 'x-wassel-signature': signed },
    body: raw,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('APP_WHATSAPP_LINE_SERVICE_URL', '');
  vi.stubEnv('APP_WHATSAPP_LINE_SERVICE_KEY', '');
  vi.stubEnv('APP_ORIGIN', origin);
  vi.stubGlobal('fetch', f.fetch);
  f.requirePermission.mockResolvedValue(undefined);
  f.scopedRpc.mockImplementation(async (name: string) => {
    if (name === 'app_whatsapp_line_order_create') return { data: order(), error: null };
    if (name === 'app_whatsapp_line_order_cancel') return { data: order('cancelled'), error: null };
    if (name === 'app_whatsapp_line_orders_list') return { data: listData(order('waiting_for_code')), error: null };
    return { data: null, error: { message: 'unexpected RPC' } };
  });
  f.serviceRpc.mockImplementation(async (name: string, args: { p_order?: string; p_action?: string }) => {
    if (name === 'app_whatsapp_line_order_outbox_pending') {
      const current = order(args?.p_order ? 'ordered' : 'waiting_for_code');
      return { data: args?.p_order ? [outbox(current, args.p_action === 'cancel' ? 'cancel' : 'create')] : [], error: null };
    }
    if (name === 'app_whatsapp_line_order_outbox_attempt') return { data: true, error: null };
    return { data: null, error: null };
  });
  f.fetch.mockResolvedValue(Response.json({ ignored: true }));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('line-order route permissions and assisted setup', () => {
  it('returns 403 before touching an order when the caller lacks the action permission', async () => {
    f.requirePermission.mockRejectedValue(Object.assign(new Error('Workspace permission required.'), { status: 403 }));
    const response = await orderHandler(request({ action: 'create', kind: 'wassel', phone: '+966551234567', risk_accepted: true }));
    expect(response.status).toBe(403);
    expect(f.requirePermission).toHaveBeenCalledWith(expect.any(Request), [['technical', 'whatsapp.lines.order']]);
    expect(f.scopedRpc).not.toHaveBeenCalled();
    expect(f.fetch).not.toHaveBeenCalled();
  });

  it('keeps an unconfigured order ordered with its durable assisted handoff', async () => {
    const response = await orderHandler(request({ action: 'create', kind: 'wassel', phone: '+966551234567', risk_accepted: true }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ order: { id, state: 'ordered' }, assisted: true });
    expect(f.scopedRpc).toHaveBeenCalledWith('app_whatsapp_line_order_create', { p_kind: 'wassel', p_phone: '+966551234567', p_risk_accepted: true });
    expect(f.serviceRpc).not.toHaveBeenCalled();
    expect(f.fetch).not.toHaveBeenCalled();
  });

  it('delivers the transaction payload to the one allowed endpoint with HMAC', async () => {
    vi.stubEnv('APP_WHATSAPP_LINE_SERVICE_URL', 'https://lines.example.com');
    vi.stubEnv('APP_WHATSAPP_LINE_SERVICE_KEY', key);
    const response = await orderHandler(request({ action: 'create', kind: 'wassel', phone: '+966551234567', risk_accepted: true }));
    expect(response.status).toBe(200);
    expect(f.fetch).toHaveBeenCalledOnce();
    expect(f.fetch.mock.calls[0][0]).toBe(`https://lines.example.com/v1/line-orders/${id}/create`);
    const init = f.fetch.mock.calls[0][1];
    const timestamp = init.headers['x-wassel-timestamp'];
    expect(init).toMatchObject({ method: 'POST', headers: {
      'Content-Type': 'application/json',
      'x-wassel-timestamp': timestamp,
      'x-wassel-signature': createHmac('sha256', key).update(`${timestamp}.${init.body}`).digest('hex'),
      'x-wassel-company': origin,
    } });
    expect(JSON.parse(init.body)).toMatchObject({ order_id: id, phone_e164: '+966551234567', requester_display_name: 'Synthetic Requester' });
    expect(init.headers).not.toHaveProperty('Authorization');
    expect(f.serviceRpc).toHaveBeenCalledWith('app_whatsapp_line_order_outbox_attempt', { p_id: outboxId, p_delivered: true, p_error: null });
  });

  it('sends a request the line service itself accepts: it finds this company by origin and checks its key', async () => {
    vi.stubEnv('APP_WHATSAPP_LINE_SERVICE_URL', 'https://lines.example.com');
    vi.stubEnv('APP_WHATSAPP_LINE_SERVICE_KEY', key);
    await orderHandler(request({ action: 'create', kind: 'wassel', phone: '+966551234567', risk_accepted: true }));
    const init = f.fetch.mock.calls[0][1] as { body: string; headers: Record<string, string> };
    const resolveCompany = async (named: string) => (named === origin ? { slug: 'alpha', status: 'active' } : null);
    const company = await companyForRequest({ headers: init.headers, resolveCompany });
    expect(company).toMatchObject({ slug: 'alpha', key_secret_name: lineServiceKeyName('alpha'), callback_origin: origin });
    const resolveSecret = async (name: string) => (name === lineServiceKeyName('alpha') ? key : undefined);
    // No database: receive() checks the signature, then answers a dry run.
    await expect(receive({ action: 'create', orderId: id, rawBody: init.body, headers: init.headers, company, resolveSecret })).resolves.toMatchObject({ dryRun: true });
    await expect(receive({ action: 'create', orderId: id, rawBody: init.body, headers: init.headers, company, resolveSecret: async () => 'another-company-key' }))
      .rejects.toMatchObject({ status: 401 });
  });

  it('reaches wd-control\'s line-orders Edge Function under the /functions base, which stores the order for its company', async () => {
    // APP_WHATSAPP_LINE_SERVICE_URL for the Edge Function is `https://<wd-control ref>.supabase.co/functions`.
    const base = 'https://control.example.test/functions';
    vi.stubEnv('APP_WHATSAPP_LINE_SERVICE_URL', base);
    vi.stubEnv('APP_WHATSAPP_LINE_SERVICE_KEY', key);
    expect((await orderHandler(request({ action: 'create', kind: 'wassel', phone: '+966551234567', risk_accepted: true }))).status).toBe(200);
    const [url, init] = f.fetch.mock.calls[0] as [string, { body: string; headers: Record<string, string> }];
    expect(url).toBe(`${base}/v1/line-orders/${id}/create`);
    const { handleLineOrders } = await import('../../../control/supabase/functions/line-orders/handler.mjs');
    const rows: Array<Record<string, unknown>> = [];
    const db = {
      query: async (text: string, params: unknown[] = []) => {
        if (text.includes('INSERT INTO public.wa_line_service_orders') && rows.length === 0) {
          rows.push({ id: 'control-order', company: params[0], company_order_id: params[1], kind: params[2], phone_e164: params[3], queue: params[4], callback_origin: params[6], callback_key_secret_name: params[7] });
        }
        if (text.startsWith('SELECT * FROM public.wa_line_service_orders')) return { rows: rows.filter(row => row.company === params[0] && row.company_order_id === params[1]) };
        return { rows: [] };
      },
      transaction: async (run: (client: unknown) => Promise<unknown>) => run(db),
    };
    const deps = {
      env: (name: string) => ({ LINE_SERVICE_RECEIVER_ENABLED: 'true' } as Record<string, string>)[name],
      now: () => Date.now(), bootAt: Date.now(), db, fetch: f.fetch, defer: () => undefined, log: () => undefined,
      resolveCompany: async (named: string) => (named === origin ? { slug: 'alpha', status: 'active', origin } : null),
      resolveSecret: async (name: string) => (name === lineServiceKeyName('alpha') ? key : null),
      readControlSecret: async () => null,
    };
    // Supabase hands the function its path without `/functions/v1`; a custom domain may keep it. Both route.
    for (const path of [new URL(url).pathname, new URL(url).pathname.replace(/^\/functions\/v1/, '')]) {
      const response = await handleLineOrders(new Request(`https://control.example.test${path}`, { method: 'POST', headers: init.headers, body: init.body }), deps);
      expect(response.status).toBe(200);
    }
    expect(rows).toEqual([expect.objectContaining({ company: 'alpha', company_order_id: id, queue: 'assisted', callback_origin: origin, callback_key_secret_name: 'line_service/alpha' })]);
    const forged = await handleLineOrders(new Request(url, { method: 'POST', headers: { ...init.headers, 'x-wassel-signature': '0'.repeat(64) }, body: init.body }), deps);
    expect(forged.status).toBe(401);
  });

  it('sends nothing without this deployment origin, so the line service is never asked to guess the company', async () => {
    vi.stubEnv('APP_WHATSAPP_LINE_SERVICE_URL', 'https://lines.example.com');
    vi.stubEnv('APP_WHATSAPP_LINE_SERVICE_KEY', key);
    vi.stubEnv('APP_ORIGIN', '');
    const response = await orderHandler(request({ action: 'create', kind: 'wassel', phone: '+966551234567', risk_accepted: true }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ order: { id, state: 'ordered' }, warning: 'LINE_SERVICE_UNAVAILABLE' });
    expect(f.fetch).not.toHaveBeenCalled();
    expect(f.serviceRpc).toHaveBeenCalledWith('app_whatsapp_line_order_outbox_attempt', { p_id: outboxId, p_delivered: false, p_error: 'line_service_unavailable' });
  });

  it('retries an older pending row on the next company order API call', async () => {
    vi.stubEnv('APP_WHATSAPP_LINE_SERVICE_URL', 'https://lines.example.com');
    vi.stubEnv('APP_WHATSAPP_LINE_SERVICE_KEY', key);
    f.serviceRpc.mockImplementation(async (name: string) => {
      if (name === 'app_whatsapp_line_order_outbox_pending') return { data: [outbox(order('needs_help'))], error: null };
      if (name === 'app_whatsapp_line_order_outbox_attempt') return { data: true, error: null };
      return { data: null, error: null };
    });
    const response = await orderHandler(request({ action: 'list' }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ line_service_automation: true, wassel_module_on: true });
    expect(f.fetch).toHaveBeenCalledOnce();
    expect(f.serviceRpc).toHaveBeenCalledWith('app_whatsapp_line_order_outbox_attempt', { p_id: outboxId, p_delivered: true, p_error: null });
  });

  it('leaves failed delivery pending and returns the created order with a warning', async () => {
    vi.stubEnv('APP_WHATSAPP_LINE_SERVICE_URL', 'https://lines.example.com');
    vi.stubEnv('APP_WHATSAPP_LINE_SERVICE_KEY', key);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    f.fetch.mockResolvedValue(Response.json({}, { status: 503 }));
    const response = await orderHandler(request({ action: 'create', kind: 'wassel', phone: '+966551234567', risk_accepted: true }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ order: { id, state: 'ordered' }, warning: 'LINE_SERVICE_UNAVAILABLE' });
    expect(f.serviceRpc).toHaveBeenCalledWith('app_whatsapp_line_order_outbox_attempt', { p_id: outboxId, p_delivered: false, p_error: 'line_service_unavailable' });
    expect(f.serviceRpc).not.toHaveBeenCalledWith('app_whatsapp_line_order_advance', expect.anything());
  });

  it('delivers cancellation from the same outbox mechanism', async () => {
    vi.stubEnv('APP_WHATSAPP_LINE_SERVICE_URL', 'https://lines.example.com');
    vi.stubEnv('APP_WHATSAPP_LINE_SERVICE_KEY', key);
    f.serviceRpc.mockImplementation(async (name: string, args: { p_order?: string }) => {
      if (name === 'app_whatsapp_line_order_outbox_pending') return { data: args?.p_order ? [outbox(order('cancelled'), 'cancel')] : [], error: null };
      if (name === 'app_whatsapp_line_order_outbox_attempt') return { data: true, error: null };
      return { data: null, error: null };
    });
    const response = await orderHandler(request({ action: 'cancel', order_id: id }));
    expect(response.status).toBe(200);
    expect(f.fetch.mock.calls[0][0]).toBe(`https://lines.example.com/v1/line-orders/${id}/cancel`);
    expect(f.serviceRpc).toHaveBeenCalledWith('app_whatsapp_line_order_outbox_attempt', { p_id: outboxId, p_delivered: true, p_error: null });
  });

  it('warns when a cancel is withheld behind an undelivered create', async () => {
    vi.stubEnv('APP_WHATSAPP_LINE_SERVICE_URL', 'https://lines.example.com');
    vi.stubEnv('APP_WHATSAPP_LINE_SERVICE_KEY', key);
    f.serviceRpc.mockImplementation(async (name: string) => {
      if (name === 'app_whatsapp_line_order_outbox_pending') return { data: [], error: null };
      if (name === 'app_whatsapp_line_order_outbox_waiting') return { data: true, error: null };
      return { data: null, error: null };
    });
    const response = await orderHandler(request({ action: 'cancel', order_id: id }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ order: { state: 'cancelled' }, warning: 'LINE_SERVICE_UNAVAILABLE' });
    expect(f.fetch).not.toHaveBeenCalled();
  });

  it('sends a released cancel in the same request once its create is delivered', async () => {
    vi.stubEnv('APP_WHATSAPP_LINE_SERVICE_URL', 'https://lines.example.com');
    vi.stubEnv('APP_WHATSAPP_LINE_SERVICE_KEY', key);
    let createDone = false;
    const cancelRow = { ...outbox(order('cancelled'), 'cancel'), id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' };
    f.serviceRpc.mockImplementation(async (name: string, args: { p_order?: string; p_delivered?: boolean; p_id?: string }) => {
      if (name === 'app_whatsapp_line_order_outbox_pending') return { data: args?.p_order ? (createDone ? [cancelRow] : [outbox(order('ordered'))]) : [], error: null };
      if (name === 'app_whatsapp_line_order_outbox_attempt') { if (args.p_id === outboxId && args.p_delivered) createDone = true; return { data: true, error: null }; }
      if (name === 'app_whatsapp_line_order_outbox_waiting') return { data: false, error: null };
      return { data: null, error: null };
    });
    const response = await orderHandler(request({ action: 'cancel', order_id: id }));
    expect(await response.json()).not.toHaveProperty('warning');
    expect(f.fetch.mock.calls.map((call) => String(call[0]))).toEqual([
      `https://lines.example.com/v1/line-orders/${id}/create`, `https://lines.example.com/v1/line-orders/${id}/cancel`]);
  });

  it('marks a create the line service rejects outright, so its cancel is no longer held', async () => {
    vi.stubEnv('APP_WHATSAPP_LINE_SERVICE_URL', 'https://lines.example.com');
    vi.stubEnv('APP_WHATSAPP_LINE_SERVICE_KEY', key);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    f.fetch.mockResolvedValue(Response.json({}, { status: 422 }));
    await orderHandler(request({ action: 'create', kind: 'wassel', phone: '+966551234567', risk_accepted: true }));
    expect(f.serviceRpc).toHaveBeenCalledWith('app_whatsapp_line_order_outbox_attempt', { p_id: outboxId, p_delivered: false, p_error: 'line_service_rejected' });
  });

  it('treats a key or route problem as temporary, never as a rejection', async () => {
    vi.stubEnv('APP_WHATSAPP_LINE_SERVICE_URL', 'https://lines.example.com');
    vi.stubEnv('APP_WHATSAPP_LINE_SERVICE_KEY', key);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    for (const status of [401, 403, 404]) {
      f.serviceRpc.mockClear();
      f.fetch.mockResolvedValue(Response.json({}, { status }));
      await orderHandler(request({ action: 'create', kind: 'wassel', phone: '+966551234567', risk_accepted: true }));
      expect(f.serviceRpc).toHaveBeenCalledWith('app_whatsapp_line_order_outbox_attempt', { p_id: outboxId, p_delivered: false, p_error: 'line_service_unavailable' });
    }
  });

  it('refuses official orders before the billing RPC', async () => {
    const response = await orderHandler(request({ action: 'create', kind: 'official', phone: '+966551234567', risk_accepted: true }));
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: 'invalid_kind' });
    expect(f.scopedRpc).not.toHaveBeenCalled();
  });

  it('maps database failures to stable codes without leaking raw database messages', async () => {
    const cases = [
      [{ code: 'WS422', message: 'invalid_phone' }, 422, 'invalid_phone'],
      [{ code: 'WS409', message: 'duplicate_open_order' }, 409, 'duplicate_open_order'],
      [{ code: 'WS409', message: 'module_off' }, 409, 'module_off'],
      [{ code: 'WS409', message: 'ordering_off' }, 409, 'ordering_off'],
      [{ code: 'WS403', message: 'private role detail' }, 403, 'forbidden'],
      [{ code: 'WS402', message: 'wallet_refused: insufficient_funds' }, 409, 'wallet_refused'],
    ] as const;
    for (const [error, status, code] of cases) {
      f.scopedRpc.mockResolvedValueOnce({ data: null, error });
      const response = await orderHandler(request({ action: 'create', kind: 'wassel', phone: '+966551234567', risk_accepted: true }));
      expect(response.status).toBe(status);
      const body = await response.json();
      expect(body).toMatchObject({ code });
      expect(JSON.stringify(body)).not.toContain('private role detail');
    }
  });

  it('answers assisted_setup for a code when no automation is configured', async () => {
    const response = await orderHandler(request({ action: 'send_code', order_id: id, code: secret }));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'assisted_setup' });
    expect(f.fetch).not.toHaveBeenCalled();
    expect(f.serviceRpc).not.toHaveBeenCalled();
  });

  it('validates both secrets and checks the order state before forwarding', async () => {
    for (const [action, field] of [['send_code', 'code'], ['send_pin', 'pin']] as const) {
      const invalid = await orderHandler(request({ action, order_id: id, [field]: '12ab' }));
      expect(invalid.status).toBe(400);
    }
    const wrongState = await orderHandler(request({ action: 'send_pin', order_id: id, pin: secret }));
    expect(wrongState.status).toBe(409);
    expect(f.fetch).not.toHaveBeenCalled();
  });
});

describe('company and control signing contract', () => {
  it('verifies the company signature with the control HMAC verifier', async () => {
    const now = 1_800_000_000_000;
    const rawBody = JSON.stringify({ order_id: id, action: 'create' });
    const headers = await signedLineServiceHeaders(rawBody, key, now);
    expect(verifyWasselSignature({
      rawBody, secret: key, now,
      timestamp: headers['x-wassel-timestamp'],
      signature: headers['x-wassel-signature'],
    })).toBe(true);
  });
});

describe('line-service callback authentication and replay', () => {
  beforeEach(() => { vi.stubEnv('APP_WHATSAPP_LINE_SERVICE_KEY', key); });
  const event = { event_id: 'event-1', order_id: id, state: 'phone_ready', detail: {} };

  it('returns 401 for a bad signature without calling the advance RPC', async () => {
    const response = await orderHandler(request({ action: 'list' }));
    expect(response.status).toBe(200);
    const denied = await callbackHandler(callback(event, undefined, '0'.repeat(64)));
    expect(denied.status).toBe(401);
    expect(f.serviceRpc).not.toHaveBeenCalled();
  });

  it('returns 401 for a stale timestamp', async () => {
    const stale = (Math.floor(Date.now() / 1000) - 301).toString();
    const response = await callbackHandler(callback(event, stale));
    expect(response.status).toBe(401);
    expect(f.serviceRpc).not.toHaveBeenCalled();
  });

  it('accepts a signed event and leaves a replay at the row returned by the idempotent RPC', async () => {
    const ready = order('phone_ready');
    f.serviceRpc.mockResolvedValue({ data: ready, error: null });
    const first = await callbackHandler(callback(event));
    const replay = await callbackHandler(callback(event));
    expect(first.status).toBe(200);
    expect(replay.status).toBe(200);
    expect(await first.json()).toEqual({ ok: true, order: ready });
    expect(await replay.json()).toEqual({ ok: true, order: ready });
    expect(f.serviceRpc).toHaveBeenCalledTimes(2);
    expect(f.serviceRpc).toHaveBeenCalledWith('app_whatsapp_line_order_advance', { p_order: id, p_state: 'phone_ready', p_event_id: 'event-1', p_detail: {} });
  });
});

describe('code and PIN handling', () => {
  it('never writes a submitted code or PIN to console output or the HTTP response', async () => {
    vi.stubEnv('APP_WHATSAPP_LINE_SERVICE_URL', 'https://lines.example.com');
    vi.stubEnv('APP_WHATSAPP_LINE_SERVICE_KEY', key);
    const spies = (['log', 'info', 'warn', 'error', 'debug', 'trace'] as const).map(method => vi.spyOn(console, method).mockImplementation(() => undefined));
    f.fetch.mockResolvedValue(Response.json({ secret }, { status: 500 }));
    const codeResponse = await orderHandler(request({ action: 'send_code', order_id: id, code: secret }));
    expect(codeResponse.status).toBe(502);
    f.scopedRpc.mockResolvedValue({ data: listData(order('pin_needed')), error: null });
    const pinResponse = await orderHandler(request({ action: 'send_pin', order_id: id, pin: secret }));
    expect(pinResponse.status).toBe(502);
    const logged = spies.flatMap(spy => spy.mock.calls);
    expect(logged.length).toBeGreaterThan(0);
    expect(JSON.stringify(logged)).not.toContain(secret);
    expect(await codeResponse.text()).not.toContain(secret);
    expect(await pinResponse.text()).not.toContain(secret);
    expect(f.fetch).toHaveBeenCalledTimes(2);
  });

  it('refuses a code in the app when a Wassel person takes it, even with the line service connected', async () => {
    vi.stubEnv('APP_WHATSAPP_LINE_SERVICE_URL', 'https://lines.example.com');
    vi.stubEnv('APP_WHATSAPP_LINE_SERVICE_KEY', key);
    f.scopedRpc.mockResolvedValue({ data: listData(order('waiting_for_code', 'person')), error: null });
    const response = await orderHandler(request({ action: 'send_code', order_id: id, code: secret }));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'assisted_setup' });
    expect(f.fetch).not.toHaveBeenCalledWith(expect.stringContaining('/code'), expect.anything());
  });
});


describe('signed gateway pairing-code handoff', () => {
  it('returns no-store pairing material only after HMAC verification', async () => {
    vi.stubEnv('APP_WHATSAPP_LINE_SERVICE_KEY', key);
    f.pairingCode.mockResolvedValue({ code: 'ABCD-EFGH' });
    const denied = await callbackHandler(callback({ event_id: 'pairing-1', order_id: id, action: 'request_pairing_code' }, undefined, '0'.repeat(64)));
    expect(denied.status).toBe(401);
    expect(f.pairingCode).not.toHaveBeenCalled();
    const response = await callbackHandler(callback({ event_id: 'pairing-1', order_id: id, action: 'request_pairing_code' }));
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ code: 'ABCD-EFGH' });
    expect(f.pairingCode).toHaveBeenCalledWith(id);
    expect(f.serviceRpc).not.toHaveBeenCalled();
  });
});


describe('the robot finishes a line with no person (7 Dec 2026)', () => {
  beforeEach(() => { vi.stubEnv('APP_WHATSAPP_LINE_SERVICE_KEY', key); });

  it('creates the gateway session when the order reaches linking, so no one clicks "Link phone"', async () => {
    f.serviceRpc.mockResolvedValue({ data: { ...order('linking'), connection_session: 'app_line_123e4567e89b' }, error: null });
    f.ensureSession.mockResolvedValue('STARTING');
    const response = await callbackHandler(callback({ event_id: 'linking-1', order_id: id, state: 'linking', detail: {} }));
    expect(response.status).toBe(200);
    expect(f.ensureSession).toHaveBeenCalledWith('app_line_123e4567e89b');
  });

  it('still answers the robot when the gateway session cannot be prepared yet', async () => {
    f.serviceRpc.mockResolvedValue({ data: { ...order('linking'), connection_session: 'app_line_123e4567e89b' }, error: null });
    f.ensureSession.mockRejectedValue(new Error('gateway down'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const response = await callbackHandler(callback({ event_id: 'linking-2', order_id: id, state: 'linking', detail: {} }));
    expect(response.status).toBe(200);
  });

  it('does not touch the gateway for other states', async () => {
    f.serviceRpc.mockResolvedValue({ data: order('registered'), error: null });
    await callbackHandler(callback({ event_id: 'registered-2', order_id: id, state: 'registered', detail: {} }));
    expect(f.ensureSession).not.toHaveBeenCalled();
  });

  it('answers checking_number on a live order with the live order, so the robot treats it as success', async () => {
    f.serviceRpc.mockResolvedValue({ data: order('live'), error: null });
    const response = await callbackHandler(callback({ event_id: 'checking-1', order_id: id, state: 'checking_number', detail: {} }));
    expect(response.status).toBe(200);
    expect((await response.json()).order.state).toBe('live');
  });

  it('tells the signed line service the order state, and nothing without a signature', async () => {
    f.orderState.mockResolvedValue({ state: 'live' });
    const denied = await callbackHandler(callback({ event_id: 'state-1', order_id: id, action: 'order_state' }, undefined, '0'.repeat(64)));
    expect(denied.status).toBe(401);
    const response = await callbackHandler(callback({ event_id: 'state-1', order_id: id, action: 'order_state' }));
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ state: 'live' });
    expect(f.orderState).toHaveBeenCalledWith(id);
    const bad = await callbackHandler(callback({ event_id: 'state-2', order_id: 'not-a-uuid', action: 'order_state' }));
    expect(bad.status).toBe(400);
  });
});

describe('tenant-aware order callbacks', () => {
  it('adds the server tenant prefix when the service registers a line', async () => {
    vi.stubEnv('APP_WHATSAPP_LINE_SERVICE_KEY', key);
    vi.stubEnv('APP_WHATSAPP_TENANT', 'mine');
    f.serviceRpc.mockResolvedValue({ data: order('registered'), error: null });
    const response = await callbackHandler(callback({ event_id: 'registered-1', order_id: id, state: 'registered', detail: { session_prefix: 'app_other_' } }));
    expect(response.status).toBe(200);
    expect(f.serviceRpc).toHaveBeenCalledWith('app_whatsapp_line_order_advance', {
      p_order: id, p_state: 'registered', p_event_id: 'registered-1', p_detail: { session_prefix: 'app_mine_' },
    });
  });
});

describe('Wassel-line limits pushed from Wassel HQ', () => {
  beforeEach(() => { vi.stubEnv('APP_WHATSAPP_LINE_SERVICE_KEY', key); });
  const limits = { new_contact_daily_cap: 12, gentle_period_days: 14, gentle_new_contact_daily_cap: 5, project_sends_per_hour: 10, included_proxy_gb: 5, grace_days: 7 };
  const push = { event_id: 'caps:alpha:4', action: 'line_caps', version: 4, caps: { client: limits, numbers: [{ phone_e164: '+966551234567', caps: limits }] } };

  it('stores signed limits through the service-only apply function', async () => {
    f.serviceRpc.mockResolvedValue({ data: { applied: true, version: 4, numbers: 1 }, error: null });
    const response = await callbackHandler(callback(push));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, applied: true, version: 4 });
    expect(f.serviceRpc).toHaveBeenCalledWith('app_whatsapp_line_caps_apply', { p_version: 4, p_caps: push.caps });
    expect(f.scopedRpc).not.toHaveBeenCalled();
  });

  it('refuses unsigned or malformed limits before the database', async () => {
    expect((await callbackHandler(callback(push, undefined, '0'.repeat(64)))).status).toBe(401);
    expect((await callbackHandler(callback({ ...push, version: 0 }))).status).toBe(400);
    expect((await callbackHandler(callback({ ...push, version: '4' }))).status).toBe(400);
    expect((await callbackHandler(callback({ ...push, caps: [] }))).status).toBe(400);
    expect(f.serviceRpc).not.toHaveBeenCalled();
  });

  it('answers 422 for limits the database refuses, without echoing them', async () => {
    f.serviceRpc.mockResolvedValue({ data: null, error: { code: 'WS422', message: 'invalid_caps' } });
    const response = await callbackHandler(callback(push));
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: 'Invalid line limits.' });
  });
});

describe('review round 1: a forgotten PIN and wrong PINs', () => {
  beforeEach(() => {
    vi.stubEnv('APP_WHATSAPP_LINE_SERVICE_URL', 'https://line-service.example.test');
    vi.stubEnv('APP_WHATSAPP_LINE_SERVICE_KEY', key);
  });

  it('sends a forgotten PIN to the line service as a hand-over, with the order permission', async () => {
    f.scopedRpc.mockImplementation(async (name: string) => name === 'app_whatsapp_line_orders_list'
      ? { data: listData(order('pin_needed')), error: null } : { data: null, error: { message: 'unexpected RPC' } });
    const response = await orderHandler(request({ action: 'pin_forgotten', order_id: id }));
    expect(response.status).toBe(200);
    expect(f.requirePermission).toHaveBeenCalledWith(expect.anything(), [['technical', 'whatsapp.lines.order']]);
    const call = f.fetch.mock.calls.find(([url]) => String(url).endsWith(`/v1/line-orders/${id}/pin`));
    expect(JSON.parse(String(call![1].body))).toEqual({ forgotten: true });
    f.scopedRpc.mockImplementation(async () => ({ data: listData(order('waiting_for_code')), error: null }));
    expect((await orderHandler(request({ action: 'pin_forgotten', order_id: id }))).status).toBe(409);
  });

  it('records which wrong PIN it was from the signed callback', async () => {
    f.serviceRpc.mockImplementation(async (name: string) => name === 'app_whatsapp_line_order_pin_attempt'
      ? { data: 1, error: null } : { data: order('pin_needed'), error: null });
    const response = await callbackHandler(callback({ event_id: 'pin-1', order_id: id, state: 'pin_needed', detail: { reason: 'wrong_pin', pin_attempt: 1 } }));
    expect(response.status).toBe(200);
    expect(f.serviceRpc).toHaveBeenCalledWith('app_whatsapp_line_order_pin_attempt', { p_order: id, p_attempt: 1 });
    expect((await response.json()).order.wrong_pins).toBe(1);
  });
});

describe('recheck 1: a retry starts the attempt counts again', () => {
  beforeEach(() => { vi.stubEnv('APP_WHATSAPP_LINE_SERVICE_KEY', key); });
  it('resets the counts when the signed callback asks for it', async () => {
    f.serviceRpc.mockImplementation(async (name: string) => name === 'app_whatsapp_line_order_reset_attempts'
      ? { data: { ...order('waiting_for_code'), attempts: 0 }, error: null } : { data: order('waiting_for_code'), error: null });
    const response = await callbackHandler(callback({ event_id: 'retry-1', order_id: id, state: 'waiting_for_code', detail: { reset_attempts: true } }));
    expect(response.status).toBe(200);
    expect(f.serviceRpc).toHaveBeenCalledWith('app_whatsapp_line_order_reset_attempts', { p_order: id });
    f.serviceRpc.mockClear();
    await callbackHandler(callback({ event_id: 'retry-2', order_id: id, state: 'waiting_for_code', detail: {} }));
    expect(f.serviceRpc).not.toHaveBeenCalledWith('app_whatsapp_line_order_reset_attempts', expect.anything());
  });
});
