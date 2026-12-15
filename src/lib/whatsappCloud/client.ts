// Browser side of official WhatsApp lines (docs/whatsapp/official-platform.md): the registry
// rows, Meta's facts about each number, and the routes that ask Meta. The switches in
// src/lib/isolation/whatsappCloud.ts decide whether those routes answer at all.

import type { SupabaseClient } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';
import { whatsappCloudCapability, type CloudBinding } from '@/lib/isolation/whatsappCloud';
import type { WhatsAppDraft } from '@/lib/whatsappSetup/config';
import type { Readiness } from './readiness';

// A local preview (src/dev/) has no database and every switch off, so it hands in an
// in-memory stand-in and the switches it shows. Development only; the app never sets it.
let preview: { database: SupabaseClient; capability: CloudBinding } | null = null;

export function setPreviewBackend(next: { database: SupabaseClient; capability: CloudBinding }): void {
  if (!import.meta.env.DEV) throw new Error('A stand-in backend is for local previews only.');
  preview = next;
}

/** True in a local preview, whose stand-in database keeps everything in memory. */
export const cloudPreview = () => preview !== null;

/** The database the screens read: the configured one, or a local preview's stand-in. */
export function cloudDatabase(): SupabaseClient | null {
  return preview?.database ?? supabase;
}

export interface CloudLineFacts {
  session_name: string;
  phone_number_id: string;
  waba_id: string;
  verified_name: string | null;
  name_status: string | null;
  quality_rating: string | null;
  messaging_limit: string | null;
  checked_at: string | null;
  /** Meta's number status (CONNECTED, FLAGGED, RESTRICTED…) and the last refused read, from lines and health. */
  meta_status?: string | null;
  health_error?: string | null;
  health_error_at?: string | null;
  signup_state?: string;
  signup_error?: { en?: string; ar?: string } | null;
}

export interface CloudLineDraft extends WhatsAppDraft {
  phone_number_id: string;
  waba_id: string;
  cloud: CloudLineFacts | null;
}

export class CloudRequestError extends Error {
  constructor(readonly status: number, message: string, readonly code: string | null = null) {
    super(message);
  }
}

function db() {
  const client = cloudDatabase();
  if (!client) throw new Error('The database is not configured.');
  return client;
}

/** Official lines only: gateway lines live in their own panel. */
export async function loadCloudLines(): Promise<CloudLineDraft[]> {
  const client = db();
  const [setup, facts] = await Promise.all([
    client.rpc('app_whatsapp_setup'),
    client.from('app_whatsapp_cloud_lines').select('session_name, phone_number_id, waba_id, verified_name, name_status, quality_rating, messaging_limit, checked_at, meta_status, health_error, health_error_at, signup_state, signup_error'),
  ]);
  if (setup.error) throw new Error('WhatsApp setup is not installed or this account cannot manage it.');
  if (facts.error) throw new Error(facts.error.message);
  const bySession = new Map((facts.data as CloudLineFacts[]).map((row) => [row.session_name, row]));
  return ((setup.data ?? []) as WhatsAppDraft[])
    .filter((row) => row.provider === 'meta_cloud')
    .map((row) => {
      const cloud = bySession.get(row.session_name) ?? null;
      return { ...row, phone_number_id: cloud?.phone_number_id ?? '', waba_id: cloud?.waba_id ?? '', cloud };
    });
}

export async function saveCloudLine(draft: CloudLineDraft): Promise<CloudLineDraft> {
  const { data, error } = await db().rpc('app_whatsapp_cloud_line_save', {
    p_draft: {
      session_name: draft.session_name,
      expected_phone: draft.expected_phone,
      purpose: draft.purpose,
      label_ar: draft.label_ar,
      label_en: draft.label_en,
      phone_number_id: draft.phone_number_id.trim(),
      waba_id: draft.waba_id.trim(),
      version: draft.version,
    },
  });
  if (error) throw new Error(error.message);
  const saved = data as WhatsAppDraft & { cloud: CloudLineFacts };
  return { ...saved, phone_number_id: saved.cloud.phone_number_id, waba_id: saved.cloud.waba_id, cloud: saved.cloud };
}

async function authHeader(): Promise<Record<string, string>> {
  const { data } = await db().auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new CloudRequestError(401, 'Sign in again to continue.');
  return { Authorization: `Bearer ${token}` };
}

/** Calls one of the official-line routes; refusals keep the route's plain reason and code. */
export async function cloudFetch<T>(path: string, init: { method?: 'GET' | 'POST'; body?: unknown } = {}): Promise<T> {
  const response = await fetch(path, {
    method: init.method ?? 'POST',
    headers: { ...(await authHeader()), ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const text = await response.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    // A non-JSON answer (a proxy page, say) keeps its status as the reason below.
    body = null;
  }
  if (!response.ok) {
    const error = body as { error?: unknown; code?: unknown } | null;
    const message = typeof error?.error === 'string' ? error.error : `The request failed (HTTP ${response.status}).`;
    throw new CloudRequestError(response.status, message, typeof error?.code === 'string' ? error.code : null);
  }
  return body as T;
}

/** Whether every official sign-up prerequisite is in place (names and states only). */
export function loadOfficialReadiness(): Promise<Readiness> {
  return cloudFetch<Readiness>('/api/whatsapp/cloud-line?view=readiness', { method: 'GET' });
}

/** Asks Meta about the line's number and, when it is the registered one, activates the line. */
export async function checkCloudLine(session: string): Promise<CloudLineDraft> {
  const answer = await cloudFetch<WhatsAppDraft & { cloud: CloudLineFacts }>('/api/whatsapp/cloud-line', { body: { session } });
  return { ...answer, phone_number_id: answer.cloud.phone_number_id, waba_id: answer.cloud.waba_id, cloud: answer.cloud };
}

/** Meta's facts about an open line read again, nothing activated (the lines page, for a line older than six hours). */
export async function refreshCloudLineHealth(session: string): Promise<Partial<CloudLineFacts> | null> {
  const answer = await cloudFetch<{ health: Partial<CloudLineFacts> | null }>('/api/whatsapp/cloud-line', { body: { session, action: 'health' } });
  return answer.health;
}

/** Whether the deployment can reach Meta at all; the screens say so instead of failing on a click. */
export function cloudCapability(): CloudBinding {
  return preview?.capability ?? whatsappCloudCapability;
}

/** The business profile customers see on an official number, as Meta holds it (docs/whatsapp/workspace.md). */
export interface CloudBusinessProfile {
  about: string;
  address: string;
  description: string;
  email: string;
  websites: string[];
  vertical: string;
  profile_picture_url?: string | null;
}

export async function loadBusinessProfile(session: string): Promise<CloudBusinessProfile> {
  const answer = await cloudFetch<{ profile: CloudBusinessProfile }>(`/api/whatsapp/cloud-profile?session=${encodeURIComponent(session)}`, { method: 'GET' });
  return answer.profile;
}

export async function saveBusinessProfile(session: string, profile: CloudBusinessProfile, picture: { type: string; data: string } | null): Promise<CloudBusinessProfile> {
  const { profile_picture_url: _shown, ...fields } = profile;
  const answer = await cloudFetch<{ profile: CloudBusinessProfile }>('/api/whatsapp/cloud-profile', { body: { session, profile: { ...fields, websites: fields.websites.map((w) => w.trim()).filter(Boolean) }, ...(picture ? { picture } : {}) } });
  return answer.profile;
}
