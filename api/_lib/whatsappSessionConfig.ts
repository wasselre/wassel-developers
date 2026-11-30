import { approvedWebhookUrl, WhatsAppSetupError } from './whatsappConnection.js';

const BYPASS = /^[\x21-\x7e]{16,256}$/;

/** Server-only session configuration. Never return this object in a browser response. */
export function buildWhatsAppSessionConfig(appOrigin: string, hmacKey: string, protectionBypass: string | undefined) {
  if (hmacKey.length < 32 || /[\r\n]/.test(hmacKey))
    throw new WhatsAppSetupError(503, 'WEBHOOK_SECRET_INVALID', 'A fresh webhook secret is required.');
  // A company's app runs on its own public production address, which Vercel's
  // deployment protection does not cover, so the signed webhook reaches its
  // handler directly and the HMAC is what admits it. A deployment that is
  // protected names Vercel's automation bypass secret in
  // APP_WHATSAPP_WEBHOOK_BYPASS, and the gateway then sends it as a header.
  const bypass = protectionBypass ?? '';
  if (bypass !== '' && !BYPASS.test(bypass))
    throw new WhatsAppSetupError(503, 'WEBHOOK_ACCESS_INVALID', 'APP_WHATSAPP_WEBHOOK_BYPASS must be the deployment\'s protection bypass secret (16 to 256 visible characters), or unset.');
  return { webhooks: [{
    url: approvedWebhookUrl(appOrigin),
    events: ['message.any', 'message.ack', 'message.reaction', 'message.revoked', 'message.edited', 'session.status'],
    hmac: { key: hmacKey },
    retries: { policy: 'exponential', delaySeconds: 2, attempts: 6 },
    ...(bypass ? { customHeaders: [{ name: 'x-vercel-protection-bypass', value: bypass }] } : {}),
  }] };
}
