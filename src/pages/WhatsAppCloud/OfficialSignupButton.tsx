// Connect an official WhatsApp number with Meta (embedded sign-up). One tap starts Meta's sign-in in Meta's own small
// window (Meta's pages refuse to be shown inside another site) and opens this app's pop-up beside it, which says what
// to do there and shows the result when Meta answers. What is sent to Meta and to the server is unchanged.
import { useState } from 'react';
import { CheckCircle2, ExternalLink, Facebook, Info } from 'lucide-react';
import { useHas } from '@/lib/access/useAccess';
import { cloudCapability, cloudFetch, CloudRequestError } from '@/lib/whatsappCloud/client';
import { launchWhatsAppCloudSignup } from '@/lib/whatsappCloud/signup';
import { Overlay } from '@/components/ui/standard/Overlay';
import { LineButton, LineNotice } from '@/pages/Settings/components/WhatsAppLineControls';
import { useAppStore } from '@/stores/appStore';
import './ui/waui.css';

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

type Phase = 'closed' | 'waiting' | 'done' | 'failed';

export default function OfficialSignupButton({ onConnected, blocker }: {
  onConnected?: () => void;
  /** One short line when something on Wassel's side is known to stop connecting (useSignupBlocker); null otherwise. */
  blocker?: string | null;
}) {
  const ar = useAppStore((state) => state.language === 'ar');
  const allowed = useHas('technical', 'whatsapp.official.connect');
  const capability = cloudCapability();
  const [coexistence, setCoexistence] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>('closed');
  if (!allowed) return null;

  const t = (en: string, arText: string) => ar ? arText : en;
  const connect = async () => {
    if (busy || !capability.signupEnabled) return;
    setBusy(true); setError(null); setNotice(null); setPhase('waiting');
    const fail = (text: string) => { setError(text); setPhase('failed'); };
    try {
      // Meta's window opens from this same tap, so the browser does not block it.
      const result = await launchWhatsAppCloudSignup({
        appId: import.meta.env.VITE_WA_CLOUD_APP_ID as string | undefined ?? '',
        configId: import.meta.env.VITE_WA_CLOUD_CONFIG_ID as string | undefined ?? '',
        coexistence,
      });
      if (result.event === 'CANCEL') { setNotice(t('Sign-up was closed. Nothing was connected.', 'أُغلق التسجيل. لم يُربط أي خط.')); setPhase('closed'); return; }
      if (result.event === 'ERROR') { fail(t('Meta reported a sign-up problem. No line was connected; try again.', 'أبلغت ميتا عن مشكلة في التسجيل. لم يُربط أي خط؛ أعد المحاولة.')); return; }
      if (!result.code || !result.waba_id || !result.phone_number_id || !result.business_id || result.event === 'FINISH_ONLY_WABA') {
        fail(t('Meta did not finish choosing a WhatsApp number. Add a number in Meta’s window, then try again.', 'لم تكمل ميتا اختيار رقم واتساب. أضف رقماً في نافذة ميتا ثم أعد المحاولة.'));
        return;
      }
      await cloudFetch('/api/whatsapp/cloud-signup', { body: {
        code: result.code, waba_id: result.waba_id, phone_number_id: result.phone_number_id,
        business_id: result.business_id, event: result.event,
      } });
      setNotice(t('Meta confirmed the number. The official line is active.', 'أكدت ميتا الرقم، والخط الرسمي مفعّل.'));
      setPhase('done');
      onConnected?.();
    } catch (cause) {
      fail(signupErrorText(cause, ar));
      onConnected?.();
    } finally { setBusy(false); }
  };

  const steps = [
    t('Sign in to Facebook in Meta’s window.', 'سجّل الدخول إلى فيسبوك في نافذة ميتا.'),
    t('Choose your business, then add or choose the WhatsApp number.', 'اختر نشاطك التجاري، ثم أضف رقم واتساب أو اختره.'),
    t('Finish there: this window shows the result by itself.', 'أكمل هناك: تظهر النتيجة هنا تلقائياً.'),
  ];
  return <div className="min-w-0 space-y-3" data-testid="official-signup-control">
    {error && <LineNotice tone="error" role="alert">{error}</LineNotice>}
    {notice && <LineNotice tone="success">{notice}</LineNotice>}
    {capability.coexistenceEnabled && <label className="flex min-h-11 items-start gap-3 text-base leading-6">
      <input type="checkbox" className="mt-1 h-5 w-5 shrink-0" checked={coexistence} onChange={(event) => setCoexistence(event.target.checked)} />
      <span>{t('Keep using WhatsApp Business on your phone', 'الاستمرار في استخدام واتساب للأعمال على هاتفك')}</span>
    </label>}
    <div>
      <LineButton tone="primary" disabled={busy || !capability.signupEnabled} onClick={() => void connect()}>
        <Facebook size={20} aria-hidden="true" />
        {busy ? t('Connecting with Meta…', 'جارٍ الربط مع ميتا…') : t('Connect with Facebook', 'الربط عبر فيسبوك')}
      </LineButton>
    </div>
    {!capability.signupEnabled && <p className="text-base leading-7">{t("Official sign-up opens after Meta's approval.", 'يفتح التسجيل الرسمي بعد موافقة ميتا.')}</p>}
    {capability.signupEnabled && blocker && <p className="wa-note"><Info aria-hidden="true" />{blocker}</p>}
    {/* Mounted only while it is needed, and only in a browser (it reads the screen width). */}
    {phase !== 'closed' && typeof window !== 'undefined' && <Overlay open onClose={() => setPhase('closed')} title={t('Connect your official WhatsApp number', 'ربط رقم واتساب الرسمي')}
      closeBlocked={busy} closeDisabledReason={busy ? t('Finish or close Meta’s window first.', 'أكمل نافذة ميتا أو أغلقها أولاً.') : undefined}
      primary={phase === 'failed' ? { label: t('Try again', 'إعادة المحاولة'), onClick: () => connect() } : phase === 'done' ? { label: t('Done', 'تم'), onClick: () => setPhase('closed') } : undefined}>
      <div className="grid gap-4">
        {phase === 'waiting' && <>
          <p className="wa-note" role="status"><ExternalLink aria-hidden="true" />{t('Meta’s sign-in is open in its own small window. Meta does not allow it inside other apps, to keep your account safe.', 'نافذة تسجيل ميتا مفتوحة في نافذة صغيرة خاصة بها. لا تسمح ميتا بعرضها داخل تطبيقات أخرى حمايةً لحسابك.')}</p>
          <ol className="grid gap-2" style={{ margin: 0, paddingInlineStart: 20 }}>{steps.map((step) => <li key={step} className="text-base leading-7">{step}</li>)}</ol>
          <p className="wa-note">{t('Don’t see Meta’s window? Check behind this one, or allow pop-ups for this site and tap Connect again.', 'لا ترى نافذة ميتا؟ ابحث خلف هذه النافذة، أو اسمح بالنوافذ المنبثقة لهذا الموقع ثم اضغط «الربط» مرة أخرى.')}</p>
        </>}
        {phase === 'done' && <p className="wa-note" role="status"><CheckCircle2 aria-hidden="true" />{notice}</p>}
        {phase === 'failed' && error && <LineNotice tone="error" role="alert">{error}</LineNotice>}
      </div>
    </Overlay>}
  </div>;
}
