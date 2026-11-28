import {
  CLOUD_SIGNUP_CONTROL_PATH, CLOUD_SIGNUP_HEALTH_PATH, cloudSignupControlOrigin, permitsWhatsAppCloudSignup, permitsWhatsAppCloudSignupHealth,
  whatsappCloudCapability, type CloudBinding,
} from '../../../src/lib/isolation/whatsappCloud.js';
import { deploymentOrigin } from '../../../src/lib/isolation/deployment.js';
import { guardedFetch } from '../../../src/lib/isolation/network.js';

export interface CloudSignupExchangeInput { code: string; waba_id: string; phone_number_id: string }

/** Longer than the service's own 10 s call to Meta, well inside the platform's limit for the whole request. */
export const EXCHANGE_TIMEOUT_MS = 12_000;

/**
 * The company's side of wd-control's `cloud-signup` service (control/supabase/functions/cloud-signup):
 * `x-wassel-company` names this deployment's origin, and `x-wassel-signature` is hex HMAC-SHA256 over
 * `<x-wassel-timestamp>.<raw body>` with APP_WHATSAPP_LINE_SERVICE_KEY. The service looks the key up
 * from the origin, so one company's key never speaks for another.
 */
async function signedHeaders(secret: string, origin: string, rawBody: string): Promise<Record<string, string>> {
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = [...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${timestamp}.${rawBody}`)))]
    .map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return { 'x-wassel-company': origin, 'x-wassel-timestamp': timestamp, 'x-wassel-signature': signature };
}

export async function exchangeCloudSignupCode(input: CloudSignupExchangeInput, binding: CloudBinding = whatsappCloudCapability): Promise<string> {
  const base = cloudSignupControlOrigin();
  const secret = process.env.APP_WHATSAPP_LINE_SERVICE_KEY;
  const company = deploymentOrigin();
  if (!base || !secret || !company) throw new Error('Official WhatsApp sign-up is not configured.');
  const body = JSON.stringify({ code: input.code, waba_id: input.waba_id, phone_number_id: input.phone_number_id });
  const response = await guardedFetch(fetch, undefined, (url, method) => permitsWhatsAppCloudSignup(url, method, binding))(`${base}${CLOUD_SIGNUP_CONTROL_PATH}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await signedHeaders(secret, company, body)) },
    body,
    // The service's own call to Meta stops at 10 s; a hang here must end as a failure the person can retry.
    signal: AbortSignal.timeout(EXCHANGE_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error('The sign-up code could not be exchanged. Start again.');
  const answer: unknown = await response.json().catch(() => null);
  // The service answers {access_token, token_type, waba_id, phone_number_id}; a data wrapper is still accepted.
  const root = answer && typeof answer === 'object' && !Array.isArray(answer) ? answer as Record<string, unknown> : {};
  const nested = root.data && typeof root.data === 'object' && !Array.isArray(root.data) ? root.data as Record<string, unknown> : root;
  return typeof nested.access_token === 'string' && nested.access_token.length > 0
    ? nested.access_token
    : (() => { throw new Error('The sign-up exchange returned no business token.'); })();
}

export type ControlHealth =
  | { state: 'not_configured'; missing: string[] }
  | { state: 'unreachable' }
  | { state: 'key_refused' }
  | { state: 'ok'; exchange_enabled: boolean; meta_app_id: boolean; meta_app_secret: boolean };

/** One signed GET to the service's health address: reachable, and does it accept this company's key? */
export async function checkCloudSignupHealth(binding: CloudBinding = whatsappCloudCapability): Promise<ControlHealth> {
  const base = cloudSignupControlOrigin();
  const secret = process.env.APP_WHATSAPP_LINE_SERVICE_KEY;
  const company = deploymentOrigin();
  const missing = [
    ...(base ? [] : ['APP_WHATSAPP_CONTROL_URL']),
    ...(secret ? [] : ['APP_WHATSAPP_LINE_SERVICE_KEY']),
    ...(company ? [] : ['APP_ORIGIN']),
  ];
  if (!base || !secret || !company) return { state: 'not_configured', missing };
  let response: Response;
  try {
    response = await guardedFetch(fetch, undefined, (url, method) => permitsWhatsAppCloudSignupHealth(url, method, binding))(`${base}${CLOUD_SIGNUP_HEALTH_PATH}`, {
      method: 'GET',
      headers: await signedHeaders(secret, company, ''),
      signal: AbortSignal.timeout(8_000),
    });
  } catch {
    return { state: 'unreachable' };
  }
  if (response.status === 401) { await response.body?.cancel(); return { state: 'key_refused' }; }
  const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (!response.ok || body?.ok !== true || body.service !== 'cloud-signup') return { state: 'unreachable' };
  return { state: 'ok', exchange_enabled: body.exchange_enabled === true, meta_app_id: body.meta_app_id === true, meta_app_secret: body.meta_app_secret === true };
}
