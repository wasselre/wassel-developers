import { AuthError, jsonError, jsonOk, withAuth } from './auth.js';
import { requirePermission, type Need } from './workspaceAccess.js';
import { scopedClient } from './whatsappChatAccess.js';
import { makeServiceClient } from './serviceClient.js';
import { whatsappLinePrices } from './whatsappBilling.js';
import { lineServiceConfigured, lineServiceEndpoint, type LineServiceAction } from '../../src/lib/isolation/whatsappLineService.js';
import { deploymentOrigin } from '../../src/lib/isolation/deployment.js';
import type { WhatsAppLineOrder, WhatsAppLineOrderList } from '../../src/lib/whatsappLineOrders/types.js';
import { signedLineServiceHeaders } from './whatsappLineOrderCallback.js';

const ORDER: Need[] = [['technical', 'whatsapp.lines.order']];
const CANCEL: Need[] = [['technical', 'whatsapp.lines.cancel']];
const READ: Need[] = [...ORDER, ...CANCEL, ['technical', 'whatsapp.usage.view']];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SIX_DIGITS = /^\d{6}$/;

type DbError = { code?: string; message?: string };
type WalletOrderList = Omit<WhatsAppLineOrderList, 'prices'> & { prices: Record<string, unknown> };
type OrderList = WhatsAppLineOrderList & { line_service_available: boolean; line_service_automation: boolean };
type OutboxRow = {
  id: string;
  order_id: string;
  action: 'create' | 'cancel';
  payload: Record<string, unknown>;
};

function failure(status: number, error: string, code: string, extra: Record<string, unknown> = {}): Response {
  return Response.json({ error, code, ...extra }, { status });
}

function databaseFailure(error: DbError): Response {
  const message = error.message ?? '';
  const reason = message.split(':', 1)[0] ?? '';
  if (error.code === 'WS402' || reason === 'wallet_refused' || message.includes('insufficient_funds')) {
    return failure(409, 'The wallet cannot cover this line order.', 'wallet_refused', { reason: message.includes('insufficient_funds') ? 'insufficient_funds' : 'wallet_refused' });
  }
  if (error.code === 'WS403' || error.code === '42501') return failure(403, 'You do not have permission for this line-order action.', 'forbidden');
  if (error.code === 'WS404') return failure(404, 'Line order not found.', 'not_found');
  if (error.code === 'WS422') {
    const code = ['invalid_kind', 'invalid_phone', 'risk_notice_required'].includes(reason) ? reason : 'invalid_order';
    return failure(422, 'The line-order details are invalid.', code);
  }
  if (error.code === 'WS409' || error.code === '23505') {
    const code = ['ordering_off', 'module_off', 'duplicate_open_order'].includes(reason) ? reason : 'order_conflict';
    return failure(409, 'The line order cannot be changed in its current state.', code);
  }
  return failure(500, 'The line order request failed.', 'order_failed');
}

function runtimeList(data: WalletOrderList): OrderList {
  const automation = lineServiceConfigured();
  return {
    ...data,
    prices: whatsappLinePrices(data.prices),
    line_service_available: automation,
    line_service_automation: automation,
  };
}

async function forward(orderId: string, action: LineServiceAction, payload: Record<string, unknown>): Promise<void> {
  const key = process.env.APP_WHATSAPP_LINE_SERVICE_KEY;
  const company = deploymentOrigin();
  if (!key || !company) throw new Error('line_service_not_configured');
  const rawBody = JSON.stringify(payload);
  const response = await fetch(lineServiceEndpoint(orderId, action), {
    method: 'POST',
    cache: 'no-store',
    // The line service keeps one key per company. `x-wassel-company` names this deployment's origin so it can
    // look that key up (`companyForRequest`, control/whatsapp/lineService), as wd-control's sign-up service does;
    // the signature still decides, so one company's key never speaks for another.
    headers: { ...(await signedLineServiceHeaders(rawBody, key)), 'x-wassel-company': company },
    body: rawBody,
    signal: AbortSignal.timeout(15_000),
  });
  await response.body?.cancel();
  if (!response.ok) {
    console.error('[whatsapp-line-order] line service refused an action', action, orderId, response.status);
    // 400, 409, 410 and 422 reject this payload outright; retrying it will not help, and the outbox stops holding
    // the order's cancel behind it. 401/403/404 (a key or route problem) and everything else stay temporary.
    throw new Error([400, 409, 410, 422].includes(response.status) ? 'line_service_rejected' : 'line_service_refused');
  }
}

