// Settings → Calling: open a Hatif account from inside Wassel, step by step (Sales V1 S6). Shown only while
// the onboarding switch is on (config/telephony.json partnerOnboarding, off by default; onboardingOn()). Every step's state
// comes from the server, so a reload resumes where the person stopped. Wassel never sees card details: payment and
// the contract happen on Hatif's own pages, opened in a new tab.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { CheckCircle2, CircleAlert, Clock3, ExternalLink, Phone } from 'lucide-react';
import config from '../../../../config/telephony.json';
import { useHas } from '@/lib/access/useAccess';
import { Button } from '@/components/ui/standard/Button';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { StatusChip } from '@/components/ui/standard/Chips';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { PhoneField, phoneIsComplete, StandardForm, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { LoadingShapes } from '@/components/ui/standard/States';
import { latinDigits, money, phone } from '@/components/ui/standard/format';
import { onboardingRequest, OnboardingApiError, type OnboardingResponse } from './onboardingApi';
import {
  billingCycleText, BUSINESS_SIZE_OPTIONS, numberText, currentStep, failureText, missingPermissionText, NEEDS_HELP_TEXT, NUMBER_TYPE_OPTIONS, REGION_OPTIONS, riyals,
  STEP_PERMISSION, stepStates, stepTitle, waitingForHatif,
  type HatifNumberOption, type HatifPlanOption, type OnboardingState, type OnboardingView, type StepState,
} from './onboarding';
import '@/components/ui/standard/tokens.css';
import './HatifOnboarding.css';

interface Props {
  isAr: boolean;
  /** The step after the contract is the existing wizard's guided webhook; the page shows it once this fires. */
  onReachedWebhook: () => void;
  /** True while the onboarding owns the page (before the webhook step), so the page hides the manual wizard. */
  onActive?: (active: boolean) => void;
  /** How often payment and contract are re-read while the person is on Hatif's page. */
  pollMs?: number;
}

// ASSUMED — confirm with Hatif: the page that holds Hatif's terms of service. The reference only says the customer
// must have accepted them; it gives no address.
const HATIF_TERMS_URL = 'https://hatif.io';

const CHIP: Record<StepState, { tone: 'success' | 'sand' | 'danger' | 'quiet'; ar: string; en: string } | null> = {
  done: { tone: 'success', ar: 'تم', en: 'Done' },
  current: { tone: 'sand', ar: 'الآن', en: 'Now' },
  waiting_hatif: { tone: 'quiet', ar: 'بانتظار هاتف', en: 'Waiting for Hatif' },
  needs_help: { tone: 'danger', ar: 'يحتاج مساعدة', en: 'Needs help' },
  later: null,
};

type Details = { company_name_ar: string; company_name_en: string; cr_number: string; business_size: string; owner_name: string; email: string; mobile: string };
const fromView = (view: OnboardingView | null): Details => ({
  company_name_ar: view?.company_name_ar ?? '', company_name_en: view?.company_name_en ?? '', cr_number: view?.cr_number ?? '',
  business_size: view?.business_size ? String(view.business_size) : '', owner_name: view?.owner_name ?? '', email: view?.email ?? '', mobile: view?.mobile ?? '',
});

export default function HatifOnboarding({ isAr, onReachedWebhook, onActive, pollMs = config.partnerOnboarding.statusPollSeconds * 1000 }: Props) {
  const may = {
    'calls.connection_manage.hatif_register': useHas('technical', 'calls.connection_manage.hatif_register'),
    'calls.connection_manage.hatif_plan': useHas('technical', 'calls.connection_manage.hatif_plan'),
    'calls.connection_manage.hatif_number': useHas('technical', 'calls.connection_manage.hatif_number'),
    'calls.connection_manage.hatif_contract': useHas('technical', 'calls.connection_manage.hatif_contract'),
    'calls.connection_manage': useHas('technical', 'calls.connection_manage'),
  };
  const [state, setState] = useState<OnboardingState | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [starting, setStarting] = useState(false);
  const [failure, setFailure] = useState<{ code: string; attempt: number; retry: (() => Promise<void>) | null } | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [plans, setPlans] = useState<HatifPlanOption[] | null>(null);
  const [numbers, setNumbers] = useState<HatifNumberOption[] | null>(null);
  const [expired, setExpired] = useState(false);
  const [editing, setEditing] = useState<'details' | 'plan' | 'number' | null>(null);
  const attempt = useRef(0);
  const reachedWebhook = useRef(false);
  const view = state?.onboarding ?? null;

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

  /** Runs one action; a refusal keeps what was typed and says what happened (W4, P5.3). */
  const run = useCallback(async (action: string, payload: Record<string, unknown> = {}): Promise<OnboardingResponse | null> => {
    setFieldError(null);
    try {
      const result = await onboardingRequest(action, payload);
      if (result.state) setState(result.state);
      setFailure(null);
      return result;
    } catch (error) {
      const code = error instanceof OnboardingApiError ? error.code : 'request_failed';
      if (error instanceof OnboardingApiError && error.state) setState(error.state);
      if (code === 'invalid_input' && error instanceof OnboardingApiError) { setFieldError(error.field); return null; }
      attempt.current += 1;
      setFailure({ code, attempt: attempt.current, retry: async () => { await run(action, payload); } });
      return null;
    }
  }, []);

  const step = currentStep(view);
  const polling = (step === 'payment' && !!view?.payment_url && !view.paid && !expired) || (step === 'contract' && !!view?.activation_url && !view.contract_signed);
  useEffect(() => {
    if (!polling) return;
    const timer = window.setInterval(() => {
      void onboardingRequest(step === 'payment' ? 'check_payment' : 'check_contract').then(result => {
        if (result.state) setState(result.state);
        if (result.expired) setExpired(true);
      }).catch(() => undefined);
    }, pollMs);
    return () => window.clearInterval(timer);
  }, [polling, step, pollMs]);
  useEffect(() => {
    if (step === 'plan' && !plans && may['calls.connection_manage.hatif_plan']) void run('plans').then(result => { if (result?.plans) setPlans(result.plans); });
  }, [step, plans, may['calls.connection_manage.hatif_plan'], run]); // eslint-disable-line react-hooks/exhaustive-deps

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
          </div>
        </div>
        <Button tone="secondary" onClick={() => setStarting(true)} disabledReason={may['calls.connection_manage.hatif_register'] ? undefined : missingPermissionText('calls.connection_manage.hatif_register', isAr)}>
          {isAr ? 'افتح حساب هاتف' : 'Open a Hatif account'}
        </Button>
      </section>
    );
  }

  const states = stepStates(view);
  const needed = STEP_PERMISSION[step];
  const allowed = may[needed];
  const reason = allowed ? undefined : missingPermissionText(needed, isAr);
  const waiting = waitingForHatif(view?.last_error);

  return (
    <section className="hatif-onboarding" aria-labelledby="hatif-onboarding-title" dir={isAr ? 'rtl' : 'ltr'}>
      <h2 id="hatif-onboarding-title" className="hatif-onboarding__title">{isAr ? 'فتح حساب هاتف' : 'Open a Hatif account'}</h2>
      <p className="hatif-onboarding__text">{isAr ? 'يمكنك إغلاق الصفحة في أي وقت؛ ستعود إلى الخطوة نفسها.' : 'You can leave at any time; you will come back to the same step.'}</p>
      <div className="hatif-onboarding__layout">
        <p className="hatif-onboarding__progress">
          {(() => { const i = states.findIndex(x => x.state !== 'done'); const n = i < 0 ? states.length : i + 1; const s = states[n - 1]!.state;
            return <>{isAr ? <>الخطوة <bdi>{n}</bdi> من <bdi>{states.length}</bdi></> : <>Step <bdi>{n}</bdi> of <bdi>{states.length}</bdi></>}
              {CHIP[s] && s !== 'current' && <StatusChip tone={CHIP[s]!.tone}>{isAr ? CHIP[s]!.ar : CHIP[s]!.en}</StatusChip>}</>; })()}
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
          {!failure && view?.needs_help && <Notice tone="danger">{NEEDS_HELP_TEXT[isAr ? 0 : 1]}</Notice>}
          {/* What Hatif last said, kept on the server so it is still here after a reload (a mistyped code is not repeated). */}
          {!failure && !view?.needs_help && view?.last_error && !['wrong_code', 'too_many_codes'].includes(view.last_error)
            && <Notice tone={waiting ? 'waiting' : 'danger'}>{failureText(view.last_error, isAr)}</Notice>}
          {(step === 'details' || editing === 'details') && (
            <DetailsForm isAr={isAr} initial={fromView(view)} reason={reason} fieldError={fieldError} mobileLocked={false}
              submitLabel={isAr ? 'إرسال رمز الجوال' : 'Send the mobile code'}
              onSubmit={async details => { const ok = await run('register', { ...details, business_size: Number(details.business_size), terms_accepted: true }); if (ok) setEditing(null); }}
              onCancel={editing === 'details' ? () => setEditing(null) : view ? () => run('cancel').then(() => setStarting(false)) : () => setStarting(false)}
              cancelLabel={editing === 'details' ? (isAr ? 'رجوع إلى الرمز' : 'Back to the code') : (isAr ? 'إلغاء التسجيل' : 'Cancel the registration')} />
          )}
          {step === 'mobile_code' && editing !== 'details' && view && (
            <CodeStep isAr={isAr} reason={reason} fieldError={fieldError}
              sentTo={<bdi dir="ltr">{phone(view.mobile ?? '')}</bdi>} channel={isAr ? 'عبر واتساب أو رسالة نصية' : 'by WhatsApp or text message'}
              confirmLabel={isAr ? 'تأكيد رمز الجوال' : 'Confirm the mobile code'}
              onConfirm={code => run('verify_mobile_code', { code }).then(() => undefined)}
              onResend={() => run('resend_mobile_code').then(() => undefined)}
              extra={<Button tone="quiet" onClick={() => setEditing('details')} disabledReason={reason}>{isAr ? 'تعديل البيانات أو الجوال' : 'Change the details or mobile'}</Button>} />
          )}
          {step === 'email_code' && view && !view.email_code_sent_at && (
            <>
              <p className="hatif-onboarding__text">{isAr ? 'تأكّد الجوال. صحّح البيانات إن رفضها هاتف، ثم أرسل رمز البريد.' : 'The mobile is confirmed. Correct the details if Hatif refused them, then send the email code.'}</p>
              <DetailsForm isAr={isAr} initial={fromView(view)} reason={reason} fieldError={fieldError} mobileLocked
                submitLabel={isAr ? 'إرسال رمز البريد' : 'Send the email code'}
                onSubmit={async details => { const saved = await run('update_details', { ...details, business_size: Number(details.business_size) }); if (saved) await run('send_email_code'); }} />
            </>
          )}
          {step === 'email_code' && view?.email_code_sent_at && !view.email_verified && (
            <CodeStep isAr={isAr} reason={reason} fieldError={fieldError}
              sentTo={<bdi dir="ltr">{view.email}</bdi>} channel={isAr ? 'إلى البريد' : 'by email'}
              confirmLabel={isAr ? 'تأكيد رمز البريد وإنشاء الحساب' : 'Confirm the email code and create the account'}
              onConfirm={code => run('verify_email_code', { code }).then(() => undefined)}
              onResend={() => run('send_email_code').then(() => undefined)} />
          )}
          {step === 'key' && (
            <>
              <p className="hatif-onboarding__text">{isAr ? 'تأكّد الرمزان. ينشئ هاتف الحساب الآن، ويحفظ وصّل مفتاح الربط في خزنة شركتك دون أن يظهر لأحد.' : 'Both codes are confirmed. Hatif creates the account now, and Wassel keeps the connection key in your company’s vault without showing it to anyone.'}</p>
              <Button tone="main" onClick={() => run('complete').then(() => undefined)} disabledReason={reason}>{isAr ? 'إنشاء حساب هاتف' : 'Create the Hatif account'}</Button>
            </>
          )}
          {(step === 'plan' || editing === 'plan') && (
            <PlanStep isAr={isAr} plans={plans} reason={allowed || editing === 'plan' ? (may['calls.connection_manage.hatif_plan'] ? undefined : missingPermissionText('calls.connection_manage.hatif_plan', isAr)) : reason}
              current={view?.plan_id ?? null}
              onReload={() => run('plans').then(result => { if (result?.plans) setPlans(result.plans); })}
              onChoose={id => run('choose_plan', { plan_id: id }).then(result => { if (result) { setEditing(null); setNumbers(null); } })} />
          )}
          {(step === 'number' || editing === 'number') && editing !== 'plan' && view && (
            <NumberStep isAr={isAr} numbers={numbers} view={view} reason={may['calls.connection_manage.hatif_number'] ? undefined : missingPermissionText('calls.connection_manage.hatif_number', isAr)}
              onSearch={(type, region) => run('numbers', { number_type: type, region }).then(result => { setNumbers(result?.numbers ?? null); })}
              onChoose={(id, type, region) => run('choose_number', { phone_number_id: id, number_type: type, region }).then(result => { if (result) setEditing(null); })}
              onChangePlan={() => { setEditing('plan'); void run('plans').then(result => { if (result?.plans) setPlans(result.plans); }); }} />
          )}
          {step === 'payment' && !editing && view && (
            <PaymentStep isAr={isAr} view={view} reason={reason} expired={expired}
              onCreate={() => run('create_payment_link').then(() => setExpired(false))}
              onCheck={() => run('check_payment').then(result => { if (result?.expired) setExpired(true); })}
              onChangeNumber={() => setEditing('number')}
              onChangePlan={() => { setEditing('plan'); void run('plans').then(result => { if (result?.plans) setPlans(result.plans); }); }} />
          )}
          {step === 'contract' && view && (
            <ContractStep isAr={isAr} view={view} reason={reason}
              onOpen={() => run('contract_link').then(() => undefined)}
              onCheck={() => run('check_contract').then(() => undefined)} />
          )}
          {step === 'webhook' && view && (
            <>
              <Notice tone="success">{view.number_active
                ? (isAr ? <>وُقِّع العقد والرقم <bdi dir="ltr">{numberText(view.phone_number, phone)}</bdi> يعمل.</> : <>The contract is signed and <bdi dir="ltr">{numberText(view.phone_number, phone)}</bdi> is working.</>)
                : (isAr ? 'وُقِّع العقد. يراجع هاتف الرقم ويجري اختبار الاتصال الصادر؛ يمكنك المتابعة الآن.' : 'The contract is signed. Hatif is reviewing the number and testing outgoing calls; you can carry on now.')}</Notice>
              <p className="hatif-onboarding__text">{isAr ? 'الخطوة الأخيرة يدوية لأن هاتف لا يتيحها بالربط بعد: الصق عنوان المكالمات ومفتاح التوقيع في قناة هاتف، كما يرشدك ربط الاتصال أدناه.' : 'The last step is by hand because Hatif does not offer it through the API yet: paste the call address and signing key into the Hatif channel, as the phone connection below guides you.'}</p>
            </>
          )}
        </div>
      </div>
    </section>
  );
}

