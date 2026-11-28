import { whatsappCloudCapability } from '../../../src/lib/isolation/whatsappCloud.js';
import { guardedFetch } from '../../../src/lib/isolation/network.js';
import { permitsWhatsAppCloudLine } from '../networkIsolation.js';
import { deploymentOrigin } from '../../../src/lib/isolation/deployment.js';
import { getServiceSupabase } from '../supabaseServer.js';
import { HaberchatError } from '../whatsappTypes.js';
import { activateCloudLine } from './activation.js';
import { classifyGraphError, registerPhoneRequest, subscribeAppRequest, type GraphRequest } from './graph.js';
import { exchangeCloudSignupCode, type CloudSignupExchangeInput } from './signupControl.js';

export type SignupCaller = { rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }> };
export interface CloudOnboardInput extends CloudSignupExchangeInput { business_id: string; event: string }

function failure(code: number | null): { en: string; ar: string; code: number | null } {
  if (code === 133016) return { code, en: 'Meta has paused registration for this number for 72 hours. Try again after that pause.', ar: 'أوقفت ميتا تسجيل هذا الرقم لمدة 72 ساعة. أعد المحاولة بعد انتهاء المهلة.' };
  if (code === 133005) return { code, en: 'This number already has its own two-step verification PIN. Turn two-step verification off for it in WhatsApp Manager, then start sign-up again.', ar: 'لهذا الرقم رمز تحقق بخطوتين خاص به. أوقف التحقق بخطوتين لهذا الرقم من مدير واتساب، ثم ابدأ التسجيل مرة أخرى.' };
  if (code === 80007 || code === 80008) return { code, en: 'Meta asked us to slow down. The line is still paused; try again later.', ar: 'طلبت ميتا تخفيف سرعة الطلبات. الخط ما زال متوقفاً؛ أعد المحاولة لاحقاً.' };
  return { code, en: 'Meta could not finish setting up this number. The line is still paused; start sign-up again.', ar: 'لم تكمل ميتا إعداد هذا الرقم. الخط ما زال متوقفاً؛ أعد بدء التسجيل.' };
}

async function rpc(name: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await getServiceSupabase().rpc(name, args);
  if (error) throw new Error(`Official line setup could not be saved: ${error.message}`);
  return data;
}

async function state(line: string, value: string, error: Record<string, unknown> | null = null): Promise<void> {
  await rpc('app_whatsapp_cloud_signup_state', { p_line: line, p_state: value, p_error: error });
}

/** Each Meta step stops at 10 s, so a hang ends as a failure the person can retry at once. */
export const META_STEP_TIMEOUT_MS = 10_000;

function newPin(): string {
  return String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] ?? 0) % 900000);
}

async function meta(request: GraphRequest): Promise<void> {
  const response = await guardedFetch(fetch, undefined, permitsWhatsAppCloudLine)(request.url, { ...request.init, signal: AbortSignal.timeout(META_STEP_TIMEOUT_MS) });
  const body = (await response.json().catch(() => null)) as { success?: unknown; error?: unknown } | null;
  if (!response.ok || body?.success !== true) {
    const error = classifyGraphError(response.status, body);
    throw new HaberchatError(502, 'Meta could not finish setting up this number.', { meta_code: error.code });
  }
}

/** Route 1 is deliberately not available; route 3 needs no credit-line call. */
export function attachWalletCreditLine(): never {
  throw new HaberchatError(409, 'Wallet-paid Meta billing is not enabled.', { code: 'NOT_ENABLED' });
}

export async function onboardCloudLine(input: CloudOnboardInput, caller: SignupCaller): Promise<unknown> {
  // Coexistence (keeping the WhatsApp Business app on the number) is its own reviewed switch: while
  // it is off, its finish event is refused before anything is prepared, never treated as sign-up.
  if (input.event === 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING' && whatsappCloudCapability.coexistenceEnabled !== true) {
    throw new HaberchatError(409, 'Connecting a WhatsApp Business app number is not enabled.', { code: 'NOT_ENABLED' });
  }
  const { data: draft, error: draftError } = await caller.rpc('app_whatsapp_cloud_signup_begin', {
    p_phone_number_id: input.phone_number_id,
    p_waba_id: input.waba_id,
    p_business_id: input.business_id,
    p_coexistence: input.event === 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING',
  });
  if (draftError || !draft || typeof draft !== 'object') throw new Error(draftError?.message ?? 'The official line could not be prepared.');
  const row = draft as { id?: unknown; session_name?: unknown };
  const line = typeof row.id === 'string' ? row.id : null;
  const session = typeof row.session_name === 'string' ? row.session_name : null;
  if (!line || !session) throw new Error('The official line could not be prepared.');
  try {
    const token = await exchangeCloudSignupCode(input);
    await rpc('app_whatsapp_cloud_token_store', { p_line: line, p_token: token });
    if (whatsappCloudCapability.walletMetaBillingEnabled) attachWalletCreditLine();
    const origin = deploymentOrigin();
    const verifyToken = process.env.APP_WA_CLOUD_VERIFY_TOKEN;
    if (!origin || !verifyToken) throw new Error('The official webhook is not configured.');
    await state(line, 'subscribing');
    await meta(subscribeAppRequest({ token }, input.waba_id, `${origin}/api/webhook/whatsapp-cloud`, verifyToken));
    if (input.event === 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING') {
      await state(line, 'verifying');
    } else {
      await state(line, 'registering');
      // A retry keeps an earlier attempt's PIN: if that attempt's registration reached Meta, Meta holds it
      // as the number's two-step PIN and refuses a new one (133005). A new PIN only when none is stored.
      const stored = await rpc('app_whatsapp_cloud_pin_read', { p_line: line });
      const pin = typeof stored === 'string' && /^[0-9]{6}$/.test(stored) ? stored : newPin();
      if (pin !== stored) await rpc('app_whatsapp_cloud_pin_store', { p_line: line, p_pin: pin });
      await meta(registerPhoneRequest({ token }, input.phone_number_id, pin));
      await state(line, 'verifying');
    }
    const activated = await activateCloudLine(session, async (phone) => {
      await rpc('app_whatsapp_cloud_signup_ready', { p_line: line, p_phone: phone });
    });
    await state(line, 'active');
    return activated;
  } catch (error) {
    const code = error instanceof HaberchatError ? (error.body as { meta_code?: number } | undefined)?.meta_code ?? null : null;
    await state(line, 'failed', failure(code)).catch(() => undefined);
    throw error;
  }
}
