// My password: every HQ user can set their own password here, whatever else they may open. The first time, someone who
// signed in with an emailed code sets the password they will use from then on.
import { useState, type FormEvent } from 'react';
import { loadMe, type HqSource } from '../../data/hq';
import { setPassword } from '../../data/users';
import { useHqText } from '../../hqI18n';
import { Busy, Loaded, Notice, PageTitle, TextField, card, mainButton, refusalMessage, useLoad } from './ui';

export const MIN_PASSWORD = 10;
/** Supabase Auth reads at most 72 bytes of a password. */
export const MAX_PASSWORD = 72;

export default function AccountPage({ source }: { source: HqSource }) {
  const { language } = useHqText();
  const T = (ar: string, en: string) => (language === 'ar' ? ar : en);
  const [me, reload] = useLoad(() => loadMe(source), [source]);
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
    setTried(true);
    setSaved(false);
    if (short || differs) { setError(null); return; }
    setBusy(true);
    setError(null);
    try {
      await setPassword(source, null, password);
      setPw(''); setAgain(''); setTried(false); setSaved(true);
    } catch (e) {
      setError(refusalMessage(e, language));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-xl">
      <PageTitle title={T('كلمة مروري', 'My password')} hint={T('تدخل مقر وصل ببريدك وكلمة المرور هذه. اختر كلمة من 10 أحرف على الأقل لا تستخدمها في مكان آخر.', 'You sign in to Wassel HQ with your email and this password. Choose at least 10 characters you do not use anywhere else.')} />
      <Loaded state={me} onRetry={reload}>{(data) => (
        <form onSubmit={submit} noValidate className={`${card} mt-6 space-y-4 p-5 sm:p-6`}>
          {data.email && <p className="text-base text-brand-earth">{T('الحساب', 'Account')}: <bdi dir="ltr" className="font-bold text-brand-shade">{data.email}</bdi></p>}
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
      )}</Loaded>
    </div>
  );
}
