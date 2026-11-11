import { AuthError, jsonError, jsonOk, withAuth } from './auth.js';
import { requirePermission, type Need } from './workspaceAccess.js';
import { scopedClient } from './whatsappChatAccess.js';
import { makeServiceClient } from './serviceClient.js';
import { whatsappLinePrices, whatsappLineSubscriptionItem } from './whatsappBilling.js';
import { lineServiceConfigured, lineServiceEndpoint, type LineServiceAction } from '../../src/lib/isolation/whatsappLineService.js';
import type { WhatsAppLineOrder, WhatsAppLineOrderKind, WhatsAppLineOrderList } from '../../src/lib/whatsappLineOrders/types.js';
import { signedLineServiceHeaders } from './whatsappLineOrderCallback.js';

const ORDER: Need[] = [['technical', 'whatsapp.lines.order']];
const CANCEL: Need[] = [['technical', 'whatsapp.lines.cancel']];
const READ: Need[] = [...ORDER, ...CANCEL, ['technical', 'whatsapp.usage.view']];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SIX_DIGITS = /^\d{6}$/;

type DbError = { code?: string; message?: string };
type WalletOrderList = Omit<WhatsAppLineOrderList, 'prices'> & { prices: Record<string, unknown> };
type OrderList = WhatsAppLineOrderList & { line_service_available: boolean };

function databaseFailure(error: DbError): Response {
  const message = error.message ?? 'The line order request failed.';
  if (error.code === 'WS402' || message.includes('insufficient_funds')) {
    return Response.json({ error: 'The wallet balance is too low for this order.', code: 'INSUFFICIENT_FUNDS', reason: 'insufficient_funds' }, { status: 409 });
  }
  if (error.code === 'WS403' || error.code === '42501') return jsonError(403, message);
  if (error.code === 'WS404') return jsonError(404, message);
  if (error.code === 'WS422') return jsonError(422, message);
  if (error.code === 'WS409' || error.code === '23505') return jsonError(409, message);
  return jsonError(500, message);
}

function runtimeList(data: WalletOrderList): OrderList {
  return { ...data, prices: whatsappLinePrices(data.prices), line_service_available: lineServiceConfigured() };
}

async function assisted(order: WhatsAppLineOrder, reason: 'line_service_not_configured' | 'line_service_unavailable'): Promise<WhatsAppLineOrder> {
  const service = makeServiceClient('api:whatsapp-line-order');
  if (!service) throw new AuthError(500, 'Server database settings are missing.');
  const { data, error } = await service.rpc('app_whatsapp_line_order_advance', {
    p_order: order.id,
    p_state: 'needs_help',
    p_event_id: `api:${reason}:${order.id}`,
    p_detail: { reason },
  });
  if (error) throw new AuthError(503, 'The order was created, but its assisted-setup state could not be saved.');
  return data as WhatsAppLineOrder;
}

async function forward(order: WhatsAppLineOrder, action: LineServiceAction, payload: Record<string, unknown>): Promise<void> {
  const key = process.env.APP_WHATSAPP_LINE_SERVICE_KEY;
  if (!key) throw new AuthError(409, 'The WhatsApp line service is not configured.');
  const rawBody = JSON.stringify(payload);
  const response = await fetch(lineServiceEndpoint(order.id, action), {
    method: 'POST',
    cache: 'no-store',
    headers: await signedLineServiceHeaders(rawBody, key),
    body: rawBody,
    signal: AbortSignal.timeout(15_000),
  });
  await response.body?.cancel();
  if (!response.ok) {
    console.error('[whatsapp-line-order] line service refused an action', action, order.id, response.status);
    throw new Error('The WhatsApp line service refused the request.');
  }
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
  if ((kind !== 'wassel' && kind !== 'official') || !phone.trim()) return jsonError(400, 'A line kind and phone number are required.');
  const { data, error } = await scopedClient(req).rpc('app_whatsapp_line_order_create', {
    p_kind: kind,
    p_phone: phone,
    p_risk_accepted: input.risk_accepted === true,
  });
  if (error) return databaseFailure(error);
  let order = data as WhatsAppLineOrder;
  if (!lineServiceConfigured()) {
    order = await assisted(order, 'line_service_not_configured');
    return jsonOk({ order });
  }
  try {
    await forward(order, 'create', {
      order_id: order.id,
      kind: order.kind,
      phone_e164: order.phone_e164,
      item: whatsappLineSubscriptionItem(order.kind as WhatsAppLineOrderKind),
    });
    return jsonOk({ order });
  } catch {
    order = await assisted(order, 'line_service_unavailable');
    return jsonOk({ order, warning: 'LINE_SERVICE_UNAVAILABLE' });
  }
}

async function cancelOrder(req: Request, input: Record<string, unknown>): Promise<Response> {
  const orderId = typeof input.order_id === 'string' ? input.order_id : '';
  if (!UUID.test(orderId)) return jsonError(400, 'order_id is invalid.');
  const { data, error } = await scopedClient(req).rpc('app_whatsapp_line_order_cancel', { p_order: orderId });
  if (error) return databaseFailure(error);
  const order = data as WhatsAppLineOrder;
  if (!lineServiceConfigured()) return jsonOk({ order });
  try {
    await forward(order, 'cancel', { order_id: order.id });
    return jsonOk({ order });
  } catch {
    return jsonOk({ order, warning: 'LINE_SERVICE_UNAVAILABLE' });
  }
}

async function sendSecret(req: Request, input: Record<string, unknown>, kind: 'code' | 'pin'): Promise<Response> {
  const orderId = typeof input.order_id === 'string' ? input.order_id : '';
  const secret = input[kind];
  if (!UUID.test(orderId)) return jsonError(400, 'order_id is invalid.');
  if (typeof secret !== 'string' || !SIX_DIGITS.test(secret)) return jsonError(400, `Enter the 6-digit ${kind}.`);
  const order = await visibleOrder(req, orderId);
  if (!order) return jsonError(404, 'Line order not found.');
  const expected = kind === 'code' ? 'waiting_for_code' : 'pin_needed';
  if (order.state !== expected) return jsonError(409, `This order is not waiting for a ${kind}.`);
  if (!lineServiceConfigured()) {
    return Response.json({ error: 'The WhatsApp line service is not configured.', code: 'NOT_CONFIGURED' }, { status: 409 });
  }
  try {
    await forward(order, kind, { [kind]: secret });
    return jsonOk({ ok: true, order });
  } catch {
    return jsonError(502, `The ${kind} could not be sent. Try again.`);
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
        : action === 'send_code' || action === 'send_pin' ? ORDER
          : action === 'get' || action === 'list' ? READ : null;
    if (!needs) return jsonError(400, 'Unknown line-order action.');
    await requirePermission(req, needs);
    if (action === 'create') return createOrder(req, input);
    if (action === 'cancel') return cancelOrder(req, input);
    if (action === 'send_code') return sendSecret(req, input, 'code');
    if (action === 'send_pin') return sendSecret(req, input, 'pin');
    if (action === 'get') {
      const orderId = typeof input.order_id === 'string' ? input.order_id : '';
      if (!UUID.test(orderId)) return jsonError(400, 'order_id is invalid.');
      const order = await visibleOrder(req, orderId);
      return order ? jsonOk({ order }) : jsonError(404, 'Line order not found.');
    }
    const { data, error } = await scopedClient(req).rpc('app_whatsapp_line_orders_list');
    if (error) return databaseFailure(error);
    return jsonOk(runtimeList(data as WalletOrderList));
  });
}
