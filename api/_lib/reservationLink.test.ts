import { describe, it, expect } from 'vitest';
import { permitsReservationSms, permitsReservationWhatsApp, reservationLinkPathEnabled, reservationLinkFor } from '../../src/lib/isolation/reservationLink';
import { apiPathEnabled } from '../../src/lib/isolation/policy';
import { smsConfig, smsRequest, smsAccepted, sendSms, SmsError } from './sms';
import { newCode, sha256, codeChannel, codeRequired, linkChannel } from '../reservation-link';
import { whatsappConfig, whatsappRequest, sendWhatsAppTemplate, WhatsAppTemplateError } from './whatsappTemplates';
import { guardMetaMutations } from './meta/transport';

const env = { APP_SMS_ENABLED: 'true', APP_SMS_PROVIDER: 'taqnyat', APP_SMS_API_KEY: 'k', APP_SMS_SENDER: 'Alkhoyool' };

describe('reservation link capability', () => {
  it('opens only its own route', () => {
    expect(reservationLinkPathEnabled('/api/reservation-link')).toBe(true);
    expect(apiPathEnabled('/api/reservation-link')).toBe(true);
    expect(reservationLinkPathEnabled('/api/reservation-link/x')).toBe(false);
  });
  it('allows one POST to the chosen provider only while SMS is on', () => {
    const taqnyat = new URL('https://api.taqnyat.sa/v1/messages');
    expect(permitsReservationSms(taqnyat, 'POST', true, 'taqnyat')).toBe(true);
    expect(permitsReservationSms(taqnyat, 'GET', true, 'taqnyat')).toBe(false);
    expect(permitsReservationSms(taqnyat, 'POST', false, 'taqnyat')).toBe(false);
    expect(permitsReservationSms(taqnyat, 'POST', true, 'unifonic')).toBe(false);
    expect(permitsReservationSms(new URL('https://api.taqnyat.sa/v1/messages?x=1'), 'POST', true, 'taqnyat')).toBe(false);
    expect(permitsReservationSms(new URL('https://api.taqnyat.sa/v1/other'), 'POST', true, 'taqnyat')).toBe(false);
    expect(permitsReservationSms(new URL('https://www.msegat.com/gw/sendsms.php'), 'POST', true, 'msegat')).toBe(true);
  });
});

describe('SMS', () => {
  it('needs every setting before it sends', () => {
    expect(smsConfig(env)).toEqual({ provider: 'taqnyat', apiKey: 'k', sender: 'Alkhoyool', username: undefined });
    expect(smsConfig({ ...env, APP_SMS_ENABLED: 'false' })).toBeNull();
    expect(smsConfig({ ...env, APP_SMS_PROVIDER: 'other' })).toBeNull();
    expect(smsConfig({ ...env, APP_SMS_PROVIDER: 'msegat' })).toBeNull();
  });
  it('keeps credentials out of the URL and refuses non-Saudi numbers', () => {
    for (const provider of ['taqnyat', 'unifonic', 'msegat'] as const) {
      const { url, init } = smsRequest({ provider, apiKey: 'secret', sender: 'S', username: 'u' }, '966551234567', 'نص');
      expect(url).not.toContain('secret');
      expect(init.method).toBe('POST');
      expect(String(init.body)).toContain('966551234567');
    }
    expect(() => smsRequest({ provider: 'taqnyat', apiKey: 'k', sender: 'S' }, '447700900000', 'x')).toThrow(SmsError);
  });
  it('reads each provider\'s success answer', () => {
    expect(smsAccepted('taqnyat', 201, { statusCode: 201 })).toBe(true);
    expect(smsAccepted('unifonic', 200, { success: 'false' })).toBe(false);
    expect(smsAccepted('msegat', 200, { code: '1' })).toBe(true);
    expect(smsAccepted('msegat', 500, { code: '1' })).toBe(false);
  });
  it('fails clearly when the provider refuses', async () => {
    const refuse = (async () => new Response(JSON.stringify({ success: false }), { status: 200 })) as typeof fetch;
    await expect(sendSms({ provider: 'unifonic', apiKey: 'k', sender: 'S' }, '966551234567', 'x', refuse)).rejects.toThrow('did not accept');
  });
});

