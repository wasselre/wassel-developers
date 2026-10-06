import { approvedWebhookUrl, WhatsAppSetupError } from './whatsappConnection.js';

/** Server-only session configuration. Never return this object in a browser response. */
export function buildWhatsAppSessionConfig(appOrigin: string, hmacKey: string, protectionBypass: string | undefined) {
  if (hmacKey.length < 32 || /[\r\n]/.test(hmacKey))
    throw new WhatsAppSetupError(503, 'WEBHOOK_SECRET_INVALID', 'A fresh webhook secret is required.');
  // The approved Vercel deployment is protected. A signed webhook still needs
  // to reach the handler before that handler can check its HMAC.
  if (!protectionBypass || !/^[\x21-\x7e]{16,256}$/.test(protectionBypass))
    throw new WhatsAppSetupError(503, 'WEBHOOK_ACCESS_MISSING', 'Configure server-side webhook access to the protected Alkhoyool deployment.');
  return { webhooks: [{
    url: approvedWebhookUrl(appOrigin),
    events: ['message.any', 'message.ack', 'message.reaction', 'message.revoked', 'message.edited', 'session.status'],
    hmac: { key: hmacKey },
    retries: { policy: 'exponential', delaySeconds: 2, attempts: 6 },
    customHeaders: [{ name: 'x-vercel-protection-bypass', value: protectionBypass }],
  }] };
}
