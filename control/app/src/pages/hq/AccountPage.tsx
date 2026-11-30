// My account: every HQ user keeps their own name, mobile number, sign-in email and password here, whatever else they
// may open (owner, 2026-11-30). The first time, someone who signed in with an emailed code sets the password they will
// use from then on. Name and number are saved by hq_my_account_save; email and password go through the hq-users function.
import { useState, type FormEvent } from 'react';
import { HqRefusal, loadMe, type HqMe, type HqSource } from '../../data/hq';
import { changeMyEmail, saveMyAccount, setPassword } from '../../data/users';
import { useHqText } from '../../hqI18n';
import { Busy, Loaded, Notice, PageTitle, TextField, card, mainButton, refusalMessage, useLoad } from './ui';

export const MIN_PASSWORD = 10;
/** Supabase Auth reads at most 72 bytes of a password. */
export const MAX_PASSWORD = 72;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type T = (ar: string, en: string) => string;

export default function AccountPage({ source }: { source: HqSource }) {
  const { language } = useHqText();
  const T: T = (ar, en) => (language === 'ar' ? ar : en);
  const [me, reload] = useLoad(() => loadMe(source), [source]);
  return (
    <div className="mx-auto w-full max-w-xl">
      <PageTitle title={T('حسابي', 'My account')} hint={T('اسمك ورقم جوالك والبريد وكلمة المرور التي تدخل بها مقر وصل.', 'Your name, mobile number, and the email and password you sign in to Wassel HQ with.')} />
      <Loaded state={me} onRetry={reload}>{(data) => (
        <div className="mt-6 space-y-6">
          <DetailsForm source={source} me={data} T={T} />
          <EmailForm source={source} me={data} T={T} />
          <PasswordForm source={source} T={T} />
        </div>
      )}</Loaded>
    </div>
  );
}

function useMessage() {
  const { language } = useHqText();
  return (failure: unknown, own: Record<string, string>) =>
    failure instanceof HqRefusal && own[failure.code] ? own[failure.code]! : refusalMessage(failure, language);
}

function DetailsForm({ source, me, T }: { source: HqSource; me: HqMe; T: T }) {
  const message = useMessage();
  const [name, setName] = useState(me.name ?? '');
  const [phone, setPhone] = useState(me.phone ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [tried, setTried] = useState(false);
  const nameBad = name.trim().length > 0 && name.trim().length < 2;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setTried(true); setSaved(false);
    if (nameBad) { setError(null); return; }
    setBusy(true); setError(null);
    try {
      const result = await saveMyAccount(source, name, phone);
      setName(result.name ?? ''); setPhone(result.phone ?? ''); setTried(false); setSaved(true);
    } catch (failure) {
      setError(message(failure, {
        invalid_name: T('الاسم من 2 إلى 80 حرفاً.', 'The name must be 2 to 80 characters.'),
        invalid_phone: T('اكتب رقم جوال صحيحاً، مثل 0551234567 أو ‎+9665…', 'Enter a valid mobile number, such as 0551234567 or +9665…'),
      }));
    } finally { setBusy(false); }
  };

  return (
    <form onSubmit={submit} noValidate className={`${card} space-y-4 p-5 sm:p-6`} aria-labelledby="account-details-title">
      <h2 id="account-details-title" className="text-lg font-bold text-brand-shade">{T('بياناتي', 'My details')}</h2>
      {error && <Notice tone="danger">{error}</Notice>}
      {saved && <Notice tone="success">{T('حُفظت بياناتك.', 'Your details are saved.')}</Notice>}
      <TextField id="account-name" label={T('الاسم', 'Name')} autoComplete="name" value={name} invalid={tried && nameBad}
        hint={tried && nameBad ? T('الاسم من 2 إلى 80 حرفاً.', 'The name must be 2 to 80 characters.') : T('يظهر لزملائك في المقر.', 'Shown to your colleagues in HQ.')}
        onChange={(v) => { setName(v); setSaved(false); }} />
      <TextField id="account-phone" label={T('رقم الجوال', 'Mobile number')} type="text" inputMode="tel" autoComplete="tel" dir="ltr" latinDigits value={phone}
        hint={T('مثل 0551234567. يُحفظ بالصيغة الدولية.', 'For example 0551234567. Saved in international form.')}
        onChange={(v) => { setPhone(v); setSaved(false); }} />
      <button type="submit" className={`${mainButton} w-full sm:w-auto`} aria-disabled={busy || undefined}>
        <Busy busy={busy}>{T(busy ? 'جارٍ الحفظ…' : 'حفظ البيانات', busy ? 'Saving…' : 'Save my details')}</Busy>
      </button>
    </form>
  );
}

