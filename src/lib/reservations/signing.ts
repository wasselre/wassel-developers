/**
 * Digital reservation signing (docs/reservation-signing.md): the reservation
 * form in Sales settings, staff actions on a reservation, and the customer
 * link's calls to /api/reservation-link.
 */
import { supabase } from '@/lib/supabase';
import type { ReservationSigningState, ReservationSignature } from './pdf';
import { RESERVATION_FORM_TITLE } from './template';
import { companyDisplayName, type PublicCompanyProfile } from '@/lib/companyProfile/format';
import { reservationLinkFor } from '@/lib/isolation/reservationLink';

export interface ReservationFormSettings {
  title: string;
  terms: string[];
  bank: { name: string; account_name: string; iban: string };
  fee: number;
  days: number;
  projects: Record<string, { fee?: number; days?: number }>;
  signatory: { name: string; title: string };
  signature_image: string | null;
  stamp_image: string | null;
}
export interface ReservationFormVersion { id: string; version: number; form: ReservationFormSettings; created_at: string; created_by: string | null; can_edit: boolean }

/** The blank form every company starts from (20261020090000); used where there is no backend (local QA). */
export const DEFAULT_RESERVATION_FORM: ReservationFormSettings = {
  title: RESERVATION_FORM_TITLE,
  terms: [],
  bank: { name: '', account_name: '', iban: '' },
  fee: 0, days: 2, projects: {}, signatory: { name: '', title: '' }, signature_image: null, stamp_image: null,
};

export async function getReservationForm(): Promise<ReservationFormVersion> {
  if (!supabase) throw new Error('Supabase is not configured');
  const { data, error } = await supabase.rpc('app_reservation_form_get');
  if (error) throw new Error(error.message);
  return data as ReservationFormVersion;
}
export async function saveReservationForm(form: ReservationFormSettings, baseVersion: number): Promise<ReservationFormVersion> {
  if (!supabase) throw new Error('Supabase is not configured');
  const { data, error } = await supabase.rpc('app_reservation_form_save', { p_form: form, p_base_version: baseVersion });
  if (error) throw new Error(error.message);
  return data as ReservationFormVersion;
}

/** A Saudi mobile as 9665XXXXXXXX (the database's ksa_phone_canon rule), or null: links and codes go only to these. */
export function saudiMobile(phone: string | null | undefined): string | null {
  let d = String(phone ?? '').replace(/[٠-٩]/g, (c) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(c))).replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.startsWith('0')) d = '966' + d.slice(1);
  else if (d.length === 9) d = '966' + d;
  return /^9665\d{8}$/.test(d) ? d : null;
}

/** The fee and duration a project's reservations use: its own values, else the defaults. */
export function reservationTermsFor(form: ReservationFormSettings, projectId: string | null | undefined): { fee: number; days: number } {
  const own = projectId ? form.projects?.[projectId] : undefined;
  return { fee: own?.fee ?? form.fee, days: own?.days ?? form.days };
}

export type StaffSigningState = ReservationSigningState & {
  link: { created_at: string; phone_masked: string; last_code_at: string | null; verified_at: string | null } | null;
  signatures: Array<ReservationSigningState['signatures'][number]>;
  signed_copy: { file_id: string; created_at: string } | null;
  company_signature_ready: boolean;
  held: boolean;
  /** A request whose unit another reservation holds (20261103300000): that reservation. */
  unit_taken?: { id: string; status: string; number: string; at: string | null } | null;
  /** The reservation record and its frozen document, read under the caller's access. */
  data: Record<string, unknown> | null;
  document: { id: string; template_json: Record<string, unknown>; snapshot: Record<string, unknown>; file_id: string | null } | null;
};

export async function reservationStaff<T = Record<string, unknown>>(action: string, transactionId: string, payload: Record<string, unknown> = {}): Promise<T> {
  if (!supabase) throw new Error('Supabase is not configured');
  const { data, error } = await supabase.rpc('app_reservation_staff', { p_action: action, p_tx: transactionId, p_payload: payload });
  if (error) throw new Error(error.message);
  return data as T;
}

