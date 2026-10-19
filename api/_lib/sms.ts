/**
 * One SMS to one Saudi mobile number through the configured provider
 * (src/lib/isolation/reservationLink.ts allows exactly these endpoints).
 *
 * Server variables (set by the owner in Vercel, never in the repository):
 *   ALKHOYOOL_SMS_ENABLED   'true' to send
 *   ALKHOYOOL_SMS_PROVIDER  taqnyat | unifonic | msegat
 *   ALKHOYOOL_SMS_API_KEY   the provider's key (Taqnyat bearer token, Unifonic AppSid, Msegat apiKey)
 *   ALKHOYOOL_SMS_SENDER    the registered sender name
 *   ALKHOYOOL_SMS_USERNAME  Msegat only: the account user name
 */
import { isSmsProvider, reservationLinkCapability, type SmsProvider } from '../../src/lib/isolation/reservationLink.js';

export class SmsError extends Error {
  constructor(message: string, readonly status = 502) { super(message); }
}

export interface SmsConfig { provider: SmsProvider; apiKey: string; sender: string; username?: string }

export function smsConfig(env: Record<string, string | undefined> = process.env): SmsConfig | null {
  const provider = env.ALKHOYOOL_SMS_PROVIDER;
  if (env.ALKHOYOOL_SMS_ENABLED !== 'true' || !isSmsProvider(provider)) return null;
  const apiKey = env.ALKHOYOOL_SMS_API_KEY?.trim(), sender = env.ALKHOYOOL_SMS_SENDER?.trim();
  if (!apiKey || !sender) return null;
  if (provider === 'msegat' && !env.ALKHOYOOL_SMS_USERNAME?.trim()) return null;
  return { provider, apiKey, sender, username: env.ALKHOYOOL_SMS_USERNAME?.trim() };
}

/** The request each provider expects; credentials go in headers or the body, never the URL. */
export function smsRequest(config: SmsConfig, to: string, body: string): { url: string; init: RequestInit } {
  if (!/^9665[0-9]{8}$/.test(to)) throw new SmsError('Only Saudi mobile numbers can receive the code.', 400);
  const target = reservationLinkCapability.smsProviders[config.provider];
  const url = target.origin + target.path;
  if (config.provider === 'taqnyat') {
    return { url, init: { method: 'POST', headers: { Authorization: `Bearer ${config.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ recipients: [to], body, sender: config.sender }) } };
  }
  if (config.provider === 'unifonic') {
    return { url, init: { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ AppSid: config.apiKey, SenderID: config.sender, Recipient: to, Body: body }).toString() } };
  }
  return { url, init: { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userName: config.username, apiKey: config.apiKey, numbers: to, userSender: config.sender, msg: body, msgEncoding: 'UTF8' }) } };
}

/** Whether the provider accepted the message (each answers success differently). */
export function smsAccepted(provider: SmsProvider, status: number, payload: unknown): boolean {
  if (status < 200 || status >= 300) return false;
  const p = (payload ?? {}) as Record<string, unknown>;
  if (provider === 'taqnyat') return Number(p.statusCode ?? status) < 300;
  if (provider === 'unifonic') return p.success === true || p.success === 'true';
  return String(p.code ?? '') === '1' || String(p.code ?? '') === 'M0000';
}

export async function sendSms(config: SmsConfig, to: string, body: string, fetcher: typeof fetch = fetch): Promise<void> {
  const { url, init } = smsRequest(config, to, body);
  let res: Response;
  try { res = await fetcher(url, init); }
  catch { throw new SmsError('The SMS provider did not respond.'); }
  const payload = await res.json().catch(() => null);
  if (!smsAccepted(config.provider, res.status, payload)) throw new SmsError('The SMS provider did not accept the message.');
}
