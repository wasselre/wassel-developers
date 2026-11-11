import { whatsapp as config } from '../../../config/runtimeBindings.js';

export const whatsappStructure = config;
export type WhatsAppPurpose = 'sales' | 'operations';
export interface WhatsAppDraft {
  session_name: string;
  expected_phone: string | null;
  purpose: WhatsAppPurpose;
  label_ar: string;
  label_en: string;
  pairing_enabled: boolean;
  /** Set once the linked phone was confirmed: the line then takes part in messaging. */
  inbound_enabled?: boolean;
  version: number;
  /** The salesperson a sales line belongs to (project sends from their tasks go out on it). */
  owner_user_id?: string | null;
  /** `meta_cloud` for an official line on Meta's platform; those have their own panel. */
  provider?: 'waha' | 'meta_cloud';
}
let serverTenant: string | null = null;
const TENANT = /^[a-z][a-z0-9]{1,15}$/;

export function setWhatsAppTenant(tenant: string | null): void {
  if (tenant !== null && !TENANT.test(tenant)) throw new Error('The server returned an invalid WhatsApp tenant.');
  serverTenant = tenant;
}

/** Only this server-supplied tenant is used; no deployment value is exposed to the browser bundle. */
export function proposedWhatsAppSession(line = 'sales', tenant: string | null | undefined = serverTenant): string {
  const suffix = line.replace(/^app_/, '') || 'sales';
  const legacy = `app_${suffix}`;
  if (tenant == null) return legacy;
  if (!TENANT.test(tenant)) throw new Error('The server returned an invalid WhatsApp tenant.');
  const session = legacy.startsWith(`app_${tenant}_`) ? legacy : `app_${tenant}_${suffix}`;
  if (!validOwnSession(session)) throw new Error('The WhatsApp session name is too long.');
  return session;
}

export function emptySalesDraft(tenant?: string | null): WhatsAppDraft {
  return { session_name: proposedWhatsAppSession(config.salesSession, tenant), expected_phone: null, purpose: 'sales', label_ar: 'المبيعات', label_en: 'Sales', pairing_enabled: false, version: 0 };
}
export function normalizeWhatsAppPhone(value: string): string | null {
  let phone = value.trim().replace(/[٠-٩]/g, n => String('٠١٢٣٤٥٦٧٨٩'.indexOf(n))).replace(/[\s()-]/g, '');
  if (!phone) return null;
  if (/^05\d{8}$/.test(phone)) phone = '+966' + phone.slice(1);
  else if (/^9665\d{8}$/.test(phone)) phone = '+' + phone;
  if (!/^\+[1-9]\d{7,14}$/.test(phone)) throw new Error('Enter a valid phone number with its country code.');
  return phone;
}
export function validOwnSession(session: string): boolean {
  return /^app_[a-z0-9_]{1,48}$/.test(session);
}
export function pairedPhoneMatches(expected: string | null, identity: string | null | undefined): boolean {
  if (!expected || !identity) return false;
  try { return normalizeWhatsAppPhone('+' + identity.replace(/@(?:c\.us|s\.whatsapp\.net)$/, '').replace(/^\+/, '')) === expected; }
  catch { return false; }
}