/** Staff open this deployment at the same public address the WhatsApp templates point to. */
export const reservationLinkUrl = (token: string) => reservationLinkFor(token, window.location.origin);
/** wa.me opens the sender's own WhatsApp with the message ready; nothing is sent by the app. */
export const whatsappShareUrl = (phone: string, text: string) => `https://wa.me/${phone.replace(/\D/g, '')}?text=${encodeURIComponent(text)}`;
const fromCompany = (company: PublicCompanyProfile) => { const name = companyDisplayName(company, 'ar'); return name ? `${name}: ` : ''; };
export const linkMessage = (url: string, company: PublicCompanyProfile) => `${fromCompany(company)}نموذج حجز الوحدة جاهز للمراجعة والتوقيع:\n${url}`;
export const copyMessage = (url: string, company: PublicCompanyProfile) => `${fromCompany(company)}نسختك الموقعة من نموذج الحجز جاهزة:\n${url}`;

async function authHeaders(): Promise<Record<string, string>> {
  const token = (await supabase?.auth.getSession())?.data.session?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}
export class SmsDisabledError extends Error {}

/** Staff: a fresh link sent to the reservation's phone by official WhatsApp (or SMS) — the request or, once confirmed, the signed copy. */
export async function sendReservationSms(transactionId: string, kind: 'link' | 'copy'): Promise<{ phone_masked: string; channel?: 'whatsapp_api' | 'sms' }> {
  const res = await fetch('/api/reservation-link', {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
    body: JSON.stringify({ action: kind === 'copy' ? 'staff_send_copy' : 'staff_send_link', transaction_id: transactionId }),
  });
  const body = await res.json().catch(() => ({})) as { error?: string; code?: string; phone_masked?: string; channel?: 'whatsapp_api' | 'sms' };
  if (body.code === 'SEND_DISABLED' || body.code === 'CAPABILITY_DISABLED') throw new SmsDisabledError(body.error ?? 'Sending is not switched on yet.');
  if (!res.ok) throw new Error(body.error ?? `Request failed (${res.status})`);
  return { phone_masked: body.phone_masked ?? '', channel: body.channel };
}

/** Settings: one test code message to check the WhatsApp (or SMS) setup. */
export async function sendTestCode(phone: string): Promise<{ channel: 'whatsapp' | 'sms' }> {
  const res = await fetch('/api/reservation-link', {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
    body: JSON.stringify({ action: 'staff_test_code', phone }),
  });
  const body = await res.json().catch(() => ({})) as { error?: string; code?: string; channel?: 'whatsapp' | 'sms' };
  if (body.code === 'SEND_DISABLED' || body.code === 'CAPABILITY_DISABLED') throw new SmsDisabledError(body.error ?? 'Sending is not switched on yet.');
  if (!res.ok) throw new Error(body.error ?? `Request failed (${res.status})`);
  return { channel: body.channel ?? 'whatsapp' };
}

// ---------------------------------------------------------------- the customer's page
export interface CustomerView {
  template_json: Record<string, unknown>;
  snapshot: Record<string, unknown>;
  document_hash: string;
  status: 'draft' | 'confirmed' | 'sold';
  expires_at: string | null;
  held: boolean;
  paper_signed: boolean;
  client_signature: ReservationSignature | null;
  company_signature: ReservationSignature | null;
  receipt_at: string | null;
  confirmed_at: string | null;
  signed_copy: boolean;
}
export type CustomerError = { error: string; remaining?: number | null; retry_after?: number; code?: string };

export async function customerCall<T>(token: string, action: string, extra: Record<string, unknown> = {}): Promise<T & Partial<CustomerError>> {
  const res = await fetch('/api/reservation-link', {
    method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, token, ...extra }),
  });
  const body = await res.json().catch(() => ({ error: 'network' }));
  if (!res.ok && !body.error) return { error: 'network' } as T & CustomerError;
  return body as T & Partial<CustomerError>;
}

/** Storage for the receipt; local QA replaces it (it has no backend). */
export const receiptStorage = {
  upload: async (path: string, token: string, file: File): Promise<boolean> => {
    if (!supabase) return false;
    const { error } = await supabase.storage.from('wassel-files').uploadToSignedUrl(path, token, file, { contentType: file.type });
    return !error;
  },
};

/** Uploads the receipt straight to storage with the one-time URL the server prepared. */
export async function uploadReceipt(token: string, file: File): Promise<Partial<CustomerError> & { ok?: boolean }> {
  const target = await customerCall<{ file_id: string; path: string; token: string }>(token, 'receipt_url', { mime: file.type, size: file.size });
  if (target.error) return target;
  if (!(await receiptStorage.upload(target.path, target.token, file))) return { error: 'upload' };
  return customerCall<{ ok: boolean }>(token, 'receipt_done', { file_id: target.file_id, path: target.path });
}
