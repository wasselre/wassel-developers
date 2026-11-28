import { afterEach, describe, expect, it, vi } from 'vitest';

// The readiness check's signed GET leaves through the deployment's global fetch guard
// (networkIsolation.ts installs it on import), not only through its own permit. Install that
// guard over a fake transport, as every server route does, and send the real check through it.
const f = vi.hoisted(() => {
  process.env.APP_WHATSAPP_CONTROL_URL = 'https://fakecontrol1.example.test/functions';
  process.env.APP_WHATSAPP_LINE_SERVICE_KEY = 'test-control-signing-key';
  const transport = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify({
    ok: true, service: 'cloud-signup', graph_version: 'v27.0', exchange_enabled: false, meta_app_id: true, meta_app_secret: true, company_key: 'verified',
  }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
  globalThis.fetch = transport as unknown as typeof fetch;
  return { transport };
});

// Sign-up off for the exchange permit, whatever the shipped switch says.
vi.mock('../../../src/lib/isolation/whatsappCloud.js', async (original) => {
  const real = await original<typeof import('../../../src/lib/isolation/whatsappCloud.js')>();
  const off = { ...real.whatsappCloudCapability, signupEnabled: false };
  return { ...real, permitsWhatsAppCloudSignup: (url: URL, method: string) => real.permitsWhatsAppCloudSignup(url, method, off) };
});

import '../networkIsolation';
import { checkCloudSignupHealth } from '../whatsappCloud/signupControl';

const BASE = 'https://fakecontrol1.example.test/functions/v1/cloud-signup';

afterEach(() => { f.transport.mockClear(); });

describe('the readiness health GET through the global egress guard, with sign-up off', () => {
  it('reaches the exchange service with one signed GET to its health address', async () => {
    await expect(checkCloudSignupHealth()).resolves.toEqual({ state: 'ok', exchange_enabled: false, meta_app_id: true, meta_app_secret: true });
    expect(f.transport).toHaveBeenCalledTimes(1);
    const [url, init] = f.transport.mock.calls[0]!;
    expect(String(url)).toBe(`${BASE}/health`);
    expect(init).toMatchObject({ method: 'GET', redirect: 'manual' });
    expect((init?.headers as Record<string, string>)['x-wassel-company']).toBe('https://app.invalid');
  });

  it.each([
    ['POST', `${BASE}/exchange`],
    ['GET', `${BASE}/exchange`],
    ['POST', `${BASE}/health`],
    ['GET', `${BASE}/other`],
    ['GET', `${BASE}/health?x=1`],
    ['GET', 'https://other.example.test/functions/v1/cloud-signup/health'],
  ])('still refuses %s %s', async (method, url) => {
    await expect(fetch(url, { method })).rejects.toThrow('External network actions are disabled');
    expect(f.transport).not.toHaveBeenCalled();
  });
});

describe('the global guard refuses the health GET without a sound set-up', () => {
  afterEach(() => { vi.unstubAllEnvs(); });

  it('follows the configured base exactly: an origin-only control address reaches <origin>/v1/cloud-signup/health', async () => {
    vi.stubEnv('APP_WHATSAPP_CONTROL_URL', 'https://fakecontrol1.example.test');
    await expect(checkCloudSignupHealth()).resolves.toMatchObject({ state: 'ok' });
    expect(String(f.transport.mock.calls[0]![0])).toBe('https://fakecontrol1.example.test/v1/cloud-signup/health');
  });

  it.each([
    ['the control address is unset', { APP_WHATSAPP_CONTROL_URL: '' }, `${BASE}/health`],
    ['the control address is not HTTPS', { APP_WHATSAPP_CONTROL_URL: 'http://fakecontrol1.example.test/functions' }, 'http://fakecontrol1.example.test/functions/v1/cloud-signup/health'],
    ['the control address is not a URL', { APP_WHATSAPP_CONTROL_URL: 'not a url' }, `${BASE}/health`],
    ['the control address carries credentials', { APP_WHATSAPP_CONTROL_URL: 'https://user:secret@fakecontrol1.example.test/functions' }, 'https://user:secret@fakecontrol1.example.test/functions/v1/cloud-signup/health'],
    ['the request carries credentials', {}, 'https://user:secret@fakecontrol1.example.test/functions/v1/cloud-signup/health'],
    ['the deployment has no project ref', { APP_PROJECT_REF: '' }, `${BASE}/health`],
    ['the control address has no /functions but the request does', { APP_WHATSAPP_CONTROL_URL: 'https://fakecontrol1.example.test' }, `${BASE}/health`],
    ['the request leaves out the /functions the control address has', {}, 'https://fakecontrol1.example.test/v1/cloud-signup/health'],
  ])('when %s', async (_case, env: Record<string, string>, url) => {
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
    await expect(fetch(url, { method: 'GET' })).rejects.toThrow('External network actions are disabled');
    expect(f.transport).not.toHaveBeenCalled();
  });
});
