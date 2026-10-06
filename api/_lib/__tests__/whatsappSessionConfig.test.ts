import { describe, expect, it } from 'vitest';
import { buildWhatsAppSessionConfig } from '../whatsappSessionConfig';
const app = 'https://alkhoyool-os-wassel1.vercel.app';
describe('Protected Alkhoyool webhook configuration', () => {
  it('signs events and delivers through the existing protection header, without putting keys in URLs', () => {
    const config = buildWhatsAppSessionConfig(app, 'h'.repeat(64), 'b'.repeat(32));
    expect(config.webhooks[0]?.url).toBe(app + '/api/webhook/waha');
    expect(config.webhooks[0]?.customHeaders).toEqual([{ name: 'x-vercel-protection-bypass', value: 'b'.repeat(32) }]);
    expect(config.webhooks[0]?.hmac.key).toBe('h'.repeat(64));
    expect(config.webhooks[0]?.events).toContain('message.any');
    expect(config.webhooks[0]?.retries.attempts).toBe(6);
  });
  it('fails before creating a silently unreachable webhook', () => {
    expect(() => buildWhatsAppSessionConfig(app, 'h'.repeat(64), undefined)).toThrow('server-side webhook access');
    expect(() => buildWhatsAppSessionConfig(app, 'short', 'b'.repeat(32))).toThrow('fresh webhook secret');
  });
  it('rejects foreign destinations and header injection', () => {
    expect(() => buildWhatsAppSessionConfig('https://other.invalid', 'h'.repeat(64), 'b'.repeat(32))).toThrow('reviewed Alkhoyool');
    expect(() => buildWhatsAppSessionConfig(app, 'h'.repeat(64), 'b'.repeat(32) + '\r\nExtra:value')).toThrow('server-side webhook access');
  });
});
