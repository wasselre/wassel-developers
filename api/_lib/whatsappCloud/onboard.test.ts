import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({
  callerRpc: vi.fn(), serviceRpc: vi.fn(), exchange: vi.fn(), activate: vi.fn(), permit: vi.fn(async () => true),
}));
vi.mock('../supabaseServer.js', () => ({ getServiceSupabase: () => ({ rpc: f.serviceRpc }) }));
vi.mock('../networkIsolation.js', () => ({ permitsWhatsAppCloudLine: f.permit }));
vi.mock('./signupControl.js', () => ({ exchangeCloudSignupCode: f.exchange }));
vi.mock('./activation.js', () => ({ activateCloudLine: f.activate }));

import { GRAPH_VERSION, whatsappCloudCapability } from '../../../src/lib/isolation/whatsappCloud';
import { attachWalletCreditLine, onboardCloudLine } from './onboard';

const input = {
  code: 'one-time-code', waba_id: '1444133197851144', phone_number_id: '106540352242922', business_id: '123456789012345', event: 'FINISH',
};
const line = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', session_name: 'app_official_aaaaaaaaaaaa' };

beforeEach(() => {
  process.env.APP_PROJECT_REF = 'fakewhatsappcloud001';
  process.env.APP_ORIGIN = 'https://company.example.test';
  process.env.APP_WA_CLOUD_VERIFY_TOKEN = 'test-webhook-verify-token';
  f.callerRpc.mockReset().mockResolvedValue({ data: line, error: null });
  f.serviceRpc.mockReset().mockResolvedValue({ data: null, error: null });
  f.exchange.mockReset().mockResolvedValue('business-token');
  f.activate.mockReset().mockImplementation(async (_session: string, accept: (phone: string) => Promise<void>) => {
    await accept('+15551945085');
    return { session_name: line.session_name, inbound_enabled: true };
  });
  f.permit.mockClear();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete process.env.APP_ORIGIN;
  delete process.env.APP_WA_CLOUD_VERIFY_TOKEN;
});

function graphAnswer(status = 200, body: unknown = { success: true }) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  }));
  return calls;
}

describe('official-line subscribe and registration', () => {
  it('uses the documented success responses and exact subscribe/register bodies, with the PIN only in Vault and Meta', async () => {
    const calls = graphAnswer();
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const answer = await onboardCloudLine(input, { rpc: f.callerRpc });
    expect(answer).toEqual({ session_name: line.session_name, inbound_enabled: true });
    expect(calls).toHaveLength(2);
    expect(calls[0]?.url).toBe(`https://graph.facebook.com/${GRAPH_VERSION}/${input.waba_id}/subscribed_apps`);
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      override_callback_uri: 'https://company.example.test/api/webhook/whatsapp-cloud', verify_token: 'test-webhook-verify-token',
    });
    expect(calls[0]?.init.headers).toMatchObject({ Authorization: 'Bearer business-token' });
    expect(calls[1]?.url).toBe(`https://graph.facebook.com/${GRAPH_VERSION}/${input.phone_number_id}/register`);
    const register = JSON.parse(String(calls[1]?.init.body)) as { messaging_product: string; pin: string };
    expect(register.messaging_product).toBe('whatsapp');
    expect(register.pin).toMatch(/^[0-9]{6}$/);
    const pinStore = f.serviceRpc.mock.calls.find(([name]) => name === 'app_whatsapp_cloud_pin_store');
    expect(pinStore?.[1]).toEqual({ p_line: line.id, p_pin: register.pin });
    expect(JSON.stringify(answer)).not.toContain(register.pin);
    expect(JSON.stringify(answer)).not.toContain('business-token');
    for (const spy of [log, error]) expect(JSON.stringify(spy.mock.calls)).not.toContain(register.pin);
    expect(f.serviceRpc.mock.calls.filter(([name]) => name === 'app_whatsapp_cloud_signup_state').map(([, args]) => args.p_state)).toEqual(['subscribing', 'registering', 'verifying', 'active']);
    // Each Meta step has its own time limit, so a hang ends as a failure that can be retried at once.
    for (const call of calls) expect(call.init.signal).toBeInstanceOf(AbortSignal);
  });

  it('reuses the PIN an earlier attempt stored instead of making a new one', async () => {
    const calls = graphAnswer();
    f.serviceRpc.mockImplementation(async (name: string) => ({ data: name === 'app_whatsapp_cloud_pin_read' ? '654321' : null, error: null }));
    await onboardCloudLine(input, { rpc: f.callerRpc });
    const register = JSON.parse(String(calls[1]?.init.body)) as { pin: string };
    expect(register.pin).toBe('654321');
    expect(f.serviceRpc.mock.calls.some(([name]) => name === 'app_whatsapp_cloud_pin_store')).toBe(false);
  });

  it('refuses the coexistence finish event while coexistence is off, before preparing anything', async () => {
    expect(whatsappCloudCapability.coexistenceEnabled).toBe(false);
    const calls = graphAnswer();
    await expect(onboardCloudLine({ ...input, event: 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING' }, { rpc: f.callerRpc }))
      .rejects.toMatchObject({ status: 409, body: { code: 'NOT_ENABLED' } });
    expect(f.callerRpc).not.toHaveBeenCalled();
    expect(f.exchange).not.toHaveBeenCalled();
    expect(calls).toHaveLength(0);
  });

  it('skips registration for the documented coexistence finish event once coexistence is on', async () => {
    const before = whatsappCloudCapability.coexistenceEnabled;
    whatsappCloudCapability.coexistenceEnabled = true;
    try {
      const calls = graphAnswer();
      await onboardCloudLine({ ...input, event: 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING' }, { rpc: f.callerRpc });
      expect(calls).toHaveLength(1);
      expect(calls[0]?.url).toContain('/subscribed_apps');
      expect(f.callerRpc).toHaveBeenCalledWith('app_whatsapp_cloud_signup_begin', expect.objectContaining({ p_coexistence: true }));
      expect(f.serviceRpc.mock.calls.some(([name]) => name === 'app_whatsapp_cloud_pin_store')).toBe(false);
      expect(f.serviceRpc.mock.calls.filter(([name]) => name === 'app_whatsapp_cloud_signup_state').map(([, args]) => args.p_state)).toEqual(['subscribing', 'verifying', 'active']);
    } finally {
      whatsappCloudCapability.coexistenceEnabled = before;
    }
  });

  it('records Meta’s 133016 registration pause in Arabic and English', async () => {
    graphAnswer(400, { error: { message: 'Registration limit reached', code: 133016 } });
    await expect(onboardCloudLine(input, { rpc: f.callerRpc })).rejects.toMatchObject({ status: 502, body: { meta_code: 133016 } });
    const failed = f.serviceRpc.mock.calls.find(([name, args]) => name === 'app_whatsapp_cloud_signup_state' && args.p_state === 'failed');
    expect(failed?.[1].p_error).toMatchObject({ code: 133016 });
    expect(failed?.[1].p_error.en).toContain('72 hours');
    expect(failed?.[1].p_error.ar).toContain('72');
  });

  it('keeps route-1 credit-line attachment unavailable', () => {
    expect(() => attachWalletCreditLine()).toThrow(expect.objectContaining({ status: 409, body: { code: 'NOT_ENABLED' } }));
  });
});