function Notice({ tone, children }: { tone: 'danger' | 'waiting' | 'success'; children: ReactNode }) {
  const Icon = tone === 'success' ? CheckCircle2 : tone === 'danger' ? CircleAlert : Clock3;
  return <p role="status" className={`hatif-onboarding__notice hatif-onboarding__notice--${tone}`}><Icon size={20} aria-hidden="true" /><span>{children}</span></p>;
}

function DetailsForm({ isAr, initial, reason, fieldError, mobileLocked, submitLabel, onSubmit, onCancel, cancelLabel }: {
  isAr: boolean; initial: Details; reason?: string; fieldError: string | null; mobileLocked: boolean; submitLabel: string;
  onSubmit: (details: Details) => Promise<void>; onCancel?: () => void; cancelLabel?: string;
}) {
  const form = useStandardForm();
  const [d, setD] = useState<Details>(initial);
  const [terms, setTerms] = useState(false);
  const [termsError, setTermsError] = useState(false);
  const [sizeError, setSizeError] = useState(false);
  const set = (key: keyof Details) => (value: string) => setD(previous => ({ ...previous, [key]: value }));
  const server = (field: string, ar: string, en: string) => fieldError === field ? (isAr ? ar : en) : undefined;
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    const sizeOk = !!d.business_size;
    setSizeError(!sizeOk);
    setTermsError(!mobileLocked && !terms);
    if (!form.check() || !sizeOk || (!mobileLocked && !terms) || busy) return;
    setBusy(true);
    try { await onSubmit(d); } finally { setBusy(false); }
  };
  return (
    <StandardForm form={form} onSubmit={() => void submit()} className="hatif-onboarding__form">
      <div className="hatif-onboarding__fields">
        <TextField label={isAr ? 'اسم الشركة بالعربية' : 'Company name in Arabic'} value={d.company_name_ar} onChange={set('company_name_ar')} maxLength={256}
          validate={value => !value.trim() && !d.company_name_en.trim() ? (isAr ? 'اكتب اسم الشركة بالعربية أو بالإنجليزية.' : 'Write the company name in Arabic or English.') : undefined} />
        <TextField label={isAr ? 'اسم الشركة بالإنجليزية' : 'Company name in English'} value={d.company_name_en} onChange={set('company_name_en')} maxLength={256} dir="ltr" />
        <TextField label={isAr ? 'رقم السجل التجاري (اختياري)' : 'Commercial registration number (optional)'} value={d.cr_number} onChange={value => set('cr_number')(latinDigits(value).replace(/\D/g, ''))}
          inputMode="numeric" maxLength={32} dir="ltr"
          error={server('cr_number', 'السجل التجاري أرقام فقط.', 'The CR number is digits only.')} />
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
        <Button tone="main" type="submit" busy={busy} disabledReason={reason}>{submitLabel}</Button>
        {onCancel && <Button tone="quiet" onClick={onCancel}>{cancelLabel}</Button>}
      </div>
    </StandardForm>
  );
}

