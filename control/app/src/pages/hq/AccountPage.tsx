// My account: every HQ user keeps their own name, mobile number, sign-in email and password here, whatever else they
// may open (owner, 2026-11-30). The first time, someone who signed in with an emailed code sets the password they will
// use from then on. Name and number are saved by hq_my_account_save; email and password go through the hq-users function.
import { useState, type FormEvent } from 'react';
import { HqRefusal, loadMe, type HqMe, type HqSource } from '../../data/hq';
import { changeMyEmail, saveMyAccount, setPassword } from '../../data/users';
import { useHqText } from '../../hqI18n';
import { Tabs, type TabItem } from '@/components/ui/standard/Tabs';
import { useKeys } from './access';
import Connect from './dev/Connect';
import { NotificationSettings } from './products/NotificationSettings';
import type { AccountTab, Navigate } from './routes';
import { Busy, Loaded, Notice, PageTitle, TextField, card, mainButton, outlineButton, refusalMessage, useLoad } from './ui';

export const MIN_PASSWORD = 10;
/** Supabase Auth reads at most 72 bytes of a password. */
export const MAX_PASSWORD = 72;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** A Saudi mobile typed after the fixed +966 (05… or 5…), or a full international number starting with + or 00. */
const SAUDI_MOBILE = /^0?5\d{8}$/;
const INTERNATIONAL = /^(\+|00)[1-9]\d{7,14}$/;
const international = (value: string) => /^(\+|00)/.test(value.trim());
const phoneDigits = (value: string) => value.replace(/[\s\-().]/g, '');
/** What the box shows for a stored number: the part after +966 for Saudi numbers, the whole number otherwise. */
const phoneShown = (stored: string | null | undefined) => (stored?.startsWith("+966") ? stored.slice(4) : stored ?? '');
/** After a failed check, put the keyboard on the first box that needs fixing. */
const focusFirst = (ids: Array<string | false>) => {
  const id = ids.find(Boolean);
  if (id && typeof document !== "undefined" && typeof document.getElementById === "function") document.getElementById(id)?.focus();
};

type T = (ar: string, en: string) => string;