async function deliverPendingOrders(orderId?: string): Promise<{ configured: boolean; delivered: boolean }> {
  if (!lineServiceConfigured()) return { configured: false, delivered: false };
  const service = makeServiceClient('api:whatsapp-line-order-outbox');
  if (!service) return { configured: true, delivered: false };
  let delivered = true;
  const handled = new Set<string>();
  // A cancel is handed out only after its create is delivered, so a pass that delivers a create reads once more.
  for (let pass = 0; pass < 2; pass += 1) {
    const { data, error } = await service.rpc('app_whatsapp_line_order_outbox_pending', { p_order: orderId ?? null });
    if (error) {
      console.error('[whatsapp-line-order] pending outbox rows could not be read');
      return { configured: true, delivered: false };
    }
    let createDelivered = false;
    for (const row of (Array.isArray(data) ? data : []) as OutboxRow[]) {
      if (handled.has(row.id)) continue;
      handled.add(row.id);
      let errorMessage: string | null = null;
      try {
        await forward(row.order_id, row.action, row.payload);
      } catch (err) {
        errorMessage = err instanceof Error && err.message === 'line_service_rejected' ? 'line_service_rejected' : 'line_service_unavailable';
        delivered = false;
      }
      const { error: attemptError } = await service.rpc('app_whatsapp_line_order_outbox_attempt', {
        p_id: row.id,
        p_delivered: errorMessage === null,
        p_error: errorMessage,
      });
      if (attemptError) {
        delivered = false;
        console.error('[whatsapp-line-order] outbox delivery could not be recorded', row.id);
      } else if (errorMessage === null && row.action === 'create') {
        createDelivered = true;
      }
    }
    if (!createDelivered) break;
  }
  // A row of this order still waiting (a withheld cancel, a create backing off) is not delivered yet.
  if (orderId && delivered) {
    const { data, error } = await service.rpc('app_whatsapp_line_order_outbox_waiting', { p_order: orderId });
    if (error || data === true) delivered = false;
  }
  return { configured: true, delivered };
}

async function visibleOrder(req: Request, orderId: string): Promise<WhatsAppLineOrder | null> {
  const { data, error } = await scopedClient(req).rpc('app_whatsapp_line_orders_list');
  if (error) throw new AuthError(503, 'The line order could not be read.');
  const order = (data as WhatsAppLineOrderList).orders.find((row) => row.id === orderId);
  return order ?? null;
}

async function createOrder(req: Request, input: Record<string, unknown>): Promise<Response> {
  const kind = input.kind;
  const phone = typeof input.phone === 'string' ? input.phone : typeof input.phone_e164 === 'string' ? input.phone_e164 : '';
  if (kind === 'official') return failure(422, 'Official lines use the official sign-up flow.', 'invalid_kind');
  if (kind !== 'wassel' || !phone.trim()) return failure(400, 'A Wassel line kind and phone number are required.', 'invalid_order');
  const { data, error } = await scopedClient(req).rpc('app_whatsapp_line_order_create', {
    p_kind: kind,
    p_phone: phone,
    p_risk_accepted: input.risk_accepted === true,
  });
  if (error) return databaseFailure(error);
  const order = data as WhatsAppLineOrder;
  const delivery = await deliverPendingOrders(order.id);
  return jsonOk({
    order,
    assisted: !delivery.configured,
    ...(delivery.configured && !delivery.delivered ? { warning: 'LINE_SERVICE_UNAVAILABLE' } : {}),
  });
}

async function cancelOrder(req: Request, input: Record<string, unknown>): Promise<Response> {
  const orderId = typeof input.order_id === 'string' ? input.order_id : '';
  if (!UUID.test(orderId)) return failure(400, 'order_id is invalid.', 'invalid_order');
  const { data, error } = await scopedClient(req).rpc('app_whatsapp_line_order_cancel', { p_order: orderId });
  if (error) return databaseFailure(error);
  const order = data as WhatsAppLineOrder;
  const delivery = await deliverPendingOrders(order.id);
  return jsonOk({ order, ...(delivery.configured && !delivery.delivered ? { warning: 'LINE_SERVICE_UNAVAILABLE' } : {}) });
}