function CodeStep({ isAr, reason, fieldError, sentTo, channel, confirmLabel, onConfirm, onResend, extra }: {
  isAr: boolean; reason?: string; fieldError: string | null; sentTo: ReactNode; channel: string; confirmLabel: string;
  onConfirm: (code: string) => Promise<void>; onResend: () => Promise<void>; extra?: ReactNode;
}) {
  const form = useStandardForm();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    try { await onConfirm(code); setCode(''); } finally { setBusy(false); }
  };
  return (
    <StandardForm form={form} onSubmit={() => void confirm()} className="hatif-onboarding__form">
      <p className="hatif-onboarding__text">{isAr ? <>أرسل هاتف رمزاً من 4 أرقام إلى {sentTo} {channel}.</> : <>Hatif sent a 4-digit code to {sentTo} {channel}.</>}</p>
      <TextField label={isAr ? 'الرمز' : 'Code'} value={code} onChange={value => setCode(latinDigits(value).replace(/\D/g, '').slice(0, 4))} inputMode="numeric" autoComplete="one-time-code" maxLength={4} dir="ltr" required
        validate={value => /^[0-9]{4}$/.test(value) ? undefined : (isAr ? 'الرمز 4 أرقام.' : 'The code is 4 digits.')}
        error={fieldError === 'code' ? (isAr ? 'الرمز 4 أرقام.' : 'The code is 4 digits.') : undefined} className="hatif-onboarding__code" />
      <div className="hatif-onboarding__actions">
        <Button tone="main" type="submit" busy={busy} disabledReason={reason}>{confirmLabel}</Button>
        <Button tone="quiet" onClick={onResend} disabledReason={reason}>{isAr ? 'إرسال الرمز مرة أخرى' : 'Send the code again'}</Button>
        {extra}
      </div>
    </StandardForm>
  );
}

