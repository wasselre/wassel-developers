import { afterEach, describe, expect, it } from 'vitest';
import { lineServiceConfigured, lineServiceEndpoint, lineServiceOrigin, permitsWhatsAppLineService, whatsappLineServiceCapability as on, whatsappLineServicePathEnabled } from './whatsappLineService';

const order = '123e4567-e89b-42d3-a456-426614174000';
const origin = 'https://lines.example.com';
const path = `/v1/line-orders/${order}/code`;

afterEach(() => {
  delete process.env.APP_WHATSAPP_LINE_SERVICE_URL;
  delete process.env.APP_WHATSAPP_LINE_SERVICE_KEY;
});

describe('WhatsApp line-service capability', () => {
  it('opens only the order and callback routes under their own switches', () => {
    expect(whatsappLineServicePathEnabled('/api/whatsapp/line-order', on)).toBe(true);
    expect(whatsappLineServicePathEnabled('/api/whatsapp/line-order-callback', on)).toBe(true);
    expect(whatsappLineServicePathEnabled('/api/whatsapp/line-probe', on)).toBe(true);
    expect(whatsappLineServicePathEnabled('/api/whatsapp/line-probe', { ...on, probeEnabled: false })).toBe(false);
    expect(whatsappLineServicePathEnabled('/api/whatsapp/session', on)).toBe(false);
    expect(whatsappLineServicePathEnabled('/api/whatsapp/line-order', { ...on, orderingEnabled: false })).toBe(false);
    expect(whatsappLineServicePathEnabled('/api/whatsapp/line-order-callback', { ...on, callbackEnabled: false })).toBe(false);
  });

  it('accepts only a credential-free HTTPS origin', () => {
    expect(lineServiceOrigin('https://lines.example.com')).toBe(origin);
    expect(lineServiceOrigin('https://lines.example.com/')).toBe(origin);
    for (const value of ['http://lines.example.com', 'https://lines.example.com/path', 'https://u:p@lines.example.com', 'https://lines.example.com/?x=1', 'not a URL', '']) {
      expect(lineServiceOrigin(value)).toBeNull();
    }
  });

  it('builds only the four UUID line-order endpoints', () => {
    process.env.APP_WHATSAPP_LINE_SERVICE_URL = origin;
    for (const action of ['create', 'cancel', 'code', 'pin'] as const) {
      expect(lineServiceEndpoint(order, action)).toBe(`${origin}/v1/line-orders/${order}/${action}`);
    }
    expect(() => lineServiceEndpoint('another-order', 'code')).toThrow(/not configured/);
  });

  it('requires both server values and the egress switch at runtime', () => {
    expect(lineServiceConfigured()).toBe(false);
    process.env.APP_WHATSAPP_LINE_SERVICE_URL = origin;
    expect(lineServiceConfigured()).toBe(false);
    process.env.APP_WHATSAPP_LINE_SERVICE_KEY = 'synthetic-test-key';
    expect(lineServiceConfigured()).toBe(true);
  });

  it('permits one POST path on the configured origin and nothing else', () => {
    expect(permitsWhatsAppLineService(new URL(`${origin}${path}`), 'POST', origin, on)).toBe(true);
    for (const action of ['create', 'cancel', 'pin']) {
      expect(permitsWhatsAppLineService(new URL(`${origin}/v1/line-orders/${order}/${action}`), 'POST', origin, on)).toBe(true);
    }
    expect(permitsWhatsAppLineService(new URL(`${origin}${path}`), 'GET', origin, on)).toBe(false);
    expect(permitsWhatsAppLineService(new URL(`${origin}${path}`), 'POST', origin, { ...on, lineServiceEgressEnabled: false })).toBe(false);
    for (const url of [
      `https://other.example.com${path}`,
      `${origin}/v1/line-orders/not-a-uuid/code`,
      `${origin}/v1/line-orders/${order}/delete`,
      `${origin}${path}?x=1`,
      `${origin}${path}#fragment`,
      `https://u:p@lines.example.com${path}`,
    ]) expect(permitsWhatsAppLineService(new URL(url), 'POST', origin, on)).toBe(false);
    expect(permitsWhatsAppLineService(new URL(`${origin}${path}`), 'POST', null, on)).toBe(false);
  });
});
