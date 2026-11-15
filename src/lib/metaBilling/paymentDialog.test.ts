import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { META_JS_SDK_URL, metaBillingCapability } from '@/lib/isolation/metaBilling';
import { loadMetaSdk, openAdsPaymentDialog, paymentDialogSettings } from './paymentDialog';

const on = { overviewEnabled: true, paymentDialogEnabled: true, metaClientFeeEnabled: false };
const env = { VITE_META_PAYMENT_DIALOG_ENABLED: 'true', VITE_META_APP_ID: '123456789012345', VITE_META_PAYMENT_DIALOG_ORIGIN: 'https://pay.example.test' };
let scripts: Array<Record<string, unknown>>;

beforeEach(() => {
  scripts = [];
  vi.stubGlobal('window', { FB: undefined, fbAsyncInit: undefined, setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout, location: { origin: 'https://pay.example.test' } });
  vi.stubGlobal('document', {
    querySelector: () => null,
    createElement: () => ({ dataset: {} }),
    head: { appendChild: (script: Record<string, unknown>) => { scripts.push(script); } },
  });
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('Meta Ads Payments dialog (B23)', () => {
  it('is off as shipped and never loads the SDK while off', async () => {
    expect(paymentDialogSettings(env, 'https://pay.example.test', metaBillingCapability)).toEqual({ ready: false, reason: 'off' });
    expect(paymentDialogSettings({ ...env, VITE_META_PAYMENT_DIALOG_ENABLED: 'false' }, 'https://pay.example.test', on)).toEqual({ ready: false, reason: 'off' });
    await expect(openAdsPaymentDialog('act_123', { settings: paymentDialogSettings(env, 'https://pay.example.test', metaBillingCapability) })).rejects.toThrow('payment_dialog_off');
    expect(scripts).toEqual([]);
  });

  it('opens only from the one registered origin, with a valid app id', () => {
    expect(paymentDialogSettings(env, 'https://pay.example.test', on)).toEqual({ ready: true, appId: '123456789012345', origin: 'https://pay.example.test' });
    expect(paymentDialogSettings(env, 'https://other.example.test', on)).toEqual({ ready: false, reason: 'other_origin', origin: 'https://pay.example.test' });
    expect(paymentDialogSettings({ ...env, VITE_META_APP_ID: 'abc' }, 'https://pay.example.test', on)).toEqual({ ready: false, reason: 'not_configured' });
    expect(paymentDialogSettings({ ...env, VITE_META_PAYMENT_DIALOG_ORIGIN: 'http://pay.example.test' }, 'http://pay.example.test', on)).toEqual({ ready: false, reason: 'not_configured' });
    expect(paymentDialogSettings({ ...env, VITE_META_PAYMENT_DIALOG_ORIGIN: 'https://pay.example.test/path' }, 'https://pay.example.test', on)).toEqual({ ready: false, reason: 'not_configured' });
  });

  it('loads the exact SDK on request and calls ads_payment with the bare account id in a pop-up', async () => {
    const fb = { init: vi.fn(), ui: vi.fn((_params: Record<string, string>, callback: (response: unknown) => void) => callback({})) };
    const pending = loadMetaSdk();
    expect(scripts).toHaveLength(1);
    expect(scripts[0]).toMatchObject({ src: META_JS_SDK_URL, async: true, defer: true, crossOrigin: 'anonymous' });
    (window as unknown as { FB: unknown }).FB = fb;
    (window as unknown as { fbAsyncInit: () => void }).fbAsyncInit();
    await expect(pending).resolves.toBe(fb);
    await openAdsPaymentDialog('act_1234567890', { settings: { ready: true, appId: '123456789012345', origin: 'https://pay.example.test' }, load: async () => fb });
    expect(fb.init).toHaveBeenCalledWith({ appId: '123456789012345', xfbml: false, version: 'v26.0' });
    expect(fb.ui).toHaveBeenCalledWith({ method: 'ads_payment', account_id: '1234567890', display: 'popup' }, expect.any(Function));
  });

  it('refuses an account id that is not act_<digits>', async () => {
    const load = vi.fn();
    await expect(openAdsPaymentDialog('1234', { settings: { ready: true, appId: '123456789012345', origin: 'https://pay.example.test' }, load })).rejects.toThrow('payment_dialog_account');
    expect(load).not.toHaveBeenCalled();
  });
});