function PlanStep({ isAr, plans, reason, current, onReload, onChoose }: {
  isAr: boolean; plans: HatifPlanOption[] | null; reason?: string; current: string | null; onReload: () => Promise<void>; onChoose: (id: string) => Promise<void>;
}) {
  const [chosen, setChosen] = useState(current ?? '');
  useEffect(() => { if (!chosen && plans?.length) setChosen(plans[0]!.id); }, [plans, chosen]);
  // Without the plan permission the plans are not read; the step still shows its one action and why it is shut (W7).
  if (!plans && reason) return <div className="hatif-onboarding__actions"><Button tone="main" disabledReason={reason}>{isAr ? 'اختيار هذه الباقة' : 'Choose this plan'}</Button></div>;
  if (!plans) return <><LoadingShapes variant="cards" rows={2} label={isAr ? 'جارٍ قراءة باقات هاتف' : 'Reading Hatif’s plans'} /><Button tone="quiet" onClick={onReload} disabledReason={reason}>{isAr ? 'قراءة الباقات مرة أخرى' : 'Read the plans again'}</Button></>;
  if (!plans.length) return <p className="hatif-onboarding__text">{isAr ? 'لا يعرض هاتف أي باقة لحسابك الآن. يحتاج مساعدة من دعم وصّل.' : 'Hatif shows no plan for your account right now. Wassel support needs to help.'}</p>;
  return (
    <div className="hatif-onboarding__form">
      <ul className="hatif-onboarding__choices" aria-label={isAr ? 'الباقات' : 'Plans'}>
        {plans.map(plan => (
          <li key={plan.id}>
            <button type="button" className="hatif-onboarding__choice" aria-pressed={chosen === plan.id} onClick={() => setChosen(plan.id)}>
              <span className="hatif-onboarding__choice-name">{isAr ? plan.nameAr || plan.nameEn : plan.nameEn || plan.nameAr}</span>
              <span className="hatif-onboarding__choice-value"><bdi>{money(riyals(plan.price)!, isAr ? 'ar' : 'en')}</bdi> {billingCycleText(plan.billingCycleType, isAr)}</span>
              {plan.setupFee > 0 && <span className="hatif-onboarding__choice-meta">{isAr ? 'رسوم التأسيس' : 'Set-up fee'} <bdi>{money(riyals(plan.setupFee)!, isAr ? 'ar' : 'en')}</bdi></span>}
            </button>
          </li>
        ))}
      </ul>
      <p className="hatif-onboarding__meta">{isAr ? 'الأسعار من هاتف قبل ضريبة القيمة المضافة. لا يُدفع شيء الآن.' : 'Prices come from Hatif, before VAT. Nothing is paid now.'}</p>
      <div className="hatif-onboarding__actions">
        <Button tone="main" onClick={() => onChoose(chosen)} disabledReason={reason ?? (chosen ? undefined : (isAr ? 'اختر باقة.' : 'Choose a plan.'))}>{isAr ? 'اختيار هذه الباقة' : 'Choose this plan'}</Button>
      </div>
    </div>
  );
}

