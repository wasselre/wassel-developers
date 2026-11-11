import { maqsamPortalOrigin, validMaqsamOrigin } from '../_shared/maqsamConnection.ts';

export interface VoiceStatus { email: string; active: boolean; incomingEnabled: boolean; state: string }
export class VoiceError extends Error { constructor(public status: number, message: string) { super(message); } }
/** Only agent lookup and short-lived login tokens. Never creates/answers a call by REST. */
export function createVoiceProvider(origin: string, portal: string, key: string, secret: string, transport: typeof fetch = fetch) {
  if (!validMaqsamOrigin(origin) || portal !== maqsamPortalOrigin(origin) || !key || !secret) throw new VoiceError(503, 'Voice configuration unavailable');
  async function request(path: string, body?: string) {
    if (!/^\/v1\/agents\/page\/[1-9][0-9]?$/.test(path) && path !== '/v2/token') throw new VoiceError(503, 'Unreviewed voice operation');
    const response = await transport(origin + path, { method: body === undefined ? 'GET' : 'POST', redirect: 'error', signal: AbortSignal.timeout(12000), headers: { Authorization: `Basic ${btoa(`${key}:${secret}`)}`, ...(body === undefined ? {} : { 'Content-Type': 'application/x-www-form-urlencoded' }) }, ...(body === undefined ? {} : { body }) });
    if (!response.ok) throw new VoiceError(502, 'Maqsam voice request failed');
    const raw = await response.json(); if (!raw || typeof raw !== 'object' || raw.error) throw new VoiceError(502, 'Invalid Maqsam voice response'); return raw;
  }
  return {
    async status(email: string): Promise<VoiceStatus> {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) throw new VoiceError(409, 'Maqsam agent mapping unavailable');
      const matches: Record<string, unknown>[] = [], deadline = Date.now() + 20000;
      for (let page = 1; page <= 20; page++) {
        if (Date.now() >= deadline) throw new VoiceError(502, 'Maqsam agent lookup timed out');
        const raw = await request(`/v1/agents/page/${page}`);
        if (!Array.isArray(raw.message) || raw.message.length > 100) throw new VoiceError(502, 'Invalid Maqsam agent list');
        matches.push(...raw.message.filter((a: Record<string, unknown>) => typeof a?.email === 'string' && a.email.toLowerCase() === email.toLowerCase()));
        if (raw.message.length < 100) {
          if (matches.length !== 1) throw new VoiceError(409, 'Mapped Maqsam agent not found uniquely'); const a = matches[0];
          const state = typeof a.state === 'string' ? a.state : typeof a.state === 'object' && a.state ? String((a.state as Record<string, unknown>).state ?? 'Unknown') : 'Unknown';
          return { email, active: a.active === true, incomingEnabled: a.incomingEnabled === true, state };
        }
      }
      throw new VoiceError(502, 'Maqsam agent list limit reached');
    },
    async session(email: string) {
      const raw = await request('/v2/token', new URLSearchParams({ UserEmail: email }).toString()); const token = raw.result?.token;
      if (typeof token !== 'string' || !token || token.length > 4096) throw new VoiceError(502, 'Maqsam login unavailable');
      const url = new URL('/autologin', portal); url.searchParams.set('auth_token', token); url.searchParams.set('continue_path', '/phone/dialer'); return url.toString();
    },
  };
}
