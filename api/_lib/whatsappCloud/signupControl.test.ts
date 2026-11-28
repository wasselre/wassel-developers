import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLOUD_SIGNUP_CONTROL_PATH, cloudSignupControlOrigin, permitsWhatsAppCloudSignup, permitsWhatsAppCloudSignupHealth, whatsappCloudCapability } from '../../../src/lib/isolation/whatsappCloud';
import { checkCloudSignupHealth, exchangeCloudSignupCode } from './signupControl';
// @ts-expect-error The control service is plain ESM without types; this is its contract test.
import { handleCloudSignup } from '../../../control/supabase/functions/cloud-signup/exchange.mjs';

const input = { code: 'one-time-code', waba_id: '1444133197851144', phone_number_id: '1417581324770534' };

beforeEach(() => {
  process.env.APP_PROJECT_REF = 'fakewhatsappcloud001';
  process.env.APP_WHATSAPP_CONTROL_URL = 'https://control.example.test';
  process.env.APP_WHATSAPP_LINE_SERVICE_KEY = 'test-control-signing-key';
  process.env.APP_ORIGIN = 'https://wd-fake1.example.test';
  vi.useFakeTimers();
  vi.setSystemTime('2026-11-11T12:34:56.000Z');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete process.env.APP_WHATSAPP_CONTROL_URL;
  delete process.env.APP_WHATSAPP_LINE_SERVICE_KEY;
  delete process.env.APP_ORIGIN;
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
    // A hung exchange must end as a failure the person can retry, not stall the whole sign-up request.
    expect(init.signal).toBeInstanceOf(AbortSignal);
    const headers = init.headers as Record<string, string>;
    const timestamp = Math.floor(Date.now() / 1000).toString();
    expect(headers['x-wassel-timestamp']).toBe(timestamp);
    expect(headers['x-wassel-signature']).toBe(createHmac('sha256', 'test-control-signing-key').update(`${timestamp}.${body}`).digest('hex'));
    expect(headers['x-wassel-company']).toBe('https://wd-fake1.example.test');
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
    const off = { ...whatsappCloudCapability, signupEnabled: false };
    const url = new URL(`https://control.example.test${CLOUD_SIGNUP_CONTROL_PATH}`);
    expect(permitsWhatsAppCloudSignup(url, 'POST', off)).toBe(false);
    await expect(exchangeCloudSignupCode(input, off)).rejects.toThrow('External network actions are disabled');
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

describe('the control base address', () => {
  it('accepts an origin or an origin with a short path prefix, nothing else', () => {
    expect(cloudSignupControlOrigin('https://control.example.test')).toBe('https://control.example.test');
    expect(cloudSignupControlOrigin('https://fakecontrol1.example.test/functions')).toBe('https://fakecontrol1.example.test/functions');
    for (const bad of ['http://control.example.test', 'https://u:p@control.example.test', 'https://control.example.test/functions/', 'https://control.example.test/?a=1', 'https://control.example.test/#x', 'https://control.example.test/Functions']) {
      expect(cloudSignupControlOrigin(bad)).toBeNull();
    }
  });

  it('permits exactly the base plus the exchange or health path', () => {
    process.env.APP_WHATSAPP_CONTROL_URL = 'https://fakecontrol1.example.test/functions';
    const on = { ...whatsappCloudCapability, signupEnabled: true };
    expect(permitsWhatsAppCloudSignup(new URL('https://fakecontrol1.example.test/functions/v1/cloud-signup/exchange'), 'POST', on)).toBe(true);
    expect(permitsWhatsAppCloudSignup(new URL('https://fakecontrol1.example.test/v1/cloud-signup/exchange'), 'POST', on)).toBe(false);
    expect(permitsWhatsAppCloudSignup(new URL('https://fakecontrol1.example.test/functions/v1/cloud-signup/exchange?x=1'), 'POST', on)).toBe(false);
    // Health works while sign-up is off, GET only.
    expect(permitsWhatsAppCloudSignupHealth(new URL('https://fakecontrol1.example.test/functions/v1/cloud-signup/health'), 'GET', whatsappCloudCapability)).toBe(true);
    expect(permitsWhatsAppCloudSignupHealth(new URL('https://fakecontrol1.example.test/functions/v1/cloud-signup/health'), 'POST', whatsappCloudCapability)).toBe(false);
    expect(permitsWhatsAppCloudSignupHealth(new URL('https://fakecontrol1.example.test/functions/v1/cloud-signup/exchange'), 'GET', whatsappCloudCapability)).toBe(false);
  });
});

describe('contract with the wd-control cloud-signup service', () => {
  function service(env: Record<string, string>, meta: () => Response) {
    const metaCalls: string[] = [];
    const deps = {
      env: (name: string) => env[name],
      now: () => Date.now(),
      resolveCompany: async (origin: string) => (origin === 'https://wd-fake1.example.test' ? { slug: 'fake-co', status: 'active' } : null),
      resolveSecret: async (name: string) => (name === 'line_service/fake-co' ? 'test-control-signing-key' : null),
      fetch: async (url: string) => { metaCalls.push(url); return meta(); },
      log: () => undefined,
    };
    // The company's real signer talks to the real handler; only Meta is faked.
    const transport = vi.fn(async (url: string | URL | Request, init?: RequestInit) => handleCloudSignup(new Request(String(url), init), deps));
    vi.stubGlobal('fetch', transport);
    return { metaCalls };
  }

  it('the token the company stores is what Meta answered; the service verifies the company signature', async () => {
    process.env.APP_WHATSAPP_CONTROL_URL = 'https://fakecontrol1.example.test/functions';
    const { metaCalls } = service({ CLOUD_SIGNUP_EXCHANGE_ENABLED: 'true', META_APP_ID: '1763285098117044', META_APP_SECRET: 'fake-app-secret' },
      () => new Response(JSON.stringify({ access_token: 'EAAfake-business-token', token_type: 'bearer' }), { status: 200 }));
    await expect(exchangeCloudSignupCode({ ...input, code: 'AQD-fake_one.time~code' }, { ...whatsappCloudCapability, signupEnabled: true })).resolves.toBe('EAAfake-business-token');
    expect(metaCalls).toHaveLength(1);
  });

  it('a company whose key does not match is refused before Meta', async () => {
    process.env.APP_WHATSAPP_CONTROL_URL = 'https://fakecontrol1.example.test/functions';
    process.env.APP_WHATSAPP_LINE_SERVICE_KEY = 'a-different-key';
    const { metaCalls } = service({ CLOUD_SIGNUP_EXCHANGE_ENABLED: 'true', META_APP_ID: '1763285098117044', META_APP_SECRET: 'fake-app-secret' }, () => new Response('{}'));
    await expect(exchangeCloudSignupCode({ ...input, code: 'AQD-fake_one.time~code' }, { ...whatsappCloudCapability, signupEnabled: true })).rejects.toThrow(/could not be exchanged/);
    expect(metaCalls).toHaveLength(0);
    await expect(checkCloudSignupHealth()).resolves.toEqual({ state: 'key_refused' });
  });

  it('health reports the switch and configuration while sign-up is off', async () => {
    process.env.APP_WHATSAPP_CONTROL_URL = 'https://fakecontrol1.example.test/functions';
    service({ META_APP_ID: '1763285098117044' }, () => new Response('{}'));
    await expect(checkCloudSignupHealth()).resolves.toEqual({ state: 'ok', exchange_enabled: false, meta_app_id: true, meta_app_secret: false });
  });

  it('health names missing settings without reading them out', async () => {
    delete process.env.APP_WHATSAPP_CONTROL_URL;
    delete process.env.APP_WHATSAPP_LINE_SERVICE_KEY;
    await expect(checkCloudSignupHealth()).resolves.toEqual({ state: 'not_configured', missing: ['APP_WHATSAPP_CONTROL_URL', 'APP_WHATSAPP_LINE_SERVICE_KEY'] });
  });

  it('an unreachable service is reported as such', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed'); }));
    await expect(checkCloudSignupHealth()).resolves.toEqual({ state: 'unreachable' });
  });
});