function NumberStep({ isAr, numbers, view, reason, onSearch, onChoose, onChangePlan }: {
  isAr: boolean; numbers: HatifNumberOption[] | null; view: OnboardingView; reason?: string;
  onSearch: (type: string, region: string | null) => Promise<void>; onChoose: (id: string, type: string, region: string | null) => Promise<void>; onChangePlan: () => void;
}) {
  const [type, setType] = useState(view.number_type ?? 'FixedNumber');
  const [region, setRegion] = useState(view.number_region ?? 'Riyadh');
  const [chosen, setChosen] = useState('');
  const regionFor = type === 'FixedNumber' ? region : null;
  return (
    <div className="hatif-onboarding__form">
      <p className="hatif-onboarding__text">{isAr ? 'الباقة:' : 'Plan:'} <strong>{isAr ? view.plan_name_ar || view.plan_name_en : view.plan_name_en || view.plan_name_ar}</strong></p>
      <p className="hatif-onboarding__question" aria-hidden="true">{isAr ? 'نوع الرقم' : 'Number type'}</p>
      <ChoiceButtons label={isAr ? 'نوع الرقم' : 'Number type'} value={type} options={NUMBER_TYPE_OPTIONS.map(o => ({ value: o.value, label: isAr ? o.ar : o.en }))} onChange={value => { setType(value); setChosen(''); }} />
      {type === 'FixedNumber' && <p className="hatif-onboarding__question" aria-hidden="true">{isAr ? 'المنطقة' : 'Region'}</p>}
      {type === 'FixedNumber' && <ChoiceButtons label={isAr ? 'المنطقة' : 'Region'} value={region} options={REGION_OPTIONS.map(o => ({ value: o.value, label: isAr ? o.ar : o.en }))} onChange={value => { setRegion(value); setChosen(''); }} />}
      <Button tone="secondary" onClick={() => onSearch(type, regionFor)} disabledReason={reason}>{isAr ? 'عرض الأرقام المتاحة' : 'Show available numbers'}</Button>
      {numbers && !numbers.length && <p className="hatif-onboarding__text">{isAr ? 'لا أرقام متاحة من هذا النوع الآن. جرّب نوعاً أو منطقة أخرى.' : 'No numbers of this kind are free right now. Try another type or region.'}</p>}
      {numbers && numbers.length > 0 && (
        <ul className="hatif-onboarding__choices" aria-label={isAr ? 'الأرقام المتاحة' : 'Available numbers'}>
          {numbers.map(n => (
            <li key={n.id}><button type="button" className="hatif-onboarding__choice" aria-pressed={chosen === n.id} onClick={() => setChosen(n.id)}>
              <span className="hatif-onboarding__choice-name"><bdi dir="ltr">{numberText(n.number, phone)}</bdi></span>
            </button></li>
          ))}
        </ul>
      )}
      <p className="hatif-onboarding__meta">{isAr ? 'يُحجز الرقم مع رابط الدفع حتى تنتهي مدته.' : 'The number is held with the payment link until it expires.'}</p>
      <div className="hatif-onboarding__actions">
        <Button tone="main" onClick={() => onChoose(chosen, type, regionFor)} disabledReason={reason ?? (chosen ? undefined : (isAr ? 'اعرض الأرقام واختر رقماً.' : 'Show the numbers and choose one.'))}>{isAr ? 'اختيار هذا الرقم' : 'Choose this number'}</Button>
        <Button tone="quiet" onClick={onChangePlan}>{isAr ? 'تغيير الباقة' : 'Change the plan'}</Button>
      </div>
    </div>
  );
}

