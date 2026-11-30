import { describe, expect, it } from 'vitest';
import { buildWhatsAppSessionConfig } from '../whatsappSessionConfig';
const app = 'https://app.invalid';
describe('Signed webhook configuration', () => {
  it('signs events for this app and puts no keys in URLs', () => {
    const config = buildWhatsAppSessionConfig(app, 'h'.repeat(64), undefined);
    expect(config.webhooks[0]?.url).toBe(app + '/api/webhook/waha');
    expect(config.webhooks[0]?.hmac.key).toBe('h'.repeat(64));
    expect(config.webhooks[0]?.events).toContain('message.any');
    expect(config.webhooks[0]?.retries.attempts).toBe(6);
  });
  it('sends no protection header to an unprotected deployment', () => {
    for (const unset of [undefined, '']) {
      const webhook = buildWhatsAppSessionConfig(app, 'h'.repeat(64), unset).webhooks[0];
      expect(webhook).toBeDefined();
      expect(webhook && 'customHeaders' in webhook).toBe(false);
    }
  });
  it('delivers through the protection header when the deployment is protected', () => {
    const config = buildWhatsAppSessionConfig(app, 'h'.repeat(64), 'b'.repeat(32));
    expect(config.webhooks[0]?.customHeaders).toEqual([{ name: 'x-vercel-protection-bypass', value: 'b'.repeat(32) }]);
  });
  it('refuses a weak webhook secret or a malformed bypass before any session is made', () => {
    expect(() => buildWhatsAppSessionConfig(app, 'short', undefined)).toThrow('fresh webhook secret');
    expect(() => buildWhatsAppSessionConfig(app, 'h'.repeat(64), 'too-short')).toThrow('APP_WHATSAPP_WEBHOOK_BYPASS');
  });
  it('rejects foreign destinations and header injection', () => {
    expect(() => buildWhatsAppSessionConfig('https://other.invalid', 'h'.repeat(64), 'b'.repeat(32))).toThrow('own application address');
    expect(() => buildWhatsAppSessionConfig(app, 'h'.repeat(64), 'b'.repeat(32) + '\r\nExtra:value')).toThrow('APP_WHATSAPP_WEBHOOK_BYPASS');
  });
});
