// Settings → Calling: open a Hatif account from inside Wassel, step by step (Sales V1 S6). Shown only while
// the onboarding switch is on (config/telephony.json partnerOnboarding, off by default; onboardingOn()). Every step's
// state comes from the server, so a reload resumes where the person stopped. Wassel never sees card details: payment
// and the contract happen on Hatif's own pages, opened in a new tab. A person can leave at every step (review BW-1).
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { CheckCircle2, CircleAlert, Clock3, ExternalLink, Phone } from 'lucide-react';
import config from '../../../../config/telephony.json';
import { useHas } from '@/lib/access/useAccess';
import { Button } from '@/components/ui/standard/Button';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { StatusChip } from '@/components/ui/standard/Chips';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { PhoneField, phoneIsComplete, StandardForm, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { LoadingShapes } from '@/components/ui/standard/States';
import { formatFull } from '@/components/ui/standard/dates';
import { latinDigits, money, phone } from '@/components/ui/standard/format';
import { onboardingRequest, OnboardingApiError, type OnboardingResponse } from './onboardingApi';
import {
  billingCycleText, BUSINESS_SIZE_OPTIONS, currentStep, failureText, hasExpired, missingPermissionText, NEEDS_HELP_TEXT, numberText, NUMBER_TYPE_OPTIONS,
  REGION_OPTIONS, riyals, STEP_PERMISSION, stepStates, stepTitle, supportReference, waitingForHatif,
  type HatifNumberOption, type HatifPlanOption, type OnboardingPrefill, type OnboardingState, type OnboardingView, type StepState,
} from './onboarding';
import '@/components/ui/standard/tokens.css';
import './HatifOnboarding.css';

type Key = 'calls.connection_manage.hatif_register' | 'calls.connection_manage.hatif_plan' | 'calls.connection_manage.hatif_number' | 'calls.connection_manage.hatif_contract' | 'calls.connection_manage';

interface Props {
  isAr: boolean;
  /** The onboarding handed the page to the manual wizard (signed contract, or "continue by hand"): read the connection. */
  onReachedWebhook: () => void;
  /** True while the onboarding owns the page (before the webhook step), so the page hides the manual wizard. */
  onActive?: (active: boolean) => void;
  /** How often payment and contract are re-read while the person is on Hatif's page. */
  pollMs?: number;
}

// ASSUMED — confirm with Hatif: the page that holds Hatif's terms of service. The reference only says the customer
// must have accepted them; it gives no address.
const HATIF_TERMS_URL = 'https://hatif.io';
const CODE_ERRORS = new Set(['wrong_code', 'too_many_codes']);

const CHIP: Record<StepState, { tone: 'success' | 'sand' | 'danger' | 'quiet'; ar: string; en: string } | null> = {
  done: { tone: 'success', ar: 'تم', en: 'Done' },
  current: { tone: 'sand', ar: 'الآن', en: 'Now' },
  waiting_hatif: { tone: 'quiet', ar: 'بانتظار هاتف', en: 'Waiting for Hatif' },
  needs_help: { tone: 'danger', ar: 'يحتاج مساعدة', en: 'Needs help' },
  later: null,
};

type Details = { company_name_ar: string; company_name_en: string; cr_number: string; business_size: string; owner_name: string; email: string; mobile: string };
const fromView = (view: OnboardingView | null, prefill: OnboardingPrefill = {}): Details => ({
  company_name_ar: view?.company_name_ar || prefill.company_name_ar || '', company_name_en: view?.company_name_en || prefill.company_name_en || '',
  cr_number: view?.cr_number || prefill.cr_number || '', business_size: view?.business_size ? String(view.business_size) : '',
  owner_name: view?.owner_name || prefill.owner_name || '', email: view?.email || prefill.email || '', mobile: view?.mobile ?? '',
});
const when = (at: string | null | undefined, isAr: boolean) => at ? formatFull(new Date(at), new Date(), isAr ? 'ar' : 'en') : '';

export default function HatifOnboarding({ isAr, onReachedWebhook, onActive, pollMs = config.partnerOnboarding.statusPollSeconds * 1000 }: Props) {
  const may: Record<Key, boolean> = {
    'calls.connection_manage.hatif_register': useHas('technical', 'calls.connection_manage.hatif_register'),
    'calls.connection_manage.hatif_plan': useHas('technical', 'calls.connection_manage.hatif_plan'),
    'calls.connection_manage.hatif_number': useHas('technical', 'calls.connection_manage.hatif_number'),
    'calls.connection_manage.hatif_contract': useHas('technical', 'calls.connection_manage.hatif_contract'),
    'calls.connection_manage': useHas('technical', 'calls.connection_manage'),
  };
  const shut = (key: Key) => may[key] ? undefined : missingPermissionText(key, isAr);
  const [state, setState] = useState<OnboardingState | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [starting, setStarting] = useState(false);
  const [failure, setFailure] = useState<{ code: string; attempt: number; retry: (() => Promise<void>) | null } | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [plans, setPlans] = useState<HatifPlanOption[] | null>(null);
  const [numbers, setNumbers] = useState<HatifNumberOption[] | null>(null);
  const [editing, setEditing] = useState<'details' | 'plan' | 'number' | null>(null);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [copied, setCopied] = useState(false);
  const [, setTick] = useState(0);
  const attempt = useRef(0);
  const reachedWebhook = useRef(false);
  const view = state?.onboarding ?? null;
  const partnerReady = state?.partner_ready !== false;

  const load = useCallback(async () => {
    setLoadFailed(false);
    try { setState((await onboardingRequest('status')).state ?? null); }
    catch { setLoadFailed(true); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const active = (!!view && view.step !== 'webhook') || (starting && !view);
  useEffect(() => { onActive?.(active); }, [active, onActive]);
  useEffect(() => {
    if (view?.step === 'webhook' && !reachedWebhook.current) { reachedWebhook.current = true; onReachedWebhook(); }
  }, [view?.step, onReachedWebhook]);
  // Expiry is worked out on screen from Hatif's own times, so a link that ran out says so without a refresh (BW-5).
  useEffect(() => { const timer = window.setInterval(() => setTick(n => n + 1), 30_000); return () => window.clearInterval(timer); }, []);

  /** Runs one action; a refusal keeps what was typed and says what happened (W4, P5.3). Resolves true on success. */
  const run = useCallback(async (action: string, payload: Record<string, unknown> = {}): Promise<OnboardingResponse | null> => {
    setFieldError(null); setCodeError(null);
    try {
      const result = await onboardingRequest(action, payload);
      if (result.state) setState(previous => ({ ...previous, ...result.state! }));
      setFailure(null);
      return result;
    } catch (error) {
      const code = error instanceof OnboardingApiError ? error.code : 'request_failed';
      if (error instanceof OnboardingApiError && error.state) setState(previous => ({ ...previous, ...error.state! }));
      if (code === 'invalid_input' && error instanceof OnboardingApiError) { setFieldError(error.field); return null; }
      // A mistyped or too-frequent code belongs to the code box, not a banner that would resend it (UI-S6-03).
      if (CODE_ERRORS.has(code)) { setCodeError(failureText(code, isAr)); return null; }
      attempt.current += 1;
      setFailure({ code, attempt: attempt.current, retry: async () => { await run(action, payload); } });
      return null;
    }
  }, [isAr]);

  const step = currentStep(view);
  const linkExpired = !!view?.payment_url && !view.paid && hasExpired(view.quote_expires_at);
  const registrationExpired = !!view && ['mobile_code', 'email_code'].includes(view.step) && !view.key_saved && hasExpired(view.registration_expires_at);
  const polling = (step === 'payment' && (!!view?.payment_url || !!view?.earlier_quotes?.length) && !view?.paid && !linkExpired)
    || (step === 'contract' && !!view?.activation_url && !view.contract_signed)
    || (step === 'webhook' && !view?.number_active);
  useEffect(() => {
    if (!polling) return;
    const timer = window.setInterval(() => {
      void onboardingRequest(step === 'payment' ? 'check_payment' : 'check_contract').then(result => {
        if (result.state) setState(previous => ({ ...previous, ...result.state! }));
      }).catch(() => undefined);
    }, pollMs);
    return () => window.clearInterval(timer);
  }, [polling, step, pollMs]);
  const loadPlans = useCallback(() => run('plans').then(result => { if (result?.plans) setPlans(result.plans); }), [run]);
  useEffect(() => {
    if ((step === 'plan' || editing === 'plan') && !plans && may['calls.connection_manage.hatif_plan']) void loadPlans();
  }, [step, editing, plans, may['calls.connection_manage.hatif_plan'], loadPlans]); // eslint-disable-line react-hooks/exhaustive-deps

  if (loadFailed) return (
    <section className="hatif-onboarding" aria-labelledby="hatif-onboarding-title">
      <h2 id="hatif-onboarding-title" className="hatif-onboarding__title">{isAr ? 'فتح حساب هاتف' : 'Open a Hatif account'}</h2>
      <FailureBanner placement="in-place" attempt={1} message={isAr ? 'تعذّرت قراءة خطوات فتح حساب هاتف. لم يتغير شيء.' : 'The Hatif account steps could not be read. Nothing changed.'} onRetry={load} />
    </section>
  );
  if (!state) return <section className="hatif-onboarding"><LoadingShapes variant="form" label={isAr ? 'جارٍ قراءة خطوات حساب هاتف' : 'Reading the Hatif account steps'} /></section>;

  // No onboarding yet: an offer beside the existing wizard, only for a company with no phone connection.
  if (!view && !starting) {
    if (state.other_connection) return null;
    return (
      <section className="hatif-onboarding hatif-onboarding--offer" aria-labelledby="hatif-offer-title">
        <div className="hatif-onboarding__offer">
          <Phone size={20} aria-hidden="true" className="hatif-onboarding__icon" />
          <div>
            <h2 id="hatif-offer-title" className="hatif-onboarding__title">{isAr ? 'ليس لديكم حساب في هاتف؟' : 'No Hatif account yet?'}</h2>
            <p className="hatif-onboarding__text">{isAr ? 'افتحوا حساباً من هنا: بيانات الشركة، رمزا التحقق، الباقة والرقم، الدفع في صفحة هاتف، ثم العقد. يحفظ وصّل مفتاح الربط بنفسه.' : 'Open one from here: company details, two codes, plan and number, payment on Hatif’s page, then the contract. Wassel saves the connection key itself.'}</p>
            {!partnerReady && <p className="hatif-onboarding__meta">{failureText('not_configured', isAr)}</p>}
          </div>
        </div>
        <Button tone="secondary" onClick={() => setStarting(true)} disabledReason={shut('calls.connection_manage.hatif_register')}>
          {isAr ? 'افتح حساب هاتف' : 'Open a Hatif account'}
        </Button>
      </section>
    );
  }

  // Signed: a one-line result; the manual wizard right below carries on (UI-S6-04).
  if (view && step === 'webhook') return (
    <section className="hatif-onboarding hatif-onboarding--done" aria-labelledby="hatif-onboarding-title" dir={isAr ? 'rtl' : 'ltr'}>
      <h2 id="hatif-onboarding-title" className="hatif-onboarding__title">{isAr ? 'حساب هاتف' : 'Hatif account'}</h2>
      <Notice tone="success">{isAr
        ? <>فُتح الحساب · وُقِّع العقد · الرقم <bdi dir="ltr" className="hatif-onboarding__nowrap">{numberText(view.phone_number, phone)}</bdi></>
        : <>Account opened · contract signed · number <bdi dir="ltr" className="hatif-onboarding__nowrap">{numberText(view.phone_number, phone)}</bdi></>}</Notice>
      <p className="hatif-onboarding__text">{isAr
        ? 'بقيت خطوة يدوية واحدة في «ربط الاتصال» أدناه: اضغط «فحص»، ثم الصق عنوان المكالمات من وصّل في قناة هاتف، ثم انسخ مفتاح توقيع تلك القناة من هاتف والصقه في وصّل.'
        : 'One step by hand is left in the phone connection below: press «Check», then paste Wassel’s call address into the Hatif channel, and copy that channel’s signing key from Hatif into Wassel.'}</p>
      {!view.number_active && <p className="hatif-onboarding__meta">{isAr ? 'يراجع هاتف الرقم الآن؛ قد لا تنجح المكالمة التجريبية حتى ينتهي من المراجعة.' : 'Hatif is still reviewing the number; the test call may fail until that review ends.'}</p>}
    </section>
  );

  const states = stepStates(view);
  const needed = STEP_PERMISSION[step];
  const reason = shut(needed as Key);
  const waiting = waitingForHatif(view?.last_error) || (!partnerReady && !view?.key_saved);
  const beforeAccount = !view?.key_saved;
  const progress = (() => {
    const i = states.findIndex(x => x.state !== 'done'); const n = i < 0 ? states.length : i + 1;
    return isAr ? `الخطوة ${n} من ${states.length}` : `Step ${n} of ${states.length}`;
  })();
  const currentState = states.find(x => x.state !== 'done')?.state ?? 'current';
  const sendBlocked = reason ?? (!partnerReady ? failureText('not_configured', isAr) : undefined);

  const leave = beforeAccount
    ? (view && <Button tone="quiet" onClick={() => run('cancel').then(() => { setStarting(false); setEditing(null); })} disabledReason={shut('calls.connection_manage.hatif_register')}>
        {isAr ? 'التوقف والبدء من جديد' : 'Stop and start again'}</Button>)
    : <Button tone="quiet" onClick={() => setConfirmLeave(true)} disabledReason={shut('calls.connection_manage.hatif_register')}>
        {isAr ? 'التوقف هنا والمتابعة يدوياً' : 'Stop here and continue by hand'}</Button>;

  return (
    <section className="hatif-onboarding" aria-labelledby="hatif-onboarding-title" dir={isAr ? 'rtl' : 'ltr'}>
      <h2 id="hatif-onboarding-title" className="hatif-onboarding__title">{isAr ? 'فتح حساب هاتف' : 'Open a Hatif account'}</h2>
      <p className="hatif-onboarding__text">{isAr ? 'يمكنك إغلاق الصفحة في أي وقت؛ ستعود إلى الخطوة نفسها.' : 'You can leave at any time; you will come back to the same step.'}</p>
      <div className="hatif-onboarding__layout">
        <p className="hatif-onboarding__progress">
          <span>{progress}</span>
          {CHIP[currentState] && currentState !== 'current' && <StatusChip tone={CHIP[currentState]!.tone}>{isAr ? CHIP[currentState]!.ar : CHIP[currentState]!.en}</StatusChip>}
        </p>
        <ol className="hatif-onboarding__steps" aria-label={isAr ? 'الخطوات' : 'Steps'}>
          {states.map(({ key, state: s }, index) => (
            <li key={key} className={`hatif-onboarding__step hatif-onboarding__step--${s}`} aria-current={s !== 'done' && s !== 'later' ? 'step' : undefined}>
              <span className="hatif-onboarding__number" aria-hidden="true">{s === 'done' ? <CheckCircle2 size={20} /> : index + 1}</span>
              <span className="hatif-onboarding__step-name">{stepTitle(key, isAr)}</span>
              {CHIP[s] && <StatusChip tone={CHIP[s]!.tone}>{isAr ? CHIP[s]!.ar : CHIP[s]!.en}</StatusChip>}
            </li>
          ))}
        </ol>
        <div className="hatif-onboarding__panel">
          <h3 className="hatif-onboarding__panel-title">{stepTitle(step, isAr)}</h3>
          {failure && <FailureBanner message={failureText(failure.code, isAr)} attempt={failure.attempt} onRetry={failure.retry ?? undefined} onClose={() => setFailure(null)} />}
          {!failure && view?.needs_help && (
            <div className="hatif-onboarding__help">
              <Notice tone="danger">{NEEDS_HELP_TEXT[isAr ? 0 : 1]}</Notice>
              <p className="hatif-onboarding__meta">{isAr ? 'رقم المتابعة لدعم وصّل:' : 'Reference for Wassel support:'} <bdi dir="ltr" className="hatif-onboarding__nowrap">{supportReference(view)}</bdi></p>
              <Button tone="secondary" result={copied ? 'saved' : undefined} onResultEnd={() => setCopied(false)}
                onClick={() => navigator.clipboard?.writeText(supportReference(view)).then(() => setCopied(true)).catch(() => undefined)}>
                {isAr ? 'نسخ رقم المتابعة' : 'Copy the reference'}</Button>
            </div>
          )}
          {/* What Hatif last said, kept on the server so it is still here after a reload (a mistyped code is not repeated). */}
          {!failure && !view?.needs_help && (view?.last_error && !CODE_ERRORS.has(view.last_error) && !registrationExpired
            ? <Notice tone={waiting ? 'waiting' : 'danger'}>{failureText(view.last_error, isAr)}</Notice>
            : !partnerReady && beforeAccount && <Notice tone="waiting">{failureText('not_configured', isAr)}</Notice>)}

          {registrationExpired && view && (
            <>
              <Notice tone="waiting">{isAr ? 'انتهت مدة هذا التسجيل لدى هاتف. بياناتك محفوظة؛ أعد إرسال رمز الجوال لتبدأ منها.' : 'This registration has expired at Hatif. Your details are kept; send the mobile code again to start from them.'}</Notice>
              <div className="hatif-onboarding__actions">
                <Button tone="main" onClick={() => run('restart').then(() => undefined)} disabledReason={sendBlocked}>{isAr ? 'إعادة إرسال رمز الجوال' : 'Send the mobile code again'}</Button>
                {leave}
              </div>
            </>
          )}
          {!registrationExpired && (step === 'details' || editing === 'details') && (
            <DetailsForm isAr={isAr} initial={fromView(view, state.prefill)} reason={sendBlocked} fieldError={fieldError} mobileLocked={false}
              termsAccepted={!!view?.terms_accepted}
              submitLabel={isAr ? 'إرسال رمز الجوال' : 'Send the mobile code'}
              onSubmit={async details => { const ok = await run('register', { ...details, business_size: Number(details.business_size), terms_accepted: true }); if (ok) setEditing(null); }}
              extra={editing === 'details'
                ? <Button tone="quiet" onClick={() => setEditing(null)}>{isAr ? 'رجوع إلى الرمز' : 'Back to the code'}</Button>
                : view ? leave : <Button tone="quiet" onClick={() => setStarting(false)}>{isAr ? 'ليس الآن' : 'Not now'}</Button>} />
          )}
          {!registrationExpired && step === 'mobile_code' && editing !== 'details' && view && (
            <CodeStep isAr={isAr} reason={reason} codeError={codeError} onTyping={() => setCodeError(null)} fieldError={fieldError} sentAt={when(view.mobile_code_sent_at, isAr)}
              sentTo={<bdi dir="ltr" className="hatif-onboarding__nowrap">{phone(view.mobile ?? '')}</bdi>} channel={isAr ? 'عبر واتساب أو رسالة نصية' : 'by WhatsApp or text message'}
              confirmLabel={isAr ? 'تأكيد رمز الجوال' : 'Confirm the mobile code'}
              onConfirm={code => run('verify_mobile_code', { code }).then(Boolean)}
              onResend={() => run('resend_mobile_code').then(() => undefined)}
              extra={<>
                <Button tone="quiet" onClick={() => setEditing('details')} disabledReason={reason}>{isAr ? 'تعديل البيانات أو الجوال' : 'Change the details or mobile'}</Button>
                {leave}
              </>} />
          )}
          {!registrationExpired && step === 'email_code' && view && !view.email_code_sent_at && (
            <>
              <p className="hatif-onboarding__text">{isAr ? 'تأكّد الجوال. صحّح البيانات إن رفضها هاتف، ثم أرسل رمز البريد.' : 'The mobile is confirmed. Correct the details if Hatif refused them, then send the email code.'}</p>
              <DetailsForm isAr={isAr} initial={fromView(view, state.prefill)} reason={reason} fieldError={fieldError} mobileLocked termsAccepted
                submitLabel={isAr ? 'إرسال رمز البريد' : 'Send the email code'}
                onSubmit={async details => { const saved = await run('update_details', { ...details, business_size: Number(details.business_size) }); if (saved) await run('send_email_code'); }}
                extra={leave} />
            </>
          )}
          {!registrationExpired && step === 'email_code' && view?.email_code_sent_at && !view.email_verified && (
            <CodeStep isAr={isAr} reason={reason} codeError={codeError} onTyping={() => setCodeError(null)} fieldError={fieldError} sentAt={when(view.email_code_sent_at, isAr)}
              sentTo={<bdi dir="ltr">{view.email}</bdi>} channel={isAr ? 'إلى البريد' : 'by email'}
              confirmLabel={isAr ? 'تأكيد الرمز وإنشاء الحساب' : 'Confirm and create the account'}
              onConfirm={code => run('verify_email_code', { code }).then(Boolean)}
              onResend={() => run('send_email_code').then(() => undefined)}
              extra={leave} />
          )}
          {step === 'key' && (
            <>
              <p className="hatif-onboarding__text">{isAr ? 'تأكّد الرمزان. ينشئ هاتف الحساب الآن، ويحفظ وصّل مفتاح الربط في خزنة شركتك دون أن يظهر لأحد.' : 'Both codes are confirmed. Hatif creates the account now, and Wassel keeps the connection key in your company’s vault without showing it to anyone.'}</p>
              <div className="hatif-onboarding__actions">
                <Button tone="main" onClick={() => run('complete').then(() => undefined)} disabledReason={sendBlocked}>{isAr ? 'إنشاء حساب هاتف' : 'Create the Hatif account'}</Button>
                {leave}
              </div>
            </>
          )}
          {(step === 'plan' || editing === 'plan') && view && (
            <PlanStep isAr={isAr} plans={plans} reason={shut('calls.connection_manage.hatif_plan')} current={view.plan_id ?? null}
              linkWarning={editing === 'plan' && !!view.payment_url}
              onReload={loadPlans}
              onChoose={id => run('choose_plan', { plan_id: id }).then(result => { if (result) { setEditing(null); setNumbers(null); } })}
              extra={editing === 'plan'
                ? <Button tone="quiet" onClick={() => setEditing(null)}>{isAr ? 'الإبقاء على الباقة الحالية' : 'Keep the current plan'}</Button>
                : leave} />
          )}
          {(step === 'number' || editing === 'number') && editing !== 'plan' && view && (
            <NumberStep isAr={isAr} numbers={numbers} view={view} reason={shut('calls.connection_manage.hatif_number')}
              linkWarning={editing === 'number' && !!view.payment_url}
              onSearch={(type, region) => run('numbers', { number_type: type, region }).then(result => { setNumbers(result?.numbers ?? null); })}
              onChoose={(id, type, region) => run('choose_number', { phone_number_id: id, number_type: type, region }).then(result => { if (result) setEditing(null); })}
              changePlan={<Button tone="quiet" onClick={() => setEditing('plan')} disabledReason={shut('calls.connection_manage.hatif_plan')}>{isAr ? 'تغيير الباقة' : 'Change the plan'}</Button>}
              extra={editing === 'number'
                ? <Button tone="quiet" onClick={() => setEditing(null)}>{isAr ? 'الإبقاء على الرقم الحالي' : 'Keep the current number'}</Button>
                : leave} />
          )}
          {step === 'payment' && !editing && view && (
            <PaymentStep isAr={isAr} view={view} expired={linkExpired}
              makeReason={shut('calls.connection_manage.hatif_plan')}
              onCreate={() => run('create_payment_link').then(() => undefined)}
              onCheck={() => run('check_payment').then(() => undefined)}
              changes={<>
                <Button tone="quiet" onClick={() => setEditing('number')} disabledReason={shut('calls.connection_manage.hatif_number')}>{isAr ? 'تغيير الرقم' : 'Change the number'}</Button>
                <Button tone="quiet" onClick={() => setEditing('plan')} disabledReason={shut('calls.connection_manage.hatif_plan')}>{isAr ? 'تغيير الباقة' : 'Change the plan'}</Button>
                {leave}
              </>} />
          )}
          {step === 'contract' && view && (
            <ContractStep isAr={isAr} view={view} reason={shut('calls.connection_manage.hatif_contract')}
              onOpen={() => run('contract_link').then(() => undefined)}
              onCheck={() => run('check_contract').then(() => undefined)}
              extra={leave} />
          )}
        </div>
      </div>
      <ConfirmAction open={confirmLeave} onClose={() => setConfirmLeave(false)}
        title={isAr ? 'المتابعة يدوياً؟' : 'Continue by hand?'}
        consequence={isAr
          ? 'تختفي هذه الخطوات ولا تعود. حساب هاتف ومفتاح الربط يبقيان محفوظين، وتكمل ربط الاتصال بنفسك أدناه. ما لم يُدفع أو يُوقَّع بعد تُكمله في تطبيق هاتف.'
          : 'These steps go away and do not come back. The Hatif account and the connection key stay saved, and you finish the phone connection yourself below. Anything not yet paid or signed is finished in Hatif’s own app.'}
        actionLabel={isAr ? 'المتابعة يدوياً' : 'Continue by hand'}
        onConfirm={async () => { const done = await run('abandon'); setConfirmLeave(false); if (done) onReachedWebhook(); }} />
    </section>
  );
}

function Notice({ tone, children }: { tone: 'danger' | 'waiting' | 'success'; children: ReactNode }) {
  const Icon = tone === 'success' ? CheckCircle2 : tone === 'danger' ? CircleAlert : Clock3;
  return <p role="status" className={`hatif-onboarding__notice hatif-onboarding__notice--${tone}`}><Icon size={20} aria-hidden="true" /><span>{children}</span></p>;
}

function DetailsForm({ isAr, initial, reason, fieldError, mobileLocked, termsAccepted, submitLabel, onSubmit, extra }: {
  isAr: boolean; initial: Details; reason?: string; fieldError: string | null; mobileLocked: boolean; termsAccepted: boolean; submitLabel: string;
  onSubmit: (details: Details) => Promise<void>; extra?: ReactNode;
}) {
  const form = useStandardForm();
  const [d, setD] = useState<Details>(initial);
  const [terms, setTerms] = useState(termsAccepted);
  const [termsError, setTermsError] = useState(false);
  const [sizeError, setSizeError] = useState(false);
  const [busy, setBusy] = useState(false);
  const set = (key: keyof Details) => (value: string) => setD(previous => ({ ...previous, [key]: value }));
  const server = (field: string, ar: string, en: string) => fieldError === field ? (isAr ? ar : en) : undefined;
  // Every box, the team size and the terms are checked in one pass, so all their messages show at once (UI-S6-07).
  const submit = async () => {
    const sizeOk = !!d.business_size;
    const termsOk = mobileLocked || terms;
    setSizeError(!sizeOk);
    setTermsError(!termsOk);
    const boxesOk = form.check();
    if (!boxesOk || !sizeOk || !termsOk || busy) return;
    setBusy(true);
    try { await onSubmit(d); } finally { setBusy(false); }
  };
  return (
    <StandardForm form={form} onSubmit={() => void submit()} className="hatif-onboarding__form">
      <div className="hatif-onboarding__fields">
        <TextField label={isAr ? 'اسم الشركة بالعربية' : 'Company name in Arabic'} value={d.company_name_ar} onChange={set('company_name_ar')} maxLength={256}
          validate={value => !value.trim() && !d.company_name_en.trim() ? (isAr ? 'اكتب اسم الشركة بالعربية أو بالإنجليزية.' : 'Write the company name in Arabic or English.') : undefined} />
        <TextField label={isAr ? 'اسم الشركة بالإنجليزية' : 'Company name in English'} value={d.company_name_en} onChange={set('company_name_en')} maxLength={256} dir="ltr" />
        <TextField label={isAr ? 'رقم السجل (اختياري)' : 'CR number (optional)'} value={d.cr_number} onChange={value => set('cr_number')(latinDigits(value).replace(/\D/g, '').slice(0, 10))}
          inputMode="numeric" maxLength={10} dir="ltr"
          validate={value => !value || /^[0-9]{10}$/.test(value) ? undefined : (isAr ? 'السجل التجاري 10 أرقام.' : 'The CR number is 10 digits.')}
          error={server('cr_number', 'السجل التجاري 10 أرقام.', 'The CR number is 10 digits.')} />
        <TextField label={isAr ? 'اسم صاحب الحساب' : 'Account owner’s name'} value={d.owner_name} onChange={set('owner_name')} maxLength={100} required autoComplete="name" />
        <TextField label={isAr ? 'بريد صاحب الحساب' : 'Account owner’s email'} type="email" value={d.email} onChange={set('email')} maxLength={254} required dir="ltr" autoComplete="email"
          validate={value => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value.trim()) ? undefined : (isAr ? 'اكتب البريد بهذا الشكل: name@company.com' : 'Write the email like name@company.com')}
          error={server('email', 'اكتب بريداً صحيحاً.', 'Write a valid email.')} />
        {!mobileLocked && <PhoneField label={isAr ? 'جوال صاحب الحساب' : 'Account owner’s mobile'} value={d.mobile} onChange={set('mobile')} required
          hint={isAr ? 'يصله رمز التحقق عبر واتساب أو رسالة نصية.' : 'The code arrives by WhatsApp or text message.'}
          validate={value => phoneIsComplete(value) && /^\+9665\d{8}$/.test(value) ? undefined : (isAr ? 'اكتب جوالاً سعودياً يبدأ بـ 05.' : 'Write a Saudi mobile starting 05.')}
          error={server('mobile', 'اكتب جوالاً سعودياً يبدأ بـ 05.', 'Write a Saudi mobile starting 05.')} />}
      </div>
      <p className="hatif-onboarding__question" aria-hidden="true">{isAr ? 'عدد الموظفين' : 'Team size'}</p>
      <ChoiceButtons label={isAr ? 'عدد الموظفين' : 'Team size'} value={d.business_size}
        options={BUSINESS_SIZE_OPTIONS.map(o => ({ value: o.value, label: isAr ? o.ar : o.en }))} onChange={value => { set('business_size')(value); setSizeError(false); }} />
      {sizeError && <p className="hatif-onboarding__error" role="alert">{isAr ? 'اختر عدد الموظفين.' : 'Choose the team size.'}</p>}
      {!mobileLocked && (
        <div className="hatif-onboarding__terms">
          <input id="hatif-terms" type="checkbox" checked={terms} onChange={event => { setTerms(event.target.checked); setTermsError(false); }} aria-describedby={termsError ? 'hatif-terms-error' : undefined} />
          <label htmlFor="hatif-terms">{isAr ? <>قرأ صاحب الحساب <a href={HATIF_TERMS_URL} target="_blank" rel="noopener noreferrer">شروط خدمة هاتف</a> ووافق عليها.</> : <>The account owner read and accepted <a href={HATIF_TERMS_URL} target="_blank" rel="noopener noreferrer">Hatif’s terms of service</a>.</>}</label>
          {termsError && <p id="hatif-terms-error" className="hatif-onboarding__error" role="alert">{isAr ? 'لا يفتح هاتف الحساب قبل الموافقة على شروطه.' : 'Hatif opens the account only after its terms are accepted.'}</p>}
        </div>
      )}
      <div className="hatif-onboarding__actions">
        <Button tone="main" busy={busy} disabledReason={reason} onClick={() => void submit()}>{submitLabel}</Button>
        {extra}
      </div>
    </StandardForm>
  );
}

function CodeStep({ isAr, reason, codeError, onTyping, fieldError, sentTo, sentAt, channel, confirmLabel, onConfirm, onResend, extra }: {
  isAr: boolean; reason?: string; codeError: string | null; onTyping: () => void; fieldError: string | null; sentTo: ReactNode; sentAt: string; channel: string; confirmLabel: string;
  onConfirm: (code: string) => Promise<boolean>; onResend: () => Promise<void>; extra?: ReactNode;
}) {
  const form = useStandardForm();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const confirm = async () => {
    if (busy || !form.check()) return;
    setBusy(true);
    // The code stays in the box when Hatif refuses it, so the person can correct one digit (UI-S6-03).
    try { if (await onConfirm(code)) setCode(''); } finally { setBusy(false); }
  };
  const fieldText = fieldError === 'code' ? (isAr ? 'الرمز 4 أرقام.' : 'The code is 4 digits.') : undefined;
  return (
    <StandardForm form={form} onSubmit={() => void confirm()} className="hatif-onboarding__form">
      <p className="hatif-onboarding__text">{isAr ? <>أرسل هاتف رمزاً من 4 أرقام إلى {sentTo} {channel}.</> : <>Hatif sent a 4-digit code to {sentTo} {channel}.</>}</p>
      {sentAt && <p className="hatif-onboarding__meta" role="status">{isAr ? `آخر رمز أُرسل: ${sentAt}` : `Last code sent: ${sentAt}`}</p>}
      <TextField label={isAr ? 'الرمز' : 'Code'} value={code} onChange={value => { setCode(latinDigits(value).replace(/\D/g, '').slice(0, 4)); onTyping(); }} inputMode="numeric" autoComplete="one-time-code" maxLength={4} dir="ltr" required
        aria-describedby={codeError ? 'hatif-code-error' : undefined}
        validate={value => /^[0-9]{4}$/.test(value) ? undefined : (isAr ? 'الرمز 4 أرقام.' : 'The code is 4 digits.')}
        error={fieldText} className="hatif-onboarding__code" />
      {codeError && <p id="hatif-code-error" className="hatif-onboarding__error" role="alert">{codeError}</p>}
      <div className="hatif-onboarding__actions">
        <Button tone="main" busy={busy} disabledReason={reason} onClick={() => void confirm()}>{confirmLabel}</Button>
        <Button tone="quiet" onClick={onResend} disabledReason={reason}>{isAr ? 'إرسال الرمز مرة أخرى' : 'Send the code again'}</Button>
        {extra}
      </div>
    </StandardForm>
  );
}

function PlanStep({ isAr, plans, reason, current, linkWarning, onReload, onChoose, extra }: {
  isAr: boolean; plans: HatifPlanOption[] | null; reason?: string; current: string | null; linkWarning: boolean;
  onReload: () => Promise<void>; onChoose: (id: string) => Promise<void>; extra?: ReactNode;
}) {
  const [chosen, setChosen] = useState(current ?? '');
  useEffect(() => { if (!chosen && plans?.length) setChosen(plans[0]!.id); }, [plans, chosen]);
  // Without the plan permission the plans are not read; the step still shows its one action and why it is shut (W7).
  if (!plans && reason) return <div className="hatif-onboarding__actions"><Button tone="main" disabledReason={reason}>{isAr ? 'اختيار هذه الباقة' : 'Choose this plan'}</Button>{extra}</div>;
  if (!plans) return <><LoadingShapes variant="cards" rows={2} label={isAr ? 'جارٍ قراءة باقات هاتف' : 'Reading Hatif’s plans'} /><div className="hatif-onboarding__actions"><Button tone="quiet" onClick={onReload}>{isAr ? 'قراءة الباقات مرة أخرى' : 'Read the plans again'}</Button>{extra}</div></>;
  if (!plans.length) return <><p className="hatif-onboarding__text">{isAr ? 'لا يعرض هاتف أي باقة لحسابك الآن. يحتاج مساعدة من دعم وصّل.' : 'Hatif shows no plan for your account right now. Wassel support needs to help.'}</p><div className="hatif-onboarding__actions">{extra}</div></>;
  return (
    <div className="hatif-onboarding__form">
      {linkWarning && <LinkWarning isAr={isAr} />}
      <ul className="hatif-onboarding__choices" aria-label={isAr ? 'الباقات' : 'Plans'}>
        {plans.map(plan => (
          <li key={plan.id}>
            <button type="button" className="hatif-onboarding__choice" aria-pressed={chosen === plan.id} onClick={() => setChosen(plan.id)}>
              <span className="hatif-onboarding__choice-name">{isAr ? plan.nameAr || plan.nameEn : plan.nameEn || plan.nameAr}</span>
              <span className="hatif-onboarding__choice-value"><bdi className="hatif-onboarding__nowrap">{money(riyals(plan.price)!, isAr ? 'ar' : 'en')}</bdi> {billingCycleText(plan.billingCycleType, isAr)}</span>
              {plan.setupFee > 0 && <span className="hatif-onboarding__choice-meta">{isAr ? 'رسوم التأسيس' : 'Set-up fee'} <bdi className="hatif-onboarding__nowrap">{money(riyals(plan.setupFee)!, isAr ? 'ar' : 'en')}</bdi></span>}
            </button>
          </li>
        ))}
      </ul>
      <p className="hatif-onboarding__meta">{isAr ? 'الأسعار من هاتف قبل ضريبة القيمة المضافة. لا يُدفع شيء الآن.' : 'Prices come from Hatif, before VAT. Nothing is paid now.'}</p>
      <div className="hatif-onboarding__actions">
        <Button tone="main" onClick={() => onChoose(chosen)} disabledReason={reason ?? (chosen ? undefined : (isAr ? 'اختر باقة.' : 'Choose a plan.'))}>{isAr ? 'اختيار هذه الباقة' : 'Choose this plan'}</Button>
        {extra}
      </div>
    </div>
  );
}

function LinkWarning({ isAr }: { isAr: boolean }) {
  return <Notice tone="waiting">{isAr
    ? 'رابط الدفع الحالي يبقى صالحاً حتى تنتهي مدته. إن دُفع، تُعتمد باقته ورقمه هو، وليس ما تختاره الآن.'
    : 'The current payment link stays payable until it expires. If it is paid, its own plan and number count, not what you choose now.'}</Notice>;
}

function NumberStep({ isAr, numbers, view, reason, linkWarning, onSearch, onChoose, changePlan, extra }: {
  isAr: boolean; numbers: HatifNumberOption[] | null; view: OnboardingView; reason?: string; linkWarning: boolean;
  onSearch: (type: string, region: string | null) => Promise<void>; onChoose: (id: string, type: string, region: string | null) => Promise<void>;
  changePlan: ReactNode; extra?: ReactNode;
}) {
  const [type, setType] = useState(view.number_type ?? 'FixedNumber');
  const [region, setRegion] = useState(view.number_region ?? 'Riyadh');
  const [chosen, setChosen] = useState('');
  const regionFor = type === 'FixedNumber' ? region : null;
  // The numbers are listed as soon as the type (and region) are chosen.
  useEffect(() => { if (!reason) { setChosen(''); void onSearch(type, regionFor); } }, [type, regionFor]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="hatif-onboarding__form">
      {linkWarning && <LinkWarning isAr={isAr} />}
      <p className="hatif-onboarding__text">{isAr ? 'الباقة:' : 'Plan:'} <strong>{isAr ? view.plan_name_ar || view.plan_name_en : view.plan_name_en || view.plan_name_ar}</strong></p>
      <p className="hatif-onboarding__question" aria-hidden="true">{isAr ? 'نوع الرقم' : 'Number type'}</p>
      <ChoiceButtons label={isAr ? 'نوع الرقم' : 'Number type'} value={type} options={NUMBER_TYPE_OPTIONS.map(o => ({ value: o.value, label: isAr ? o.ar : o.en }))} onChange={setType} />
      {type === 'FixedNumber' && <p className="hatif-onboarding__question" aria-hidden="true">{isAr ? 'المنطقة' : 'Region'}</p>}
      {type === 'FixedNumber' && <ChoiceButtons label={isAr ? 'المنطقة' : 'Region'} value={region} options={REGION_OPTIONS.map(o => ({ value: o.value, label: isAr ? o.ar : o.en }))} onChange={setRegion} />}
      {numbers && !numbers.length && <p className="hatif-onboarding__text">{isAr ? 'لا أرقام متاحة من هذا النوع الآن. جرّب نوعاً أو منطقة أخرى.' : 'No numbers of this kind are free right now. Try another type or region.'}</p>}
      {numbers && numbers.length > 0 && (
        <ul className="hatif-onboarding__choices" aria-label={isAr ? 'الأرقام المتاحة' : 'Available numbers'}>
          {numbers.map(n => (
            <li key={n.id}><button type="button" className="hatif-onboarding__choice" aria-pressed={chosen === n.id} onClick={() => setChosen(n.id)}>
              <span className="hatif-onboarding__choice-name"><bdi dir="ltr" className="hatif-onboarding__nowrap">{numberText(n.number, phone)}</bdi></span>
            </button></li>
          ))}
        </ul>
      )}
      <p className="hatif-onboarding__meta">{isAr ? 'يُنشأ رابط الدفع فور اختيار الرقم، ويُحجز الرقم معه حتى تنتهي مدته.' : 'The payment link is made as soon as you choose, and holds the number until it expires.'}</p>
      <div className="hatif-onboarding__actions">
        <Button tone="main" onClick={() => onChoose(chosen, type, regionFor)} disabledReason={reason ?? (chosen ? undefined : (isAr ? 'اختر رقماً من القائمة.' : 'Choose a number from the list.'))}>{isAr ? 'اختيار هذا الرقم' : 'Choose this number'}</Button>
        {changePlan}
        {extra}
      </div>
    </div>
  );
}

function PaymentStep({ isAr, view, expired, makeReason, onCreate, onCheck, changes }: {
  isAr: boolean; view: OnboardingView; expired: boolean; makeReason?: string;
  onCreate: () => Promise<void>; onCheck: () => Promise<void>; changes: ReactNode;
}) {
  const lang = isAr ? 'ar' : 'en';
  const earlier = view.earlier_quotes ?? [];
  const summary = (
    <dl className="hatif-onboarding__summary">
      <div><dt>{isAr ? 'الباقة' : 'Plan'}</dt><dd>{isAr ? view.plan_name_ar || view.plan_name_en : view.plan_name_en || view.plan_name_ar}</dd></div>
      <div><dt>{isAr ? 'الرقم' : 'Number'}</dt><dd><bdi dir="ltr" className="hatif-onboarding__nowrap">{numberText(view.phone_number, phone)}</bdi></dd></div>
      {view.quote_total !== null && <>
        <div><dt>{isAr ? 'المبلغ' : 'Amount'}</dt><dd><bdi className="hatif-onboarding__nowrap">{money(riyals(view.quote_amount ?? 0)!, lang)}</bdi></dd></div>
        <div><dt>{isAr ? 'الضريبة' : 'VAT'}</dt><dd><bdi className="hatif-onboarding__nowrap">{money(riyals(view.quote_vat ?? 0)!, lang)}</bdi></dd></div>
        <div><dt>{isAr ? 'الإجمالي' : 'Total'}</dt><dd><strong><bdi className="hatif-onboarding__nowrap">{money(riyals(view.quote_total)!, lang)}</bdi></strong></dd></div>
      </>}
    </dl>
  );
  const earlierNote = earlier.length > 0 && (
    <p className="hatif-onboarding__meta">{isAr
      ? `روابط دفع سابقة ما زالت صالحة (${earlier.length}). إن دُفع أحدها، تُعتمد باقته ورقمه.`
      : `Earlier payment links are still payable (${earlier.length}). If one is paid, its plan and number count.`}</p>
  );
  const safety = <p className="hatif-onboarding__meta">{isAr ? 'تدفع في صفحة هاتف نفسها، في نافذة جديدة. لا يرى وصّل بيانات البطاقة ولا يأخذها.' : 'You pay on Hatif’s own page, in a new tab. Wassel never sees or takes card details.'}</p>;
  if (!view.payment_url || expired) return (
    <div className="hatif-onboarding__form">
      {summary}
      {expired && <Notice tone="waiting">{isAr ? 'انتهت مدة رابط الدفع ولم يُدفع شيء. أنشئ رابطاً جديداً.' : 'The payment link expired and nothing was paid. Make a new one.'}</Notice>}
      {earlierNote}
      {safety}
      <div className="hatif-onboarding__actions">
        <Button tone="main" onClick={onCreate} disabledReason={makeReason}>{expired ? (isAr ? 'إنشاء رابط دفع جديد' : 'Make a new payment link') : (isAr ? 'إنشاء رابط الدفع' : 'Make the payment link')}</Button>
        {changes}
      </div>
    </div>
  );
  return (
    <div className="hatif-onboarding__form">
      {summary}
      <p className="hatif-onboarding__status"><StatusChip tone="quiet">{isAr ? 'بانتظار الدفع' : 'Waiting for payment'}</StatusChip>
        <span>{isAr ? 'يتحدّث هذا تلقائياً بعد الدفع.' : 'This updates by itself after you pay.'}</span></p>
      {view.quote_expires_at && <p className="hatif-onboarding__meta">{isAr ? 'ينتهي الرابط ' : 'The link ends '}<bdi>{when(view.quote_expires_at, isAr)}</bdi></p>}
      {earlierNote}
      {safety}
      {/* Reading or paying changes nothing in Wassel, so anyone who can see this step may do it; changing needs the step's permission (UI-S6-05). */}
      <div className="hatif-onboarding__actions">
        <a className="standard-button standard-button--main hatif-onboarding__link" href={view.payment_url} target="_blank" rel="noopener noreferrer">
          <ExternalLink size={20} aria-hidden="true" /><span>{isAr ? 'ادفع في صفحة هاتف' : 'Pay on Hatif’s page'}</span>
        </a>
        <Button tone="secondary" onClick={onCheck}>{isAr ? 'دفعت، تحقّق الآن' : 'I paid, check now'}</Button>
        {changes}
      </div>
    </div>
  );
}

function ContractStep({ isAr, view, reason, onOpen, onCheck, extra }: { isAr: boolean; view: OnboardingView; reason?: string; onOpen: () => Promise<void>; onCheck: () => Promise<void>; extra?: ReactNode }) {
  if (!view.activation_url) return (
    <div className="hatif-onboarding__form">
      <Notice tone="success">{isAr ? 'وصلت الدفعة إلى هاتف.' : 'Hatif received the payment.'}</Notice>
      <p className="hatif-onboarding__text">{isAr ? 'آخر ما يطلبه هاتف: يوقّع صاحب الحساب عقد الرقم في صفحة هاتف. لم يجهز رابط العقد بعد؛ جرّب مرة أخرى.' : 'Hatif’s last request: the account owner signs the number contract on Hatif’s page. The contract link is not ready yet; try again.'}</p>
      <div className="hatif-onboarding__actions"><Button tone="main" onClick={onOpen} disabledReason={reason}>{isAr ? 'تجهيز رابط العقد' : 'Get the contract link'}</Button>{extra}</div>
    </div>
  );
  return (
    <div className="hatif-onboarding__form">
      <Notice tone="success">{isAr ? 'وصلت الدفعة إلى هاتف.' : 'Hatif received the payment.'}</Notice>
      <p className="hatif-onboarding__status"><StatusChip tone="quiet">{isAr ? 'بانتظار توقيعك' : 'Waiting for your signature'}</StatusChip>
        <span>{isAr ? 'يتحدّث هذا تلقائياً بعد التوقيع.' : 'This updates by itself after signing.'}</span></p>
      <div className="hatif-onboarding__actions">
        <a className="standard-button standard-button--main hatif-onboarding__link" href={view.activation_url} target="_blank" rel="noopener noreferrer">
          <ExternalLink size={20} aria-hidden="true" /><span>{isAr ? 'وقّع العقد في صفحة هاتف' : 'Sign the contract on Hatif’s page'}</span>
        </a>
        <Button tone="secondary" onClick={onCheck}>{isAr ? 'وقّعت، تحقّق الآن' : 'I signed, check now'}</Button>
        {extra}
      </div>
    </div>
  );
}
