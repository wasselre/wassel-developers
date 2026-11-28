import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  GRAPH_VERSION, META_SDK_URL, permitsWhatsAppCloudSdk, whatsappCloudCapability, withWhatsAppCloudSdk, type CloudBinding,
} from '@/lib/isolation/whatsappCloud';
import { fromFacebook, launchWhatsAppCloudSignup, type CloudSignupEvent } from './signup';

const enabled: CloudBinding = { ...whatsappCloudCapability, signupEnabled: true };
const disabled: CloudBinding = { ...whatsappCloudCapability, signupEnabled: false };
const ids = { waba_id: '1444133197851144', phone_number_id: '1417581324770534', business_id: '123456789012345' };
const scripts: Array<Record<string, unknown>> = [];
let listeners: Set<(event: MessageEvent) => void>;
let fb: { init: ReturnType<typeof vi.fn>; login: ReturnType<typeof vi.fn> };

beforeEach(() => {
  vi.useFakeTimers();
  scripts.length = 0;
  listeners = new Set();
  fb = { init: vi.fn(), login: vi.fn() };
  vi.stubGlobal('window', {
    FB: undefined,
    fbAsyncInit: undefined,
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    addEventListener: (type: string, listener: (event: MessageEvent) => void) => { if (type === 'message') listeners.add(listener); },
    removeEventListener: (type: string, listener: (event: MessageEvent) => void) => { if (type === 'message') listeners.delete(listener); },
    localStorage: { setItem: vi.fn() },
    sessionStorage: { setItem: vi.fn() },
  });
  vi.stubGlobal('document', {
    createElement: (tag: string) => {
      expect(tag).toBe('script');
      return { dataset: {} } as Record<string, unknown>;
    },
    head: { appendChild: (script: Record<string, unknown>) => { scripts.push(script); } },
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function message(event: CloudSignupEvent, origin = 'https://www.facebook.com', data: unknown = ids, type = 'WA_EMBEDDED_SIGNUP') {
  const payload = JSON.stringify({ type, event, data });
  for (const listener of listeners) listener({ origin, data: payload } as MessageEvent);
}

async function start(binding: CloudBinding = enabled, coexistence = false) {
  const promise = launchWhatsAppCloudSignup({ appId: '123456789012345', configId: '987654321098765', coexistence, binding });
  if (scripts.length > 0) {
    window.FB = fb;
    window.fbAsyncInit?.();
  }
  await vi.advanceTimersByTimeAsync(0);
  return promise;
}

function loginCallback(code = 'one-time-code') {
  const callback = fb.login.mock.calls[0]?.[0] as ((response: unknown) => void) | undefined;
  expect(callback).toBeTypeOf('function');
  callback?.({ authResponse: { code } });
}

describe('Meta embedded sign-up SDK', () => {
  it('does nothing at import, and never loads the SDK while the switch is off', async () => {
    expect(scripts).toEqual([]);
    await expect(launchWhatsAppCloudSignup({ appId: '123456789012345', configId: '987654321098765', binding: disabled })).rejects.toThrow('switched off');
    expect(scripts).toEqual([]);
    expect(fb.init).not.toHaveBeenCalled();
    expect(fb.login).not.toHaveBeenCalled();
  });

  it('loads only the exact documented URL and initializes Graph v27.0 on request', async () => {
    const promise = start();
    await vi.advanceTimersByTimeAsync(0);
    expect(scripts).toHaveLength(1);
    expect(scripts[0]).toMatchObject({ src: META_SDK_URL, async: true, defer: true, crossOrigin: 'anonymous' });
    expect(META_SDK_URL).toBe('https://connect.facebook.net/en_US/sdk.js');
    expect(fb.init).toHaveBeenCalledWith({ appId: '123456789012345', autoLogAppEvents: true, xfbml: true, version: GRAPH_VERSION });
    expect(GRAPH_VERSION).toBe('v27.0');
    expect(fb.login.mock.calls[0]?.[1]).toEqual({
      config_id: '987654321098765', response_type: 'code', override_default_response_type: true, extras: { setup: {} },
    });
    message('CANCEL');
    await expect(promise).resolves.toMatchObject({ event: 'CANCEL', code: null });
  });

  it.each<CloudSignupEvent>(['FINISH', 'FINISH_ONLY_WABA', 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING', 'FINISH_GRANT_ONLY_API_ACCESS', 'CANCEL', 'ERROR'])('handles %s and returns the session without retaining the code', async (event) => {
    const setItem = vi.spyOn(window.localStorage, 'setItem');
    const sessionSet = vi.spyOn(window.sessionStorage, 'setItem');
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const promise = start();
    await vi.advanceTimersByTimeAsync(0);
    message(event, 'https://www.facebook.com', event === 'FINISH_ONLY_WABA' ? { waba_id: ids.waba_id, business_id: ids.business_id } : ids);
    if (event !== 'CANCEL' && event !== 'ERROR') loginCallback();
    const result = await promise;
    expect(result.event).toBe(event);
    if (event !== 'CANCEL' && event !== 'ERROR') expect(result).toMatchObject({ code: 'one-time-code', event });
    expect(setItem).not.toHaveBeenCalled();
    expect(sessionSet).not.toHaveBeenCalled();
    expect(JSON.stringify(log.mock.calls)).not.toContain('one-time-code');
    expect(listeners.size).toBe(0);
  });

  it('adds coexistence only when both the capability and the person choose it', async () => {
    const off = start(enabled, false);
    await vi.advanceTimersByTimeAsync(0);
    expect(fb.login.mock.calls[0]?.[1].extras).toEqual({ setup: {} });
    message('CANCEL');
    await off;

    const chosenButDisabled = start({ ...enabled, coexistenceEnabled: false }, true);
    await vi.advanceTimersByTimeAsync(0);
    expect(fb.login.mock.calls[1]?.[1].extras).toEqual({ setup: {} });
    message('CANCEL');
    await chosenButDisabled;

    const chosen = start({ ...enabled, coexistenceEnabled: true }, true);
    await vi.advanceTimersByTimeAsync(0);
    expect(fb.login.mock.calls[2]?.[1].extras).toEqual({ setup: {}, featureType: 'whatsapp_business_app_onboarding' });
    message('CANCEL');
    await chosen;
  });

  it('ignores other origins, event types and non-string data', async () => {
    const promise = start();
    await vi.advanceTimersByTimeAsync(0);
    for (const listener of listeners) listener({ origin: 'https://example.test', data: JSON.stringify({ type: 'WA_EMBEDDED_SIGNUP', event: 'FINISH', data: ids }) } as MessageEvent);
    // Look-alike origins carrying other ids: accepting any of them would settle with the wrong account.
    for (const origin of ['https://evilfacebook.com', 'http://www.facebook.com', 'https://facebook.com.evil.test', 'null']) {
      message('FINISH', origin, { ...ids, waba_id: '99999999999' });
    }
    message('FINISH', 'https://www.facebook.com', ids, 'OTHER_EVENT');
    for (const listener of listeners) listener({ origin: 'https://www.facebook.com', data: { type: 'WA_EMBEDDED_SIGNUP', event: 'FINISH' } } as unknown as MessageEvent);
    loginCallback();
    message('FINISH');
    await expect(promise).resolves.toMatchObject({ code: 'one-time-code', ...ids, event: 'FINISH' });
  });

  it('trusts only facebook.com and its subdomains over HTTPS', () => {
    for (const origin of ['https://www.facebook.com', 'https://facebook.com', 'https://web.facebook.com']) expect(fromFacebook(origin), origin).toBe(true);
    for (const origin of ['https://evilfacebook.com', 'http://www.facebook.com', 'https://facebook.com.evil.test', 'https://www.facebook.co', 'null', '']) expect(fromFacebook(origin), origin).toBe(false);
  });

  it('does not reject a person still using the popup after 30 seconds', async () => {
    const promise = start();
    await vi.advanceTimersByTimeAsync(0);
    let settled = false;
    void promise.finally(() => { settled = true; });
    await vi.advanceTimersByTimeAsync(30_001);
    expect(settled).toBe(false);
    expect(fb.login).toHaveBeenCalledTimes(1);
    message('FINISH');
    loginCallback();
    await expect(promise).resolves.toMatchObject({ event: 'FINISH', code: 'one-time-code' });
  });

  it('allows a short completion deadline only after the code exists', async () => {
    const promise = start();
    await vi.advanceTimersByTimeAsync(0);
    const rejection = expect(promise).rejects.toThrow('did not finish');
    loginCallback();
    await vi.advanceTimersByTimeAsync(30_000);
    await rejection;
    expect(listeners.size).toBe(0);
  });
});

describe('the browser SDK network permit', () => {
  it('exists only during the requested load and only for the exact SDK URL', async () => {
    const url = new URL(META_SDK_URL);
    expect(permitsWhatsAppCloudSdk(url, 'GET', enabled)).toBe(false);
    await withWhatsAppCloudSdk(async () => {
      expect(permitsWhatsAppCloudSdk(url, 'GET', enabled)).toBe(true);
      expect(permitsWhatsAppCloudSdk(url, 'POST', enabled)).toBe(false);
      expect(permitsWhatsAppCloudSdk(new URL('https://connect.facebook.net/en_US/other.js'), 'GET', enabled)).toBe(false);
      return true;
    }, enabled);
    expect(permitsWhatsAppCloudSdk(url, 'GET', enabled)).toBe(false);
    const load = vi.fn();
    await expect(withWhatsAppCloudSdk(load, disabled)).rejects.toThrow('switched off');
    expect(load).not.toHaveBeenCalled();
  });
});
