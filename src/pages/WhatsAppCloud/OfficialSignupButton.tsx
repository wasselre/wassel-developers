import { useState } from 'react';
import OfficialConnectChecklist from './OfficialConnectChecklist';
import { Facebook } from 'lucide-react';
import { useHas } from '@/lib/access/useAccess';
import { cloudCapability, cloudFetch, CloudRequestError } from '@/lib/whatsappCloud/client';
import { launchWhatsAppCloudSignup } from '@/lib/whatsappCloud/signup';
import { LineNotice } from '@/pages/Settings/components/WhatsAppLineControls';
import { Button } from '@/components/ui/standard/Button';
import { useAppStore } from '@/stores/appStore';

/** What a person reads when sign-up fails: never Meta's or the server's own message. */
export function signupErrorText(cause: unknown, ar: boolean): string {
  const t = (en: string, arText: string) => ar ? arText : en;
  if (cause instanceof CloudRequestError) {
    if (cause.status === 401) return t('Your sign-in has ended. Sign in again, then start sign-up again.', 'انتهت جلسة الدخول. سجّل الدخول مرة أخرى ثم أعد بدء التسجيل.');
    if (cause.status === 403) return t('You do not have permission to connect an official line. Ask your company’s technical admin.', 'ليست لديك صلاحية ربط خط رسمي. اسأل المسؤول التقني في شركتك.');
    if (cause.status === 400) return t('Meta did not send all the sign-up details. Nothing was connected; start sign-up again.', 'لم ترسل ميتا كل بيانات التسجيل. لم يُربط أي خط؛ أعد بدء التسجيل.');
    return t('Meta could not finish setting up this number. If the line appears below with a reason, follow it; otherwise start sign-up again.', 'لم تكمل ميتا إعداد هذا الرقم. إن ظهر الخط في الأسفل مع سبب فاتبعه، وإلا فأعد بدء التسجيل.');
  }
  return t('Meta sign-up could not start or finish. Nothing was connected; try again.', 'تعذّر بدء التسجيل لدى ميتا أو إكماله. لم يُربط أي خط؛ أعد المحاولة.');
}

/**
 * `blockedReason`: the add-a-line checklist is not complete yet (OfficialConnectChecklist), said under the button.
 * `checklist`: draw the checklist here too, for a place that shows this button without the add-a-line card.
 */
export default function OfficialSignupButton({ onConnected, blockedReason, checklist = false }: { onConnected?: () => void; blockedReason?: string | null; checklist?: boolean }) {
  const ar = useAppStore((state) => state.language === 'ar');
  const allowed = useHas('technical', 'whatsapp.official.connect');
  const capability = cloudCapability();
  const [coexistence, setCoexistence] = useState(false);
  const [busy, setBusy] = useState(false);
  const [ownBlock, setOwnBlock] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  if (!allowed) return null;
  const blocked = blockedReason ?? (checklist ? ownBlock : null);

  const t = (en: string, arText: string) => ar ? arText : en;
  const connect = async () => {
    if (busy || !capability.signupEnabled || blocked) return;
    setBusy(true); setError(null); setNotice(null);
    try {
      const result = await launchWhatsAppCloudSignup({
        appId: import.meta.env.VITE_WA_CLOUD_APP_ID as string | undefined ?? '',
        configId: import.meta.env.VITE_WA_CLOUD_CONFIG_ID as string | undefined ?? '',
        coexistence,
      });
      if (result.event === 'CANCEL') { setNotice(t('Sign-up was closed. Nothing was connected.', 'أُغلق التسجيل. لم يُربط أي خط.')); return; }
      if (result.event === 'ERROR') { setError(t('Meta reported a sign-up problem. No line was connected; try again.', 'أبلغت ميتا عن مشكلة في التسجيل. لم يُربط أي خط؛ أعد المحاولة.')); return; }
      if (!result.code || !result.waba_id || !result.phone_number_id || !result.business_id || result.event === 'FINISH_ONLY_WABA') {
        setError(t('Meta did not finish choosing a WhatsApp number. Add a number in Meta’s window, then try again.', 'لم تكمل ميتا اختيار رقم واتساب. أضف رقماً في نافذة ميتا ثم أعد المحاولة.'));
        return;
      }
      await cloudFetch('/api/whatsapp/cloud-signup', { body: {
        code: result.code, waba_id: result.waba_id, phone_number_id: result.phone_number_id,
        business_id: result.business_id, event: result.event,
      } });
      setNotice(t('Meta confirmed the number. The official line is active.', 'أكدت ميتا الرقم، والخط الرسمي مفعّل.'));
      onConnected?.();
    } catch (cause) {
      setError(signupErrorText(cause, ar));
      onConnected?.();
    } finally { setBusy(false); }
  };

  return <div className="min-w-0 space-y-3" data-testid="official-signup-control">
    {checklist && <OfficialConnectChecklist ar={ar} onBlockChange={setOwnBlock} />}
    {error && <LineNotice tone="error" role="alert">{error}</LineNotice>}
    {notice && <LineNotice tone="success">{notice}</LineNotice>}
    {capability.coexistenceEnabled && <label className="flex min-h-11 items-start gap-3 text-base leading-6">
      <input type="checkbox" className="mt-1 h-5 w-5 shrink-0" checked={coexistence} onChange={(event) => setCoexistence(event.target.checked)} />
      <span>{t('Keep using WhatsApp Business on your phone', 'الاستمرار في استخدام واتساب للأعمال على هاتفك')}</span>
    </label>}
    <div>
      <Button icon={<Facebook />} busy={busy} disabled={!capability.signupEnabled}
        disabledReason={blocked ?? undefined} onClick={() => void connect()}>
        {busy ? t('Connecting with Meta…', 'جارٍ الربط مع ميتا…') : t('Connect with Facebook', 'الربط عبر فيسبوك')}
      </Button>
    </div>
    {!capability.signupEnabled && <p className="text-base leading-7">{t("Official sign-up opens after Meta's approval.", 'يفتح التسجيل الرسمي بعد موافقة ميتا.')}</p>}
  </div>;
}
