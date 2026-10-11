import { describe, expect, it, vi } from 'vitest';
import { whatsapp } from '../../../config/runtimeBindings';
import { permitsWhatsAppPairing, whatsappPathEnabled } from './whatsapp';
import { guardedFetch } from './network';

const origin = 'https://alkhoyool-34-18-30-200.sslip.io';
const paused = { ...whatsapp, inboundEnabled: false, sendingEnabled: false, mediaSendingEnabled: false };
const textOnly = { ...whatsapp, mediaSendingEnabled: false };
describe('reviewed Alkhoyool pairing and messaging capability', () => {
  it('opens the session handler, and messaging routes only once activated', () => {
    expect(whatsappPathEnabled('/api/whatsapp/session')).toBe(true);
    for (const path of ['/api/webhook/waha', '/api/haberchat/messages', '/api/haberchat/chats/966500000001%40c.us', '/api/haberchat/files/wf_alkhoyool_sales%2Fa.jpg',
      '/api/whatsapp/upload-url', '/api/haberchat/files']) {
      expect(whatsappPathEnabled(path)).toBe(true);
      expect(whatsappPathEnabled(path, paused)).toBe(false);
    }
    expect(whatsappPathEnabled('/api/haberchat/messages', { ...whatsapp, sendingEnabled: false })).toBe(false);
    expect(whatsappPathEnabled('/api/webhook/waha', { ...whatsapp, inboundEnabled: false })).toBe(false);
    for (const path of ['/api/whatsapp/upload-url', '/api/haberchat/files']) {
      expect(whatsappPathEnabled(path, textOnly)).toBe(false);
      expect(whatsappPathEnabled(path, { ...whatsapp, sendingEnabled: false })).toBe(false);
    }
    for (const path of ['/api/whatsapp/ai-send', '/api/haberchat/send-message', '/api/haberchat/scheduled', '/api/whatsapp/send-media-batch',
      '/api/haberchat/chats', '/api/haberchat/chats/a/b', '/api/cron/whatsapp']) {
      expect(whatsappPathEnabled(path)).toBe(false);
    }
    expect(whatsappPathEnabled('/api/webhook/waha', { ...whatsapp, pairingEnabled: false })).toBe(false);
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
  it('allows text and media sends and inbound lookups for the own session once activated', () => {
    for (const [method, path] of [
      ['POST', '/sendText'], ['POST', '/sendImage'], ['POST', '/sendFile'], ['POST', '/sendVideo'], ['POST', '/sendVoice'], ['GET', '/alkhoyool_sales/lids/123%40lid'], ['GET', '/alkhoyool_sales/groups/120363%40g.us'],
      ['GET', '/files/alkhoyool_sales/3EB0.jpeg'],
    ]) {
      const url = new URL(origin + '/waha/api' + path);
      expect(permitsWhatsAppPairing(url, method)).toBe(true);
      expect(permitsWhatsAppPairing(url, method, paused)).toBe(false);
    }
  });
  it('keeps media sends behind their own flag', () => {
    expect(permitsWhatsAppPairing(new URL(origin + '/waha/api/sendImage'), 'POST', textOnly)).toBe(false);
    expect(permitsWhatsAppPairing(new URL(origin + '/waha/api/sendText'), 'POST', textOnly)).toBe(true);
  });
  it('denies other send routes, deletion, other sessions, origins and credential tricks', () => {
    for (const [method, url] of [
      ['POST', origin + '/waha/api/sendLocation'], ['POST', origin + '/waha/api/sendLinkPreview'], ['GET', origin + '/waha/api/sendImage'], ['GET', origin + '/waha/api/sendText'],
      ['POST', origin + '/waha/api/sendText?session=alkhoyool_sales'],
      ['GET', origin + '/waha/api/files/alkhoyool_other/a.jpeg'], ['GET', origin + '/waha/api/alkhoyool_other/lids/1%40lid'],
      ['GET', origin + '/waha/api/alkhoyool_sales/chats/966500000001%40c.us/messages'],
      ['DELETE', origin + '/waha/api/sessions/alkhoyool_sales'],
      ['POST', origin + '/waha/api/sessions/alkhoyool_sales/logout'],
      ['GET', origin + '/waha/api/sessions/alkhoyool_other'],
      ['GET', 'https://foreign.example/waha/api/sessions'],
      ['GET', origin + '/waha/api/sessions?key=anything'],
      ['GET', origin + '/waha/api/alkhoyool_sales/auth/qr?format=image&key=anything'],
      ['GET', origin.replace('https://', 'https://user:password@') + '/waha/api/sessions'],
    ]) expect(permitsWhatsAppPairing(new URL(url), method)).toBe(false);
  });
  it('a second reviewed line gets the same routes; unlisted sessions stay denied', () => {
    const two = { ...whatsapp, approvedSessions: ['alkhoyool_sales', 'alkhoyool_rep_ahmed'] };
    for (const [method, path] of [
      ['GET', '/sessions/alkhoyool_rep_ahmed'], ['PUT', '/sessions/alkhoyool_rep_ahmed'], ['POST', '/sessions/alkhoyool_rep_ahmed/start'],
      ['POST', '/sessions/alkhoyool_rep_ahmed/restart'], ['POST', '/sessions/alkhoyool_rep_ahmed/stop'], ['GET', '/alkhoyool_rep_ahmed/auth/qr'],
      ['POST', '/alkhoyool_rep_ahmed/auth/request-code'], ['GET', '/alkhoyool_rep_ahmed/lids/1%40lid'], ['GET', '/files/alkhoyool_rep_ahmed/3EB0.jpeg'],
    ]) expect(permitsWhatsAppPairing(new URL(origin + '/waha/api' + path), method, two), `${method} ${path}`).toBe(true);
    for (const [method, path] of [['GET', '/sessions/alkhoyool_other'], ['POST', '/alkhoyool_other/auth/request-code'], ['DELETE', '/sessions/alkhoyool_rep_ahmed'],
      ['POST', '/sessions/alkhoyool_rep_ahmed/logout'], ['GET', '/files/alkhoyool_other/a.jpeg']])
      expect(permitsWhatsAppPairing(new URL(origin + '/waha/api' + path), method, two), `${method} ${path}`).toBe(false);
    expect(permitsWhatsAppPairing(new URL(origin + '/waha/api/sessions/alkhoyool_rep_ahmed'), 'GET', { ...two, approvedSessions: ['Not_valid'] })).toBe(false);
  });
  it('permits exact egress without enabling generic HTTP or redirects', async () => {
    const transport = vi.fn(async () => new Response('ok'));
    const fetch = guardedFetch(transport, 'https://alkhoyool.example', permitsWhatsAppPairing);
    await fetch(origin + '/waha/api/sessions');
    expect(transport).toHaveBeenCalledWith(origin + '/waha/api/sessions', { redirect: 'manual' });
    await expect(fetch(origin + '/waha/api/sendLocation', { method: 'POST' })).rejects.toThrow('disabled');
  });
});
