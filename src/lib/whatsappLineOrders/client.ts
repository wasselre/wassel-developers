import { supabase } from '@/lib/supabase';
import type { WhatsAppLineOrder, WhatsAppLineOrderKind, WhatsAppLineOrderList } from './types';

export interface LineOrderResponse { order: WhatsAppLineOrder; warning?: string }
export interface LineOrderApi {
  list: () => Promise<WhatsAppLineOrderList>;
  get: (orderId: string) => Promise<WhatsAppLineOrder>;
  create: (kind: WhatsAppLineOrderKind, phone: string, riskAccepted: boolean) => Promise<LineOrderResponse>;
  cancel: (orderId: string) => Promise<LineOrderResponse>;
  sendCode: (orderId: string, code: string) => Promise<LineOrderResponse>;
  sendPin: (orderId: string, pin: string) => Promise<LineOrderResponse>;
  /** The client does not remember the two-step PIN: a Wassel person takes over. */
  pinForgotten?: (orderId: string) => Promise<LineOrderResponse>;
}

export class LineOrderRequestError extends Error {
  constructor(message: string, readonly code?: string, readonly reason?: string) {
    super(message);
  }
}

async function request<T>(action: string, payload: Record<string, unknown> = {}): Promise<T> {
  if (!supabase) throw new LineOrderRequestError('The database is not configured.', 'order_failed');
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw new LineOrderRequestError('Your session could not be read.', 'session');
  const token = sessionData.session?.access_token;
  const response = await fetch('/api/whatsapp/line-order', {
    method: 'POST',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ action, ...payload }),
  });
  const body = await response.json().catch(() => ({})) as { error?: string; code?: string; reason?: string };
  if (!response.ok) throw new LineOrderRequestError(body.error ?? 'The line order request failed.', body.code ?? (response.status === 401 ? 'session' : 'order_failed'), body.reason);
  return body as T;
}

export const lineOrderApi: LineOrderApi = {
  list: () => request<WhatsAppLineOrderList>('list'),
  get: async (orderId) => (await request<LineOrderResponse>('get', { order_id: orderId })).order,
  create: (kind, phone, riskAccepted) => request<LineOrderResponse>('create', { kind, phone, risk_accepted: riskAccepted }),
  cancel: (orderId) => request<LineOrderResponse>('cancel', { order_id: orderId }),
  sendCode: (orderId, code) => request<LineOrderResponse>('send_code', { order_id: orderId, code }),
  sendPin: (orderId, pin) => request<LineOrderResponse>('send_pin', { order_id: orderId, pin }),
  pinForgotten: (orderId) => request<LineOrderResponse>('pin_forgotten', { order_id: orderId }),
};
