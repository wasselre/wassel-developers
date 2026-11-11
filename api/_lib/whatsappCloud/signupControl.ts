import { CLOUD_SIGNUP_CONTROL_PATH, cloudSignupControlOrigin, permitsWhatsAppCloudSignup, whatsappCloudCapability, type CloudBinding } from '../../../src/lib/isolation/whatsappCloud.js';
import { guardedFetch } from '../../../src/lib/isolation/network.js';

export interface CloudSignupExchangeInput { code: string; waba_id: string; phone_number_id: string }

export async function exchangeCloudSignupCode(input: CloudSignupExchangeInput, binding: CloudBinding = whatsappCloudCapability): Promise<string> {
  const origin = cloudSignupControlOrigin();
  const secret = process.env.APP_WHATSAPP_LINE_SERVICE_KEY;
  if (!origin || !secret) throw new Error('Official WhatsApp sign-up is not configured.');
  const body = JSON.stringify({ code: input.code, waba_id: input.waba_id, phone_number_id: input.phone_number_id });
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = [...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${timestamp}.${body}`)))]
    .map((byte) => byte.toString(16).padStart(2, '0')).join('');
  const response = await guardedFetch(fetch, undefined, (url, method) => permitsWhatsAppCloudSignup(url, method, binding))(`${origin}${CLOUD_SIGNUP_CONTROL_PATH}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-wassel-timestamp': timestamp, 'x-wassel-signature': signature },
    body,
  });
  if (!response.ok) throw new Error('The sign-up code could not be exchanged. Start again.');
  const answer: unknown = await response.json().catch(() => null);
  // The control-plane envelope is not documented by Meta (spec file); accept a data wrapper defensively.
  const root = answer && typeof answer === 'object' && !Array.isArray(answer) ? answer as Record<string, unknown> : {};
  const nested = root.data && typeof root.data === 'object' && !Array.isArray(root.data) ? root.data as Record<string, unknown> : root;
  return typeof nested.access_token === 'string' && nested.access_token.length > 0
    ? nested.access_token
    : (() => { throw new Error('The sign-up exchange returned no business token.'); })();
}
