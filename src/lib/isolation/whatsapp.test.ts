import { describe, expect, it, vi } from 'vitest';
import { whatsapp } from '../../../config/runtimeBindings';
import { permitsWhatsAppPairing, whatsappPathEnabled } from './whatsapp';
import { guardedFetch } from './network';

const origin = 'https://alkhoyool-34-18-30-200.sslip.io';
describe('reviewed Alkhoyool pairing capability', () => {
  it('opens only the administrator session handler', () => {
    expect(whatsappPathEnabled('/api/whatsapp/session')).toBe(true);
    for (const path of ['/api/webhook/waha', '/api/whatsapp/ai-send', '/api/haberchat/send-message', '/api/cron/whatsapp']) {
      expect(whatsappPathEnabled(path)).toBe(false);
    }
    expect(whatsappPathEnabled('/api/whatsapp/session', { ...whatsapp, pairingEnabled: false })).toBe(false);
    expect(whatsappPathEnabled('/api/whatsapp/session', { ...whatsapp, supabaseProjectRef: 'foreign' })).toBe(false);
  });
  it('allows the exact owned lifecycle and pairing paths', () => {
    for (const [method, path] of [
      ['GET', '/sessions'], ['POST', '/sessions'], ['GET', '/sessions/alkhoyool_sales'],
      ['PUT', '/sessions/alkhoyool_sales'], ['POST', '/sessions/alkhoyool_sales/start'],
      ['POST', '/sessions/alkhoyool_sales/restart'], ['POST', '/sessions/alkhoyool_sales/stop'],
      ['GET', '/alkhoyool_sales/auth/qr'], ['POST', '/alkhoyool_sales/auth/request-code'],
      ['GET', '/alkhoyool_sales/auth/qr?format=image'], ['GET', '/alkhoyool_sales/auth/qr?format=raw'],
      ['GET', '/sessions?all=true'],
    ]) expect(permitsWhatsAppPairing(new URL(origin + '/waha/api' + path), method)).toBe(true);
  });
  it('denies sending, deletion, other sessions, origins and credential tricks', () => {
    for (const [method, url] of [
      ['POST', origin + '/waha/api/sendText'], ['DELETE', origin + '/waha/api/sessions/alkhoyool_sales'],
      ['POST', origin + '/waha/api/sessions/alkhoyool_sales/logout'],
      ['GET', origin + '/waha/api/sessions/alkhoyool_other'],
      ['GET', 'https://foreign.example/waha/api/sessions'],
      ['GET', origin + '/waha/api/sessions?key=anything'],
      ['GET', origin + '/waha/api/alkhoyool_sales/auth/qr?format=image&key=anything'],
      ['GET', origin.replace('https://', 'https://user:password@') + '/waha/api/sessions'],
    ]) expect(permitsWhatsAppPairing(new URL(url), method)).toBe(false);
  });
  it('permits exact egress without enabling generic HTTP or redirects', async () => {
    const transport = vi.fn(async () => new Response('ok'));
    const fetch = guardedFetch(transport, 'https://alkhoyool.example', permitsWhatsAppPairing);
    await fetch(origin + '/waha/api/sessions');
    expect(transport).toHaveBeenCalledWith(origin + '/waha/api/sessions', { redirect: 'manual' });
    await expect(fetch(origin + '/waha/api/sendText', { method: 'POST' })).rejects.toThrow('disabled');
  });
});
