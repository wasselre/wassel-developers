/**
 * Browser-side wrapper around `/api/whatsapp/session` — the admin-only WAHA
 * session lifecycle + pairing endpoint. Mirrors the haberchat client posture:
 * never talks to the WAHA host directly (URL + API key live server-side);
 * every request carries the Supabase session JWT.
 */

import { supabase } from '@/lib/supabase';
import type { WhatsAppDraft } from '@/lib/whatsappSetup/config';

export class WahaClientError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export interface WahaSessionState {
  status: string; // WORKING | STARTING | SCAN_QR_CODE | FAILED | STOPPED | ...
  me: { id: string; pushName: string | null } | null;
  activityTs: number | null;
}

async function authHeader(): Promise<Record<string, string>> {
  if (!supabase) return {};
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

// API requests are outside Supabase's own login-recovery fetch. A cached token
// can therefore be expired even while database reads recover successfully.
// Share one renewal, retry only a rejected (401) request, and stop renewing a
// token rejected again until sign-in/normal auth renewal supplies another one.
let renewal: { token: string; promise: Promise<string | null> } | null = null;
let rejectedToken: string | null = null;
async function authenticatedFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  const auth = await authHeader();
  if (auth.Authorization) headers.set('Authorization', auth.Authorization);
  const response = await fetch(path, { ...init, headers });
  if (response.status !== 401 || !supabase || !auth.Authorization) return response;
  const token = auth.Authorization.slice(7);
  if (rejectedToken === token) return response;
  if (renewal?.token !== token) {
    renewal = { token, promise: supabase.auth.refreshSession().then(({ data, error }) =>
      error ? null : data.session?.access_token ?? null).catch(() => null) };
  }
  const fresh = await renewal.promise;
  if (!fresh) { rejectedToken = token; return response; }
  headers.set('Authorization', `Bearer ${fresh}`);
  const retried = await fetch(path, { ...init, headers });
  if (retried.status === 401) rejectedToken = fresh;
  return retried;
}

async function readError(res: Response, path: string): Promise<never> {
  const body = (await res.json().catch(() => ({ error: res.statusText }))) as { error?: string };
  throw new WahaClientError(res.status, body?.error ?? `Request to ${path} failed (${res.status})`);
}

export async function getWahaSessionState(session: string): Promise<WahaSessionState> {
  const path = `/api/whatsapp/session?session=${encodeURIComponent(session)}&mode=status`;
  const res = await authenticatedFetch(path);
  if (!res.ok) return readError(res, path);
  return (await res.json()) as WahaSessionState;
}

export async function restartWahaSession(session: string): Promise<WahaSessionState> {
  return manageWahaSession(session, 'restart');
}

export async function createWahaSession(session: string): Promise<WahaSessionState> {
  return manageWahaSession(session, 'create');
}

export async function stopWahaPairing(session: string): Promise<WahaSessionState> {
  return manageWahaSession(session, 'stop-pairing');
}

export async function requestWahaPairingCode(session: string): Promise<{ code: string }> {
  const path = '/api/whatsapp/session';
  const res = await authenticatedFetch(path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ session, action: 'request-code' }),
  });
  if (!res.ok) return readError(res, path);
  return await res.json() as { code: string };
}

/** Once the phone is linked: the server checks the gateway and approves the line for messaging. */
export async function activateWahaLine(session: string): Promise<WhatsAppDraft> {
  const path = '/api/whatsapp/session';
  const res = await authenticatedFetch(path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ session, action: 'activate' }),
  });
  if (!res.ok) return readError(res, path);
  return await res.json() as WhatsAppDraft;
}

async function manageWahaSession(session: string, action: 'create' | 'restart' | 'stop-pairing'): Promise<WahaSessionState> {
  const path = '/api/whatsapp/session';
  const res = await authenticatedFetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ session, action }),
  });
  if (!res.ok) return readError(res, path);
  return (await res.json()) as WahaSessionState;
}

/**
 * Fetch the pairing QR as a Blob (image/png). Only valid while the session is
 * in SCAN_QR_CODE; the server 422s otherwise. Callers own the object URL
 * lifecycle (create + revoke).
 */
export async function getWahaQrBlob(session: string): Promise<Blob> {
  const path = `/api/whatsapp/session?session=${encodeURIComponent(session)}&mode=qr`;
  const res = await authenticatedFetch(path);
  if (!res.ok) return readError(res, path);
  return await res.blob();
}
