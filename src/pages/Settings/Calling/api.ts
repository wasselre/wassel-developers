import { supabase } from '@/lib/supabase';
import type { AppUser, CallingAgentsView, CallingConnection, CallingErrorCode, CallingHealthRow, CallingSettings } from './types';

export class CallingApiError extends Error {
  constructor(public code: CallingErrorCode, message: string, public status: number) { super(message); }
}

export interface CallingPreviewBackend {
  request<T>(action: string, payload: Record<string, unknown>): Promise<T>;
  readSettings(): Promise<CallingSettings>;
  saveSettings(settings: CallingSettings, retention: number | null): Promise<CallingSettings>;
  readUsers(): Promise<AppUser[]>;
  readHealth(): Promise<CallingHealthRow[]>;
  webhookUrl(connectionId: string): string;
}

let previewBackend: CallingPreviewBackend | null = null;

export function setPreviewBackend(next: CallingPreviewBackend | null): void {
  if (!import.meta.env.DEV) throw new Error('A stand-in backend is for local previews only.');
  previewBackend = next;
}

function preview(): CallingPreviewBackend | null {
  return import.meta.env.DEV ? previewBackend : null;
}

async function authHeader(): Promise<Record<string, string>> {
  const { data } = await supabase?.auth.getSession() ?? { data: { session: null } };
  return data.session?.access_token ? { Authorization: `Bearer ${data.session.access_token}` } : {};
}

async function request<T>(action: string, payload: Record<string, unknown>): Promise<T> {
  if (preview()) return preview()!.request<T>(action, payload);
  const response = await fetch('/api/telephony/connection', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await authHeader()) },
    body: JSON.stringify({ action, ...payload }),
  });
  const body = await response.json().catch(() => null) as ({ error?: string; code?: CallingErrorCode } & T) | null;
  if (!response.ok || !body) {
    throw new CallingApiError(body?.code ?? 'request_failed', body?.error ?? `Request failed (${response.status})`, response.status);
  }
  return body;
}

export function connectionRequest<T = CallingConnection>(action: string, payload: Record<string, unknown> = {}): Promise<T[]> {
  return request<T[]>(action, payload);
}

export function agentsRequest(action: 'agents_status' | 'map_agent', payload: Record<string, unknown> = {}): Promise<CallingAgentsView[]> {
  return connectionRequest<CallingAgentsView>(action, payload);
}

export function draftConnection(provider: 'hatif' | 'maqsam', apiOrigin: string): Promise<{ connection_id: string; status: string }> {
  return request<{ connection_id: string; status: string }>('create_draft', { provider, ...(provider === 'maqsam' ? { api_origin: apiOrigin } : {}) });
}

function databaseError(error: { message: string } | null): never | void {
  if (error) throw new CallingApiError('request_failed', error.message, 409);
}

export async function readCallingSettings(): Promise<CallingSettings> {
  if (preview()) return preview()!.readSettings();
  if (!supabase) return { contact_sync: false, own_transcription: false, silent_hours_alert: 8, recording_retention_days: null, version: 0 };
  const { data, error } = await supabase.rpc('app_calling_settings_read');
  databaseError(error);
  return data as CallingSettings;
}

export async function saveCallingSettings(settings: CallingSettings, retention: number | null): Promise<CallingSettings> {
  if (preview()) return preview()!.saveSettings(settings, retention);
  if (!supabase) throw new CallingApiError('request_failed', 'Database is unavailable.', 503);
  const { data, error } = await supabase.rpc('app_calling_settings_save', {
    p_contact_sync: settings.contact_sync,
    p_own_transcription: settings.own_transcription,
    p_expected_version: settings.version,
    p_recording_retention_days: retention,
  });
  databaseError(error);
  return data as CallingSettings;
}

export async function readAppUsers(): Promise<AppUser[]> {
  if (preview()) return preview()!.readUsers();
  if (!supabase) return [];
  const { data, error } = await supabase.from('users').select('id,name_ar,name_en,email,is_active').order('name_en');
  databaseError(error);
  return (data ?? []) as AppUser[];
}

export async function readCallingHealth(): Promise<CallingHealthRow[]> {
  if (preview()) return preview()!.readHealth();
  if (!supabase) return [];
  const { data, error } = await supabase.rpc('app_telephony_health');
  databaseError(error);
  return (data ?? []) as CallingHealthRow[];
}

export function hatifWebhookUrl(connectionId: string): string {
  if (preview()) return preview()!.webhookUrl(connectionId);
  const origin = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.replace(/\/$/, '');
  return origin ? `${origin}/functions/v1/hatif-call/${connectionId}` : '';
}