export default function AccountPage({ source, tab, navigate, onSignOut }: { source: HqSource; tab?: AccountTab; navigate?: Navigate; onSignOut?: () => void | Promise<void> }) {
  const { language } = useHqText();
  const T: T = (ar, en) => (language === 'ar' ? ar : en);
  const keys = useKeys();
  const [me, reload] = useLoad(() => loadMe(source), [source]);
  // Notices belong to the products area; a Claude connection also serves the development space.
  const details = (
    <Loaded state={me} onRetry={reload}>{(data) => (
      <div className="w-full max-w-xl space-y-6">
        <DetailsForm source={source} me={data} T={T} />
        <EmailForm source={source} me={data} T={T} />
        <PasswordForm source={source} T={T} onSignOut={onSignOut} />
      </div>
    )}</Loaded>
  );
  const products = keys.includes('hq.products.view');
  const tabs: TabItem[] = [
    { key: 'details', label: T('بياناتي', 'My details'), content: details },
    ...(products ? [{ key: 'notifications', label: T('الإشعارات', 'Notifications'), content: <NotificationSettings source={source} /> }] : []),
    ...(products || keys.includes('hq.dev.use') ? [{ key: 'claude', label: T('اتصال Claude', 'Claude connection'), content: <Connect source={source} /> }] : []),
  ];
  return (
    <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-4">
      <PageTitle title={T('حسابي', 'My account')} />
      {tabs.length === 1 || !navigate ? details : (
        <Tabs label={T('حسابي', 'My account')} items={tabs} selectedKey={tabs.some((item) => item.key === tab) ? tab! : 'details'}
          onChange={(key) => navigate(key === 'details' ? { name: 'account' } : { name: 'account', tab: key as AccountTab })} />
      )}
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
  const [phone, setPhone] = useState(phoneShown(me.phone));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [tried, setTried] = useState(false);
  const nameBad = name.trim().length > 0 && name.trim().length < 2;
  const [phoneRefused, setPhoneRefused] = useState(false);
  const typed = phoneDigits(phone);
  const phoneBad = phoneRefused || (typed.length > 0 && !(international(typed) ? INTERNATIONAL.test(typed) : SAUDI_MOBILE.test(typed)));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setTried(true); setSaved(false);
    if (nameBad || phoneBad) { setError(null); focusFirst([nameBad && 'account-name', phoneBad && 'account-phone']); return; }
    setBusy(true); setError(null);
    try {
      const result = await saveMyAccount(source, name, phone);
      setName(result.name ?? ''); setPhone(phoneShown(result.phone)); setTried(false); setSaved(true);
    } catch (failure) {
      if (failure instanceof HqRefusal && failure.code === 'invalid_phone') { setPhoneRefused(true); focusFirst(['account-phone']); return; }
      setError(message(failure, {
        invalid_name: T('الاسم من 2 إلى 80 حرفاً.', 'The name must be 2 to 80 characters.'),
      }));
    } finally { setBusy(false); }
  };

  return (
    <form onSubmit={submit} noValidate className={`${card} space-y-4 p-5 sm:p-6`} aria-labelledby="account-details-title">
      <h2 id="account-details-title" className="text-lg font-bold text-brand-shade">{T('بياناتي', 'My details')}</h2>
      {error && <Notice tone="danger">{error}</Notice>}
      {saved && <Notice tone="success">{T('حُفظت بياناتك.', 'Your details are saved.')}</Notice>}
      <TextField id="account-name" label={T('الاسم', 'Name')} autoComplete="name" value={name} invalid={tried && nameBad}
        hint={tried && nameBad ? T('الاسم من 2 إلى 80 حرفاً.', 'The name must be 2 to 80 characters.') : T('يظهر لمن يدير المستخدمين في المقر.', 'Shown to whoever manages users in HQ.')}
        onChange={(v) => { setName(v); setSaved(false); }} />
      <TextField id="account-phone" label={T('رقم الجوال', 'Mobile number')} type="text" inputMode="tel" autoComplete="tel-national" dir="ltr" latinDigits value={phone}
        prefix={international(phone) ? undefined : '+966'} invalid={(tried || phoneRefused) && phoneBad}
        hint={(tried || phoneRefused) && phoneBad
          ? T('اكتب رقم جوال سعودياً من 9 أرقام يبدأ بـ 5، أو رقماً دولياً يبدأ بـ +.', 'Enter a 9-digit Saudi mobile starting with 5, or an international number starting with +.')
          : T('مثل 551234567 بعد ‎+966. أما الرقم من خارج السعودية فاكتبه كاملاً مبتدئاً بـ +.', 'For example 551234567 after +966. For a number outside Saudi Arabia, type it in full starting with +.')}
        onChange={(v) => { setPhone(v); setPhoneRefused(false); setSaved(false); }} />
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
  const [again, setAgain] = useState('');
  const [current, setCurrent] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const emailBad = !EMAIL.test(email.trim());
  const againBad = !emailBad && again.trim().toLowerCase() !== email.trim().toLowerCase();
  const currentBad = current.length === 0;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setTried(true); setSaved(null);
    if (emailBad || againBad || currentBad) { setError(null); focusFirst([emailBad && 'account-email', againBad && 'account-email-again', currentBad && 'account-email-password']); return; }
    setBusy(true); setError(null);
    try {
      const result = await changeMyEmail(source, email.trim(), current);
      setEmail(''); setAgain(''); setCurrent(''); setTried(false); setSaved(result.email); setShown(result.email);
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
      <TextField id="account-email-again" type="email" inputMode="email" autoComplete="off" dir="ltr" label={T('أعد كتابة البريد الجديد', 'Type the new email again')} value={again}
        invalid={tried && againBad} hint={tried && againBad ? T('البريدان غير متطابقين. اكتبه مرة أخرى.', 'The two emails do not match. Type it again.') : T('من الآن تدخل بهذا البريد، فتأكد من كتابته.', 'You will sign in with this email from now on, so check it.')}
        onChange={(v) => { setAgain(v); setSaved(null); }} />
      <TextField id="account-email-password" type="password" autoComplete="current-password" dir="ltr" label={T('كلمة المرور الحالية', 'Current password')} value={current}
        invalid={tried && currentBad} hint={tried && currentBad ? T('اكتب كلمة مرورك الحالية لتأكيد التغيير.', 'Type your current password to confirm the change.') : T('للتأكد أنك صاحب الحساب. إن كنت تدخل برمز يصلك بالبريد ولم تضع كلمة مرور، ضعها أولاً من القسم التالي.', 'To make sure it is you. If you sign in with an emailed code and have no password yet, set one first in the next section.')}
        onChange={(v) => { setCurrent(v); setSaved(null); }} />
      <button type="submit" className={`${outlineButton} min-h-12 w-full sm:w-auto sm:min-h-10`} aria-disabled={busy || undefined}>
        <Busy busy={busy}>{T(busy ? 'جارٍ الحفظ…' : 'تغيير البريد', busy ? 'Saving…' : 'Change the email')}</Busy>
      </button>
    </form>
  );
}

function PasswordForm({ source, T, onSignOut }: { source: HqSource; T: T; onSignOut?: () => void | Promise<void> }) {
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
    if (short || differs) { setError(null); focusFirst([short && 'account-password', differs && 'account-password-again']); return; }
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
      {saved && (
        <div className="space-y-3">
          <Notice tone="success">{T('حُفظت كلمة المرور الجديدة. سُجّل خروجك لحمايتك، فادخل من جديد بكلمة المرور الجديدة.', 'New password saved. Your current sign-in has ended to keep your account safe, so sign in again with the new password.')}</Notice>
          {onSignOut && <button type="button" className={`${outlineButton} min-h-12 w-full sm:w-auto sm:min-h-10`} onClick={() => { void onSignOut(); }}>{T('الدخول من جديد', 'Sign in again')}</button>}
        </div>
      )}
      <TextField id="account-password" type="password" autoComplete="new-password" dir="ltr" label={T('كلمة المرور الجديدة', 'New password')}
        hint={tried && short ? T('كلمة المرور من 10 إلى 72 حرفاً.', 'The password must be 10 to 72 characters.') : T('من 10 إلى 72 حرفاً.', '10 to 72 characters.')}
        invalid={tried && short} value={password} onChange={(v) => { setPw(v); setSaved(false); }} />
      <TextField id="account-password-again" type="password" autoComplete="new-password" dir="ltr" label={T('أعد كتابتها', 'Type it again')}
        hint={tried && differs && !short ? T('كلمتا المرور غير متطابقتين. أعد كتابتها.', 'The two do not match. Type it again.') : undefined}
        invalid={tried && differs && !short} value={again} onChange={(v) => { setAgain(v); setSaved(false); }} />
      <button type="submit" className={`${outlineButton} min-h-12 w-full sm:w-auto sm:min-h-10`} aria-disabled={busy || undefined}>
        <Busy busy={busy}>{T(busy ? 'جارٍ الحفظ…' : 'حفظ كلمة المرور', busy ? 'Saving…' : 'Save the password')}</Busy>
      </button>
    </form>
  );
}
