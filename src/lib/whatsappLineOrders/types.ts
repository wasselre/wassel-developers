export const WHATSAPP_LINE_ORDER_STATES = [
  'ordered', 'phone_ready', 'number_sent', 'waiting_for_code', 'code_checking',
  'pin_needed', 'registered', 'linking', 'checking_number', 'live', 'wrong_code',
  'code_expired', 'number_banned', 'needs_help', 'cancelled',
] as const;

export type WhatsAppLineOrderState = typeof WHATSAPP_LINE_ORDER_STATES[number];
export type WhatsAppLineOrderKind = 'wassel' | 'official';

export interface WhatsAppLineOrder {
  id: string;
  kind: WhatsAppLineOrderKind;
  state: WhatsAppLineOrderState;
  phone_e164: string;
  connection_session: string | null;
  wallet_subscription_ref: string | null;
  requested_by: string | null;
  risk_notice_accepted_at: string | null;
  attempts: number;
  failure_reason: string | null;
  last_event_id: string | null;
  /** Who types the WhatsApp code: a Wassel person on a call, or the client in the app. */
  code_entry?: 'person' | 'app';
  created_at: string;
  updated_at: string;
}

export interface WhatsAppLineServiceSettings {
  ordering_enabled: boolean;
  new_contact_daily_cap: number;
  gentle_period_days: number;
  gentle_new_contact_daily_cap: number;
  included_proxy_gb: number;
  grace_days: number;
  updated_at: string;
}

export interface WhatsAppLineOrderList {
  orders: WhatsAppLineOrder[];
  settings: WhatsAppLineServiceSettings;
  prices: Record<WhatsAppLineOrderKind, number | null>;
  wassel_module_on?: boolean;
  line_service_available?: boolean;
  line_service_automation?: boolean;
}

export function isWhatsAppLineOrderState(value: unknown): value is WhatsAppLineOrderState {
  return typeof value === 'string' && (WHATSAPP_LINE_ORDER_STATES as readonly string[]).includes(value);
}
