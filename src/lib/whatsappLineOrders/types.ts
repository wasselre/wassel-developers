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
  /** Wrong two-step PINs so far (20261116800100); the second goes to a Wassel person. */
  wrong_pins?: number;
  failure_reason: string | null;
  last_event_id: string | null;
  /** Who types the WhatsApp code: a Wassel person on a call, or the client in the app. */
  code_entry?: 'person' | 'app';
  created_at: string;
  updated_at: string;
}

/** One line's limits, set in Wassel HQ (number, else client, else global) and pushed by the line service. */
export interface WhatsAppLineCaps {
  new_contact_daily_cap: number;
  gentle_period_days: number;
  gentle_new_contact_daily_cap: number;
  project_sends_per_hour: number;
  included_proxy_gb: number;
  grace_days: number;
}

export interface WhatsAppLineServiceSettings extends Omit<WhatsAppLineCaps, 'project_sends_per_hour'> {
  ordering_enabled: boolean;
  /** Present once 20261116800000 is applied; 30 until Wassel HQ says otherwise. */
  project_sends_per_hour?: number;
  caps_version?: number;
  caps_updated_at?: string | null;
  updated_at: string;
}

export interface WhatsAppLineOrderList {
  orders: WhatsAppLineOrder[];
  settings: WhatsAppLineServiceSettings;
  prices: Record<WhatsAppLineOrderKind, number | null>;
  /** Limits of numbers that differ from the company's, by E.164 number. */
  line_caps?: Record<string, WhatsAppLineCaps>;
  wassel_module_on?: boolean;
  line_service_available?: boolean;
  line_service_automation?: boolean;
}

export function isWhatsAppLineOrderState(value: unknown): value is WhatsAppLineOrderState {
  return typeof value === 'string' && (WHATSAPP_LINE_ORDER_STATES as readonly string[]).includes(value);
}