function PaymentStep({ isAr, view, reason, expired, onCreate, onCheck, onChangeNumber, onChangePlan }: {
  isAr: boolean; view: OnboardingView; reason?: string; expired: boolean;
  onCreate: () => Promise<void>; onCheck: () => Promise<void>; onChangeNumber: () => void; onChangePlan: () => void;
}) {
  const lang = isAr ? 'ar' : 'en';
  const summary = (
    <dl className="hatif-onboarding__summary">
      <div><dt>{isAr ? 'الباقة' : 'Plan'}</dt><dd>{isAr ? view.plan_name_ar || view.plan_name_en : view.plan_name_en || view.plan_name_ar}</dd></div>
      <div><dt>{isAr ? 'الرقم' : 'Number'}</dt><dd><bdi dir="ltr">{numberText(view.phone_number, phone)}</bdi></dd></div>
      {view.quote_total !== null && <>
        <div><dt>{isAr ? 'المبلغ' : 'Amount'}</dt><dd><bdi>{money(riyals(view.quote_amount ?? 0)!, lang)}</bdi></dd></div>
        <div><dt>{isAr ? 'الضريبة' : 'VAT'}</dt><dd><bdi>{money(riyals(view.quote_vat ?? 0)!, lang)}</bdi></dd></div>
        <div><dt>{isAr ? 'الإجمالي' : 'Total'}</dt><dd><strong><bdi>{money(riyals(view.quote_total)!, lang)}</bdi></strong></dd></div>
      </>}
    </dl>
  );
  const changes = <>
    <Button tone="quiet" onClick={onChangeNumber}>{isAr ? 'تغيير الرقم' : 'Change the number'}</Button>
    <Button tone="quiet" onClick={onChangePlan}>{isAr ? 'تغيير الباقة' : 'Change the plan'}</Button>
  </>;
  if (!view.payment_url || expired) return (
    <div className="hatif-onboarding__form">
      {summary}
      {expired && <Notice tone="waiting">{isAr ? 'انتهت مدة رابط الدفع ولم يُدفع شيء. أنشئ رابطاً جديداً.' : 'The payment link expired and nothing was paid. Make a new one.'}</Notice>}
      <p className="hatif-onboarding__meta">{isAr ? 'يدفع العميل في صفحة هاتف نفسها. لا يرى وصّل بيانات البطاقة ولا يأخذها.' : 'You pay on Hatif’s own page. Wassel never sees or takes card details.'}</p>
      <div className="hatif-onboarding__actions">
        <Button tone="main" onClick={onCreate} disabledReason={reason}>{expired ? (isAr ? 'إنشاء رابط دفع جديد' : 'Make a new payment link') : (isAr ? 'إنشاء رابط الدفع' : 'Make the payment link')}</Button>
        {changes}
      </div>
    </div>
  );
  return (
    <div className="hatif-onboarding__form">
      {summary}
      <p className="hatif-onboarding__status"><StatusChip tone="quiet">{isAr ? 'بانتظار الدفع' : 'Waiting for payment'}</StatusChip>
        <span>{isAr ? 'يتحدّث هذا تلقائياً بعد الدفع.' : 'This updates by itself after you pay.'}</span></p>
      <p className="hatif-onboarding__meta">{isAr ? 'تُفتح صفحة هاتف في نافذة جديدة. لا يرى وصّل بيانات البطاقة ولا يأخذها.' : 'Hatif’s page opens in a new tab. Wassel never sees or takes card details.'}</p>
      <div className="hatif-onboarding__actions">
        <a className="standard-button standard-button--main hatif-onboarding__link" href={view.payment_url} target="_blank" rel="noopener noreferrer">
          <ExternalLink size={20} aria-hidden="true" /><span>{isAr ? 'ادفع في صفحة هاتف' : 'Pay on Hatif’s page'}</span>
        </a>
        <Button tone="secondary" onClick={onCheck} disabledReason={reason}>{isAr ? 'دفعت، تحقّق الآن' : 'I paid, check now'}</Button>
        {changes}
      </div>
    </div>
  );
}