function EmailForm({ source, me, T }: { source: HqSource; me: HqMe; T: T }) {
  const message = useMessage();
  const [shown, setShown] = useState(me.email);
  const [email, setEmail] = useState('');
  const [current, setCurrent] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const emailBad = !EMAIL.test(email.trim());
  const currentBad = current.length === 0;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setTried(true); setSaved(null);
    if (emailBad || currentBad) { setError(null); return; }
    setBusy(true); setError(null);
    try {
      const result = await changeMyEmail(source, email.trim(), current);
      setEmail(''); setCurrent(''); setTried(false); setSaved(result.email); setShown(result.email);
    } catch (failure) {
      setError(message(failure, {
        wrong_password: T('كلمة المرور الحالية غير صحيحة. إن لم تضع كلمة مرور بعد، ضعها أولاً من القسم التالي.', 'The current password is not right. If you have not set a password yet, set one first below.'),
        weak_password: T('كلمة المرور الحالية غير صحيحة. إن لم تضع كلمة مرور بعد، ضعها أولاً من القسم التالي.', 'The current password is not right. If you have not set a password yet, set one first below.'),
        email_taken: T('هذا البريد مستخدم لحساب آخر. اختر بريداً غيره.', 'That email is already used by another account. Choose another.'),
        invalid_email: T('اكتب بريداً إلكترونياً كاملاً.', 'Enter a full email address.'),
      }));
    } finally { setBusy(false); }
  };

  return (
    <form onSubmit={submit} noValidate className={`${card} space-y-4 p-5 sm:p-6`} aria-labelledby="account-email-title">
      <h2 id="account-email-title" className="text-lg font-bold text-brand-shade">{T('البريد الإلكتروني', 'Email')}</h2>
      {shown && <p className="text-base text-brand-earth">{T('تدخل الآن بـ', 'You sign in with')} <bdi dir="ltr" className="font-bold text-brand-shade">{shown}</bdi></p>}
      {error && <Notice tone="danger">{error}</Notice>}
      {saved && <Notice tone="success">{T(`تغيّر بريدك. ادخل من الآن بـ ${saved}.`, `Your email changed. Sign in with ${saved} from now on.`)}</Notice>}
      <TextField id="account-email" type="email" inputMode="email" autoComplete="email" dir="ltr" label={T('البريد الجديد', 'New email')} value={email}
        invalid={tried && emailBad} hint={tried && emailBad ? T('اكتب بريداً إلكترونياً كاملاً.', 'Enter a full email address.') : undefined}
        onChange={(v) => { setEmail(v); setSaved(null); }} />
      <TextField id="account-email-password" type="password" autoComplete="current-password" dir="ltr" label={T('كلمة المرور الحالية', 'Current password')} value={current}
        invalid={tried && currentBad} hint={tried && currentBad ? T('اكتب كلمة مرورك الحالية لتأكيد التغيير.', 'Type your current password to confirm the change.') : T('للتأكد أنك صاحب الحساب.', 'To make sure it is you.')}
        onChange={(v) => { setCurrent(v); setSaved(null); }} />
      <button type="submit" className={`${mainButton} w-full sm:w-auto`} aria-disabled={busy || undefined}>
        <Busy busy={busy}>{T(busy ? 'جارٍ الحفظ…' : 'تغيير البريد', busy ? 'Saving…' : 'Change the email')}</Busy>
      </button>
    </form>
  );
}

function PasswordForm({ source, T }: { source: HqSource; T: T }) {
  const message = useMessage();
  const [password, setPw] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [tried, setTried] = useState(false);
  const short = password.length < MIN_PASSWORD || new TextEncoder().encode(password).length > MAX_PASSWORD;
  const differs = again !== password;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setTried(true); setSaved(false);
    if (short || differs) { setError(null); return; }
    setBusy(true); setError(null);
    try {
      await setPassword(source, null, password);
      setPw(''); setAgain(''); setTried(false); setSaved(true);
    } catch (failure) {
      setError(message(failure, {}));
    } finally { setBusy(false); }
  };

  return (
    <form onSubmit={submit} noValidate className={`${card} space-y-4 p-5 sm:p-6`} aria-labelledby="account-password-title">
      <h2 id="account-password-title" className="text-lg font-bold text-brand-shade">{T('كلمة المرور', 'Password')}</h2>
      <p className="text-base leading-7 text-brand-earth">{T('اختر كلمة من 10 أحرف على الأقل لا تستخدمها في مكان آخر.', 'Choose at least 10 characters you do not use anywhere else.')}</p>
      {error && <Notice tone="danger">{error}</Notice>}
      {saved && <Notice tone="success">{T('حُفظت كلمة المرور الجديدة. استخدمها في دخولك القادم.', 'New password saved. Use it the next time you sign in.')}</Notice>}
      <TextField id="account-password" type="password" autoComplete="new-password" dir="ltr" label={T('كلمة المرور الجديدة', 'New password')}
        hint={tried && short ? T('كلمة المرور من 10 إلى 72 حرفاً.', 'The password must be 10 to 72 characters.') : T('من 10 إلى 72 حرفاً.', '10 to 72 characters.')}
        invalid={tried && short} value={password} onChange={(v) => { setPw(v); setSaved(false); }} />
      <TextField id="account-password-again" type="password" autoComplete="new-password" dir="ltr" label={T('أعد كتابتها', 'Type it again')}
        hint={tried && differs && !short ? T('الكلمتان غير متطابقتين. اكتبها مرة أخرى.', 'The two do not match. Type it again.') : undefined}
        invalid={tried && differs && !short} value={again} onChange={(v) => { setAgain(v); setSaved(false); }} />
      <button type="submit" className={`${mainButton} w-full sm:w-auto`} aria-disabled={busy || undefined}>
        <Busy busy={busy}>{T(busy ? 'جارٍ الحفظ…' : 'حفظ كلمة المرور', busy ? 'Saving…' : 'Save the password')}</Busy>
      </button>
    </form>
  );
}
