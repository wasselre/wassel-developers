import { describe, expect, it, vi } from 'vitest';
import { whatsapp } from './deployment';
import { gatewaySession, permitsWhatsAppPairing, whatsappPathEnabled } from './whatsapp';
import { guardedFetch } from './network';

const origin = 'https://gateway.invalid';
const paused = { ...whatsapp, inboundEnabled: false, sendingEnabled: false, mediaSendingEnabled: false };
const textOnly = { ...whatsapp, mediaSendingEnabled: false };
describe('reviewed pairing and messaging capability', () => {
  it('opens the session handler, and messaging routes only once activated', () => {
    expect(whatsappPathEnabled('/api/whatsapp/session')).toBe(true);
    for (const path of ['/api/webhook/waha', '/api/haberchat/devices', '/api/haberchat/messages', '/api/haberchat/chats/966500000001%40c.us', '/api/haberchat/files/wf_app_sales%2Fa.jpg',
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
    vi.stubEnv('APP_PROJECT_REF', '');
    expect(whatsappPathEnabled('/api/whatsapp/session')).toBe(false);
    expect(permitsWhatsAppPairing(new URL(origin + '/waha/api/sessions'), 'GET')).toBe(false);
    vi.unstubAllEnvs();
  });
  it('allows the exact owned lifecycle and pairing paths', () => {
    for (const [method, path] of [
      ['GET', '/sessions'], ['POST', '/sessions'], ['GET', '/sessions/app_sales'],
      ['PUT', '/sessions/app_sales'], ['POST', '/sessions/app_sales/start'],
      ['POST', '/sessions/app_sales/restart'], ['POST', '/sessions/app_sales/stop'],
      ['GET', '/app_sales/auth/qr'], ['POST', '/app_sales/auth/request-code'],
      ['GET', '/app_sales/auth/qr?format=image'], ['GET', '/app_sales/auth/qr?format=raw'],
      ['GET', '/sessions?all=true'],
    ]) expect(permitsWhatsAppPairing(new URL(origin + '/waha/api' + path), method)).toBe(true);
  });
  it('allows text and media sends and inbound lookups for the own session once activated', () => {
    for (const [method, path] of [
      ['POST', '/sendText'], ['POST', '/sendImage'], ['POST', '/sendFile'], ['POST', '/sendVideo'], ['POST', '/sendVoice'], ['GET', '/app_sales/lids/123%40lid'], ['GET', '/app_sales/groups/120363%40g.us'],
      ['GET', '/files/app_sales/3EB0.jpeg'],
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
  it('denies other send routes, deletion, malformed sessions, origins and credential tricks', () => {
    for (const [method, url] of [
      ['POST', origin + '/waha/api/sendLocation'], ['POST', origin + '/waha/api/sendLinkPreview'], ['GET', origin + '/waha/api/sendImage'], ['GET', origin + '/waha/api/sendText'],
      ['POST', origin + '/waha/api/sendText?session=app_sales'],
      ['GET', origin + '/waha/api/files/other/a.jpeg'], ['GET', origin + '/waha/api/App_Other/lids/1%40lid'],
      ['GET', origin + '/waha/api/app_sales/chats/966500000001%40c.us/messages'],
      ['DELETE', origin + '/waha/api/sessions/app_sales'],
      ['POST', origin + '/waha/api/sessions/app_sales/logout'],
      ['GET', origin + '/waha/api/sessions/app_../other'],
      ['GET', 'https://foreign.example/waha/api/sessions'],
      ['GET', origin + '/waha/api/sessions?key=anything'],
      ['GET', origin + '/waha/api/app_sales/auth/qr?format=image&key=anything'],
      ['GET', origin.replace('https://', 'https://user:password@') + '/waha/api/sessions'],
    ]) expect(permitsWhatsAppPairing(new URL(url), method)).toBe(false);
  });
  it('names the line a route is for, so the registry can answer for it', () => {
    for (const path of ['/sessions/app_rep_ahmed', '/sessions/app_rep_ahmed/start', '/app_rep_ahmed/auth/qr', '/app_rep_ahmed/lids/1%40lid', '/files/app_rep_ahmed/3EB0.jpeg'])
      expect(gatewaySession(new URL(origin + '/waha/api' + path)), path).toBe('app_rep_ahmed');
    for (const path of ['/sessions', '/sendText']) expect(gatewaySession(new URL(origin + '/waha/api' + path)), path).toBeNull();
  });
  it('gives every well-formed line the same routes and no others; the registry decides which lines exist', () => {
    for (const [method, path] of [
      ['GET', '/sessions/app_rep_ahmed'], ['PUT', '/sessions/app_rep_ahmed'], ['POST', '/sessions/app_rep_ahmed/start'],
      ['POST', '/sessions/app_rep_ahmed/restart'], ['POST', '/sessions/app_rep_ahmed/stop'], ['GET', '/app_rep_ahmed/auth/qr'],
      ['POST', '/app_rep_ahmed/auth/request-code'], ['GET', '/app_rep_ahmed/lids/1%40lid'], ['GET', '/files/app_rep_ahmed/3EB0.jpeg'],
    ]) expect(permitsWhatsAppPairing(new URL(origin + '/waha/api' + path), method), `${method} ${path}`).toBe(true);
    for (const [method, path] of [['DELETE', '/sessions/app_rep_ahmed'], ['POST', '/sessions/app_rep_ahmed/logout']])
      expect(permitsWhatsAppPairing(new URL(origin + '/waha/api' + path), method), `${method} ${path}`).toBe(false);
  });
  it('reaches no gateway but this deployment\'s own', () => {
    vi.stubEnv('WAHA_PROXY_URL', 'https://another-gateway.invalid');
    expect(permitsWhatsAppPairing(new URL(origin + '/waha/api/sessions'), 'GET')).toBe(false);
    vi.stubEnv('WAHA_PROXY_URL', '');
    expect(permitsWhatsAppPairing(new URL(origin + '/waha/api/sessions'), 'GET')).toBe(false);
    vi.unstubAllEnvs();
  });
  it('permits exact egress without enabling generic HTTP or redirects', async () => {
    const transport = vi.fn(async () => new Response('ok'));
    const fetch = guardedFetch(transport, 'https://app.example', permitsWhatsAppPairing);
    await fetch(origin + '/waha/api/sessions');
    expect(transport).toHaveBeenCalledWith(origin + '/waha/api/sessions', { redirect: 'manual' });
    await expect(fetch(origin + '/waha/api/sendLocation', { method: 'POST' })).rejects.toThrow('disabled');
  });
});
