// B23: Meta's Ads Payments dialog, opened from Wassel so the client adds its own card in Meta's own pop-up.
// FB.ui reference (read 2026-11-15) lists "Ads Payments" but documents no parameters; the parameters below come
// from Meta's 2018 announcement (method 'ads_payment', account_id without act_, display 'popup'). The old guide
// returns 404, so whether the dialog still works is NOT CONFIRMED (docs/marketing/platforms/meta.md §9).
// Nothing runs at import time. The SDK is loaded only by a click, only while the switch is on, and only on the
// one origin registered in the Meta app ("Allowed Domains for the JavaScript SDK"). No secret is used here.
import { metaAds } from '../../../config/runtimeBindings';
import {
  META_APP_ID_ENV, META_JS_SDK_URL, META_PAYMENT_DIALOG_ENV, META_PAYMENT_DIALOG_ORIGIN_ENV, metaBillingCapability,
  type MetaBillingCapability,
} from '../isolation/metaBilling';

type Env = Record<string, unknown>;
export type DialogSettings =
  | { ready: true; appId: string; origin: string }
  | { ready: false; reason: 'off' | 'not_configured' | 'other_origin'; origin?: string };

interface FacebookUi {
  init: (value: { appId: string; xfbml: boolean; version: string }) => void;
  ui: (params: Record<string, string>, callback: (response: unknown) => void) => void;
}
type SdkWindow = Window & { FB?: FacebookUi; fbAsyncInit?: () => void };

// Literal `import.meta.env`, so Vite builds the VITE_ values in.
const browserEnv = (): Env => (import.meta.env ?? {}) as unknown as Env;
const currentOrigin = () => (typeof window === 'undefined' ? '' : window.location.origin);

function httpsOrigin(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.origin === value && !url.username && !url.password ? url.origin : null;
  } catch { return null; }
}

/** Whether the button may open Meta's pop-up here, and why not. */
export function paymentDialogSettings(env: Env = browserEnv(), origin: string = currentOrigin(),
  config: MetaBillingCapability = metaBillingCapability): DialogSettings {
  if (config.paymentDialogEnabled !== true || env[META_PAYMENT_DIALOG_ENV] !== 'true') return { ready: false, reason: 'off' };
  const appId = typeof env[META_APP_ID_ENV] === 'string' ? String(env[META_APP_ID_ENV]) : '';
  const allowed = httpsOrigin(env[META_PAYMENT_DIALOG_ORIGIN_ENV]);
  if (!/^\d{5,30}$/.test(appId) || !allowed) return { ready: false, reason: 'not_configured' };
  if (origin !== allowed) return { ready: false, reason: 'other_origin', origin: allowed };
  return { ready: true, appId, origin: allowed };
}

/** Appends Meta's SDK script once. Only `openAdsPaymentDialog` calls this. */
export function loadMetaSdk(): Promise<FacebookUi> {
  const win = window as SdkWindow;
  if (win.FB && typeof win.FB.ui === 'function') return Promise.resolve(win.FB);
  return new Promise((resolve, reject) => {
    const previous = win.fbAsyncInit;
    win.fbAsyncInit = () => {
      previous?.();
      if (win.FB && typeof win.FB.ui === 'function') resolve(win.FB);
      else reject(new Error('meta_sdk_unavailable'));
    };
    if (document.querySelector(`script[src="${META_JS_SDK_URL}"]`)) return;
    const script = document.createElement('script');
    script.async = true;
    script.defer = true;
    script.crossOrigin = 'anonymous';
    script.src = META_JS_SDK_URL;
    script.dataset.wasselMetaPayment = 'true';
    script.onerror = () => reject(new Error('meta_sdk_unavailable'));
    document.head.appendChild(script);
  });
}

const POPUP_WAIT_MS = 10 * 60 * 1000;

/**
 * Opens Meta's payment pop-up for `act_<digits>` and resolves when Meta closes it (or after 10 minutes), so the
 * caller re-reads the account's funding fields. Meta's answer is not trusted as proof of a card: only that re-read is.
 */
export async function openAdsPaymentDialog(adAccountId: string, options: {
  settings?: DialogSettings;
  load?: () => Promise<FacebookUi>;
} = {}): Promise<void> {
  const settings = options.settings ?? paymentDialogSettings();
  if (!settings.ready) throw new Error(`payment_dialog_${settings.reason}`);
  const accountId = /^act_(\d{1,30})$/.exec(adAccountId)?.[1];
  if (!accountId) throw new Error('payment_dialog_account');
  const fb = await (options.load ?? loadMetaSdk)();
  fb.init({ appId: settings.appId, xfbml: false, version: metaAds.graphVersion });
  await new Promise<void>(resolve => {
    let done = false;
    const finish = () => { if (!done) { done = true; window.clearTimeout(timer); resolve(); } };
    const timer = window.setTimeout(finish, POPUP_WAIT_MS);
    fb.ui({ method: 'ads_payment', account_id: accountId, display: 'popup' }, finish);
  });
}
