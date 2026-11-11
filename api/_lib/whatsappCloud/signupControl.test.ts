import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLOUD_SIGNUP_CONTROL_PATH, permitsWhatsAppCloudSignup, whatsappCloudCapability } from '../../../src/lib/isolation/whatsappCloud';
import { exchangeCloudSignupCode } from './signupControl';

const input = { code: 'one-time-code', waba_id: '1444133197851144', phone_number_id: '1417581324770534' };

beforeEach(() => {
  process.env.APP_PROJECT_REF = 'fakewhatsappcloud001';
  process.env.APP_WHATSAPP_CONTROL_URL = 'https://control.example.test';
  process.env.APP_WHATSAPP_LINE_SERVICE_KEY = 'test-control-signing-key';
  vi.useFakeTimers();
  vi.setSystemTime('2026-11-11T12:34:56.000Z');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete process.env.APP_WHATSAPP_CONTROL_URL;
  delete process.env.APP_WHATSAPP_LINE_SERVICE_KEY;
});

describe('control-plane sign-up exchange', () => {
  it('posts only the code and two Meta ids to the exact path with reverse-callback HMAC', async () => {
    const raw = vi.fn(async () => new Response(JSON.stringify({ access_token: 'returned-business-token' }), { status: 200 }));
    vi.stubGlobal('fetch', raw);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(exchangeCloudSignupCode(input, { ...whatsappCloudCapability, signupEnabled: true })).resolves.toBe('returned-business-token');
    expect(raw).toHaveBeenCalledTimes(1);
    const [url, init] = raw.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`https://control.example.test${CLOUD_SIGNUP_CONTROL_PATH}`);
    const body = JSON.stringify(input);
    expect(init).toMatchObject({ method: 'POST', body, redirect: 'manual' });
    const headers = init.headers as Record<string, string>;
    const timestamp = Math.floor(Date.now() / 1000).toString();
    expect(headers['x-wassel-timestamp']).toBe(timestamp);
    expect(headers['x-wassel-signature']).toBe(createHmac('sha256', 'test-control-signing-key').update(`${timestamp}.${body}`).digest('hex'));
    expect(headers).not.toHaveProperty('Authorization');
    expect(Object.keys(JSON.parse(body))).toEqual(['code', 'waba_id', 'phone_number_id']);
    for (const spy of [log, error]) expect(JSON.stringify(spy.mock.calls)).not.toContain('returned-business-token');
  });

  it('accepts a defensive data envelope without returning it to the caller', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: { access_token: 'wrapped-token' } }), { status: 200 })));
    await expect(exchangeCloudSignupCode(input, { ...whatsappCloudCapability, signupEnabled: true })).resolves.toBe('wrapped-token');
  });

  it('fails closed before transport while sign-up is off', async () => {
    const raw = vi.fn();
    vi.stubGlobal('fetch', raw);
    const url = new URL(`https://control.example.test${CLOUD_SIGNUP_CONTROL_PATH}`);
    expect(permitsWhatsAppCloudSignup(url, 'POST', whatsappCloudCapability)).toBe(false);
    expect(whatsappCloudCapability.signupEnabled).toBe(false);
    await expect(exchangeCloudSignupCode(input)).rejects.toThrow('External network actions are disabled');
    expect(raw).not.toHaveBeenCalled();
  });

  it.each([
    [false, 'not-json'],
    [false, '{}'],
    [true, '{'],
  ])('does not expose transport details or a token on failure (ok=%s)', async (ok, body) => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { status: ok ? 200 : 502 })));
    await expect(exchangeCloudSignupCode(input, { ...whatsappCloudCapability, signupEnabled: true })).rejects.toThrow(/could not be exchanged|returned no business token/);
  });
});