async function sendSecret(req: Request, input: Record<string, unknown>, kind: 'code' | 'pin'): Promise<Response> {
  const orderId = typeof input.order_id === 'string' ? input.order_id : '';
  const secret = input[kind];
  if (!UUID.test(orderId)) return failure(400, 'order_id is invalid.', 'invalid_order');
  if (typeof secret !== 'string' || !SIX_DIGITS.test(secret)) return failure(400, `Enter the 6-digit ${kind}.`, 'invalid_secret');
  const order = await visibleOrder(req, orderId);
  if (!order) return failure(404, 'Line order not found.', 'not_found');
  const expected = kind === 'code' ? 'waiting_for_code' : 'pin_needed';
  if (order.state !== expected) return failure(409, `This order is not waiting for a ${kind}.`, 'order_conflict');
  if (!lineServiceConfigured() || order.code_entry !== 'app') return failure(409, 'A Wassel person will call you for the code; never share it with anyone else.', 'assisted_setup');
  try {
    await forward(order.id, kind, { [kind]: secret });
    return jsonOk({ ok: true, order });
  } catch {
    return jsonError(502, `The ${kind} could not be sent. Try again.`);
  }
}

/** The client does not remember the two-step PIN: the line service hands the order to a Wassel person at once. */
async function pinForgotten(req: Request, input: Record<string, unknown>): Promise<Response> {
  const orderId = typeof input.order_id === 'string' ? input.order_id : '';
  if (!UUID.test(orderId)) return failure(400, 'order_id is invalid.', 'invalid_order');
  const order = await visibleOrder(req, orderId);
  if (!order) return failure(404, 'Line order not found.', 'not_found');
  if (order.state !== 'pin_needed') return failure(409, 'This order is not waiting for a PIN.', 'order_conflict');
  if (!lineServiceConfigured() || order.code_entry !== 'app') return failure(409, 'A Wassel person will call you for the PIN.', 'assisted_setup');
  try {
    await forward(order.id, 'pin', { forgotten: true });
    return jsonOk({ ok: true, order });
  } catch {
    return jsonError(502, 'The request could not be sent. Try again.');
  }
}

export async function handleWhatsAppLineOrder(req: Request): Promise<Response> {
  if (req.method !== 'POST') return jsonError(405, 'POST required.');
  return withAuth(req, async () => {
    let input: Record<string, unknown>;
    try { input = await req.json() as Record<string, unknown>; } catch { return jsonError(400, 'Invalid JSON body.'); }
    if (!input || typeof input !== 'object' || Array.isArray(input)) return jsonError(400, 'Invalid JSON body.');
    const action = input.action;
    const needs = action === 'create' ? ORDER
      : action === 'cancel' ? CANCEL
        : action === 'send_code' || action === 'send_pin' || action === 'pin_forgotten' ? ORDER
          : action === 'get' || action === 'list' ? READ : null;
    if (!needs) return jsonError(400, 'Unknown line-order action.');
    await requirePermission(req, needs);
    if (lineServiceConfigured()) await deliverPendingOrders();
    if (action === 'create') return createOrder(req, input);
    if (action === 'cancel') return cancelOrder(req, input);
    if (action === 'send_code') return sendSecret(req, input, 'code');
    if (action === 'send_pin') return sendSecret(req, input, 'pin');
    if (action === 'pin_forgotten') return pinForgotten(req, input);
    if (action === 'get') {
      const orderId = typeof input.order_id === 'string' ? input.order_id : '';
      if (!UUID.test(orderId)) return failure(400, 'order_id is invalid.', 'invalid_order');
      const order = await visibleOrder(req, orderId);
      return order ? jsonOk({ order }) : failure(404, 'Line order not found.', 'not_found');
    }
    const { data, error } = await scopedClient(req).rpc('app_whatsapp_line_orders_list');
    if (error) return databaseFailure(error);
    return jsonOk(runtimeList(data as WalletOrderList));
  });
}