describe('codes and hashes', () => {
  it('makes six-digit codes and SHA-256 hashes the database compares', async () => {
    for (let i = 0; i < 50; i++) expect(newCode()).toMatch(/^\d{6}$/);
    expect(await sha256('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});

describe('official WhatsApp templates', () => {
  const wa = { APP_WA_TEMPLATES_ENABLED: 'true', APP_WA_TOKEN: 't', APP_WA_PHONE_NUMBER_ID: '123456789012345', APP_WA_CODE_TEMPLATE: 'reservation_code' };
  it('allows only the configured number\'s messages edge', () => {
    const edge = new URL('https://graph.facebook.com/v26.0/123456789012345/messages');
    expect(permitsReservationWhatsApp(edge, 'POST', true, '123456789012345')).toBe(true);
    expect(permitsReservationWhatsApp(edge, 'POST', false, '123456789012345')).toBe(false);
    expect(permitsReservationWhatsApp(edge, 'POST', true, '999')).toBe(false);
    expect(permitsReservationWhatsApp(new URL('https://graph.facebook.com/v26.0/123456789012345/message_templates'), 'POST', true, '123456789012345')).toBe(false);
    expect(permitsReservationWhatsApp(new URL('https://graph.facebook.com/v26.0/act_1/campaigns'), 'POST', true, '123456789012345')).toBe(false);
  });
  it('sends the code as an authentication template with its copy-code button', () => {
    const { url, init } = whatsappRequest(whatsappConfig(wa)!, '966551234567', 'code', '482913');
    expect(url).toBe('https://graph.facebook.com/v26.0/123456789012345/messages');
    expect(url).not.toContain('t?');
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({ messaging_product: 'whatsapp', to: '966551234567', type: 'template', template: { name: 'reservation_code', language: { code: 'ar' } } });
    expect(body.template.components).toEqual([
      { type: 'body', parameters: [{ type: 'text', text: '482913' }] },
      { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: '482913' }] },
    ]);
    expect(() => whatsappRequest(whatsappConfig(wa)!, '966551234567', 'link', 'tok')).toThrow(WhatsAppTemplateError);
  });
  it('prefers WhatsApp, falls back to SMS, and needs every WhatsApp setting', () => {
    expect(whatsappConfig({ ...wa, APP_WA_CODE_TEMPLATE: 'Bad Name' })).toBeNull();
    expect(codeChannel(wa)).toBe('whatsapp');
    expect(codeChannel({ ...wa, ...env })).toBe('whatsapp');
    expect(codeChannel(env)).toBe('sms');
    expect(codeChannel({})).toBeNull();
    expect(linkChannel('link', wa)).toBeNull();
    expect(linkChannel('link', { ...wa, ...env })).toBe('sms');
    expect(linkChannel('link', { ...wa, APP_WA_LINK_TEMPLATE: 'reservation_link' })).toBe('whatsapp_api');
  });
  it('asks for a phone code only when the owner switches it on', () => {
    expect(codeRequired({})).toBe(false);
    expect(codeRequired(wa)).toBe(false);
    expect(codeRequired({ APP_RESERVATION_CODE: 'required' })).toBe(true);
    expect(codeRequired({ APP_RESERVATION_CODE: 'off' })).toBe(false);
  });
  it('reports a refused message', async () => {
    const refuse = (async () => new Response(JSON.stringify({ error: { message: 'Template not approved' } }), { status: 400 })) as typeof fetch;
    await expect(sendWhatsAppTemplate(whatsappConfig(wa)!, '966551234567', 'code', '1', refuse)).rejects.toThrow('Template not approved');
    const accept = (async () => new Response(JSON.stringify({ messages: [{ id: 'wamid.1' }] }), { status: 200 })) as typeof fetch;
    expect(await sendWhatsAppTemplate(whatsappConfig(wa)!, '966551234567', 'code', '1', accept)).toBe('wamid.1');
  });
});

describe('the Meta advertising guard', () => {
  it('lets the reservation template through and still blocks every other Meta change', async () => {
    const before = { ...process.env };
    Object.assign(process.env, { APP_WA_TEMPLATES_ENABLED: 'true', APP_WA_PHONE_NUMBER_ID: '123456789012345', APP_ORIGIN: 'https://app.example' });
    try {
      const guarded = guardMetaMutations((async () => new Response('{}')) as typeof fetch);
      await expect(guarded('https://graph.facebook.com/v26.0/123456789012345/messages', { method: 'POST', body: '{}' })).resolves.toBeInstanceOf(Response);
      await expect(guarded('https://graph.facebook.com/v26.0/act_1/campaigns', { method: 'POST', body: '{}' })).rejects.toThrow('not activated');
      process.env.APP_WA_TEMPLATES_ENABLED = 'false';
      await expect(guarded('https://graph.facebook.com/v26.0/123456789012345/messages', { method: 'POST', body: '{}' })).rejects.toThrow('not activated');
    } finally { process.env = before; }
  });
});

describe('the customer address', () => {
  it('links to this deployment\'s own address, which the WhatsApp templates point to', () => {
    expect(reservationLinkFor('abc')).toBe('https://app.invalid/r/abc');
  });
  it('refuses to build a link without one', () => {
    expect(() => reservationLinkFor('abc', null)).toThrow('APP_ORIGIN');
  });
});
