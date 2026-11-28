import { GRAPH_VERSION, META_SDK_URL, whatsappCloudCapability, withWhatsAppCloudSdk, type CloudBinding } from '@/lib/isolation/whatsappCloud';

export type CloudSignupEvent = 'FINISH' | 'FINISH_ONLY_WABA' | 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING' | 'FINISH_GRANT_ONLY_API_ACCESS' | 'CANCEL' | 'ERROR';
export interface CloudSignupResult {
  code: string | null;
  waba_id: string | null;
  phone_number_id: string | null;
  business_id: string | null;
  event: CloudSignupEvent;
}

type Facebook = {
  init: (value: { appId: string; autoLogAppEvents: true; xfbml: true; version: string }) => void;
  login: (callback: (response: unknown) => void, options: Record<string, unknown>) => void;
};

declare global {
  interface Window { FB?: Facebook; fbAsyncInit?: () => void }
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/** Meta's pop-up posts from facebook.com or one of its subdomains over HTTPS; `evilfacebook.com` is not one. */
export function fromFacebook(origin: string): boolean {
  try {
    const { protocol, hostname } = new URL(origin);
    return protocol === 'https:' && (hostname === 'facebook.com' || hostname.endsWith('.facebook.com'));
  } catch {
    return false;
  }
}

function loadSdk(): Promise<Facebook> {
  if (window.FB) return Promise.resolve(window.FB);
  return new Promise((resolve, reject) => {
    window.fbAsyncInit = () => { if (window.FB) resolve(window.FB); else reject(new Error('Meta sign-up could not start.')); };
    const script = document.createElement('script');
    script.async = true;
    script.defer = true;
    script.crossOrigin = 'anonymous';
    script.src = META_SDK_URL;
    script.dataset.wasselCloudSignup = 'true';
    script.onerror = () => reject(new Error('Meta sign-up could not load. Try again.'));
    document.head.appendChild(script);
  });
}

/** Nothing runs at import time: only the official sign-up button may load this exact SDK. */
export async function launchWhatsAppCloudSignup(options: {
  appId: string;
  configId: string;
  coexistence?: boolean;
  binding?: CloudBinding;
}): Promise<CloudSignupResult> {
  const binding = options.binding ?? whatsappCloudCapability;
  if (!binding.signupEnabled) throw new Error('Official WhatsApp sign-up is switched off.');
  if (!/^\d{5,30}$/.test(options.appId) || !/^\d{5,30}$/.test(options.configId)) throw new Error('Meta sign-up is not configured.');
  const fb = await withWhatsAppCloudSdk(loadSdk, binding);
  fb.init({ appId: options.appId, autoLogAppEvents: true, xfbml: true, version: GRAPH_VERSION });

  return new Promise((resolve, reject) => {
    let session: Pick<CloudSignupResult, 'waba_id' | 'phone_number_id' | 'business_id' | 'event'> | null = null;
    let code: string | null = null;
    let settled = false;
    let timer: number | null = null;
    const finish = (result: CloudSignupResult | null, error?: Error) => {
      if (settled) return;
      settled = true;
      if (timer !== null) window.clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      if (error) reject(error); else if (result) resolve(result);
    };
    const ready = () => {
      if (!session || code === null) return;
      finish({ code, ...session });
    };
    const onMessage = (event: MessageEvent) => {
      if (!fromFacebook(event.origin)) return;
      if (typeof event.data !== 'string') return; // not documented by Meta (spec file)
      let data: { type?: unknown; event?: unknown; data?: unknown };
      try { data = JSON.parse(event.data) as typeof data; } catch { return; }
      if (data.type !== 'WA_EMBEDDED_SIGNUP') return;
      const kind = text(data.event) as CloudSignupEvent | null;
      if (!kind || !['FINISH', 'FINISH_ONLY_WABA', 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING', 'FINISH_GRANT_ONLY_API_ACCESS', 'CANCEL', 'ERROR'].includes(kind)) return;
      if (kind === 'CANCEL' || kind === 'ERROR') {
        finish({ code: null, waba_id: null, phone_number_id: null, business_id: null, event: kind });
        return;
      }
      const detail = data.data && typeof data.data === 'object' && !Array.isArray(data.data) ? data.data as Record<string, unknown> : {};
      session = { waba_id: text(detail.waba_id), phone_number_id: text(detail.phone_number_id), business_id: text(detail.business_id), event: kind };
      ready();
    };
    window.addEventListener('message', onMessage);
    try {
      fb.login((response) => {
        const auth = (response as { authResponse?: unknown } | null)?.authResponse;
        code = auth && typeof auth === 'object' ? text((auth as Record<string, unknown>).code) : null;
        // The code expires in 30 seconds; choosing a business and number in the popup does not.
        // Once issued, leave a short window for its matching Finish session message.
        if (code && !session && timer === null) {
          timer = window.setTimeout(() => finish(null, new Error('Meta sign-up did not finish. Try again.')), 30_000);
        }
        // A Finish session message can arrive before this callback. Its code is used at once.
        if (code) ready();
        // Missing or extra callback fields are not documented by Meta (spec file).
      }, {
        config_id: options.configId,
        response_type: 'code',
        override_default_response_type: true,
        extras: {
          setup: {},
          ...(binding.coexistenceEnabled && options.coexistence ? { featureType: 'whatsapp_business_app_onboarding' } : {}),
        },
      });
    } catch (error) {
      finish(null, error instanceof Error ? error : new Error('Meta sign-up could not start.'));
    }
  });
}
