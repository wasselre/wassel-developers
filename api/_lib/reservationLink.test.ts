import { describe, it, expect } from 'vitest';
import { permitsReservationSms, reservationLinkPathEnabled } from '../../src/lib/isolation/reservationLink';
import { apiPathEnabled } from '../../src/lib/isolation/policy';
import { smsConfig, smsRequest, smsAccepted, sendSms, SmsError } from './sms';
import { newCode, sha256 } from '../reservation-link';

const env = { ALKHOYOOL_SMS_ENABLED: 'true', ALKHOYOOL_SMS_PROVIDER: 'taqnyat', ALKHOYOOL_SMS_API_KEY: 'k', ALKHOYOOL_SMS_SENDER: 'Alkhoyool' };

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
    expect(smsConfig({ ...env, ALKHOYOOL_SMS_ENABLED: 'false' })).toBeNull();
    expect(smsConfig({ ...env, ALKHOYOOL_SMS_PROVIDER: 'other' })).toBeNull();
    expect(smsConfig({ ...env, ALKHOYOOL_SMS_PROVIDER: 'msegat' })).toBeNull();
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