function ContractStep({ isAr, view, reason, onOpen, onCheck }: { isAr: boolean; view: OnboardingView; reason?: string; onOpen: () => Promise<void>; onCheck: () => Promise<void> }) {
  if (!view.activation_url) return (
    <div className="hatif-onboarding__form">
      <Notice tone="success">{isAr ? 'وصلت الدفعة إلى هاتف.' : 'Hatif received the payment.'}</Notice>
      <p className="hatif-onboarding__text">{isAr ? 'آخر ما يطلبه هاتف: يوقّع صاحب الحساب عقد الرقم في صفحة هاتف.' : 'Hatif’s last request: the account owner signs the number contract on Hatif’s page.'}</p>
      <div className="hatif-onboarding__actions"><Button tone="main" onClick={onOpen} disabledReason={reason}>{isAr ? 'تجهيز رابط العقد' : 'Get the contract link'}</Button></div>
    </div>
  );
  return (
    <div className="hatif-onboarding__form">
      <p className="hatif-onboarding__status"><StatusChip tone="quiet">{isAr ? 'بانتظار توقيعك' : 'Waiting for your signature'}</StatusChip>
        <span>{isAr ? 'يتحدّث هذا تلقائياً بعد التوقيع.' : 'This updates by itself after signing.'}</span></p>
      <div className="hatif-onboarding__actions">
        <a className="standard-button standard-button--main hatif-onboarding__link" href={view.activation_url} target="_blank" rel="noopener noreferrer">
          <ExternalLink size={20} aria-hidden="true" /><span>{isAr ? 'وقّع العقد في صفحة هاتف' : 'Sign the contract on Hatif’s page'}</span>
        </a>
        <Button tone="secondary" onClick={onCheck} disabledReason={reason}>{isAr ? 'وقّعت، تحقّق الآن' : 'I signed, check now'}</Button>
      </div>
    </div>
  );
}
