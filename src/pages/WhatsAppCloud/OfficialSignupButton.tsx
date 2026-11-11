import { useState } from 'react';
import { Facebook } from 'lucide-react';
import { useHas } from '@/lib/access/useAccess';
import { cloudCapability, cloudFetch } from '@/lib/whatsappCloud/client';
import { launchWhatsAppCloudSignup } from '@/lib/whatsappCloud/signup';
import { LineButton, LineNotice } from '@/pages/Settings/components/WhatsAppLineControls';
import { useAppStore } from '@/stores/appStore';

export default function OfficialSignupButton({ onConnected }: { onConnected?: () => void }) {
  const ar = useAppStore((state) => state.language === 'ar');
  const allowed = useHas('technical', 'whatsapp.official.connect');
  const capability = cloudCapability();
  const [coexistence, setCoexistence] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  if (!allowed) return null;

  const t = (en: string, arText: string) => ar ? arText : en;
  const connect = async () => {
    if (busy || !capability.signupEnabled) return;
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
      setError(cause instanceof Error ? cause.message : t('Sign-up could not finish. Try again.', 'لم يكتمل التسجيل. أعد المحاولة.'));
    } finally { setBusy(false); }
  };

  return <div className="min-w-0 space-y-3" data-testid="official-signup-control">
    {error && <LineNotice tone="error" role="alert">{error}</LineNotice>}
    {notice && <LineNotice tone="success">{notice}</LineNotice>}
    {capability.coexistenceEnabled && <label className="flex min-h-11 items-start gap-3 text-base leading-6">
      <input type="checkbox" className="mt-1 h-5 w-5 shrink-0" checked={coexistence} onChange={(event) => setCoexistence(event.target.checked)} />
      <span>{t('Keep using WhatsApp Business on your phone', 'الاستمرار في استخدام واتساب للأعمال على هاتفك')}</span>
    </label>}
    <div>
      <LineButton tone="primary" disabled={busy || !capability.signupEnabled} onClick={() => void connect()} label={t('Connect with Facebook', 'الربط عبر فيسبوك')}>
        <Facebook size={20} aria-hidden="true" />
        {busy ? t('Connecting with Meta…', 'جارٍ الربط مع ميتا…') : t('Connect with Facebook', 'الربط عبر فيسبوك')}
      </LineButton>
    </div>
    {!capability.signupEnabled && <p className="text-base leading-7">{t("Official sign-up opens after Meta's approval.", 'يفتح التسجيل الرسمي بعد موافقة ميتا.')}</p>}
  </div>;
}
