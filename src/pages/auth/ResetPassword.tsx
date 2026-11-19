/**
 * Reset Password page — landing page after the user clicks the reset link from
 * their email. Supabase delivers them here with a temporary "recovery" session
 * active, which lets `updatePassword()` succeed without the old password.
 *
 * Flow:
 *   1. User clicks link in email → lands here with ?type=recovery in URL.
 *   2. Supabase auth listener fires with event="PASSWORD_RECOVERY".
 *   3. User types new password → we call updatePassword → done.
 *   4. They're now signed in with the new password; the App gate will route
 *      them into the app.
 *
 * If they land here without a recovery session (link expired, wrong URL,
 * direct navigation), we show an error and a "back to sign in" button.
 */
import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/standard/Button';
import { TextField } from '@/components/ui/standard/Field';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { LoadingShapes } from '@/components/ui/standard/States';
import { useAppStore } from '@/stores/appStore';
import { getSession, updatePassword, onAuthChange, MIN_PASSWORD_LENGTH } from '@/lib/auth';
import './account.css';
import { authFailureMessage } from './messages';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';

export default function ResetPassword() {
  const { language } = useAppStore();
  const isAr = language === 'ar';
  const navigate = useNavigate();

  const [hasRecoverySession, setHasRecoverySession] = useState<boolean | null>(null);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  const [attempt, setAttempt] = useState(0);

  // Decide whether the user has a valid recovery session in hand.
  // Supabase surfaces the recovery session automatically on page load.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const session = await getSession().catch(() => null);
      if (!cancelled) setHasRecoverySession(session !== null);
    })();
    // Also listen for the PASSWORD_RECOVERY event which fires async on page load.
    const unsub = onAuthChange((session) => {
      if (!cancelled) setHasRecoverySession(session !== null);
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, []);

  const handleSubmit = async (e?: FormEvent<HTMLFormElement>): Promise<void> => {
    e?.preventDefault();
    setAttempt((n) => n + 1);
    setError(null);
    if (password.length < MIN_PASSWORD_LENGTH) {
      const message = isAr
          ? `كلمة المرور يجب أن تكون ${MIN_PASSWORD_LENGTH} أحرف على الأقل.`
          : `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`;
      setError(message);
      throw new UserFacingError(message);
    }
    if (password !== confirm) {
      const message = isAr ? 'كلمتا المرور غير متطابقتين.' : 'Passwords do not match.';
      setError(message);
      throw new UserFacingError(message);
    }
    setSubmitting(true);
    const result = await updatePassword(password).catch(() => ({ error: 'Request failed' }));
    setSubmitting(false);
    if (result.error) {
      const message = authFailureMessage(result.error, isAr);
      setError(message);
      throw new UserFacingError(message);
    }
    setDone(true);
    // Give the user a moment to read the success, then send them home.
    setTimeout(() => navigate('/', { replace: true }), 1500);
  };

  return (
    <div className="standard-account" dir={isAr ? 'rtl' : 'ltr'}>
      <div className="standard-account__content">
        <header className="standard-account__heading">
          <img src="/brand/wassel-logo-earth.svg" alt={isAr ? 'وصل' : 'Wassel'} className="brand-logo"
            onError={(e) => { e.currentTarget.style.display = 'none'; }} />
          <h1>{isAr ? 'إعادة تعيين كلمة المرور' : 'Reset your password'}</h1>
          <p>{isAr ? 'اختر كلمة مرور جديدة' : 'Choose a new password'}</p>
        </header>
        <div className="standard-account__card">
          {hasRecoverySession === null && <LoadingShapes variant="form" rows={2} label={isAr ? 'جارٍ التحقق من الرابط' : 'Checking your reset link'} />}
          {hasRecoverySession === false && <div className="standard-account__form">
            <FailureBanner attempt={attempt} placement="in-place" message={isAr ? 'رابط إعادة التعيين منتهي الصلاحية أو غير صحيح. اطلب رابطاً جديداً من صفحة تسجيل الدخول.' : 'This reset link is expired or invalid. Request a new link from the sign-in page.'} />
            <Button fullWidth onClick={() => navigate('/login', { replace: true })}>{isAr ? 'العودة لتسجيل الدخول' : 'Back to sign in'}</Button>
          </div>}
          {hasRecoverySession === true && !done && <form onSubmit={(event) => { void handleSubmit(event).catch(() => undefined); }} className="standard-account__form" noValidate>
            <TextField id="reset-password" label={isAr ? 'كلمة المرور الجديدة' : 'New password'} type="password" autoComplete="new-password"
              dir="ltr" value={password} onChange={setPassword} disabled={submitting}
              hint={isAr ? `${MIN_PASSWORD_LENGTH} أحرف على الأقل` : `At least ${MIN_PASSWORD_LENGTH} characters`} />
            <TextField label={isAr ? 'تأكيد كلمة المرور' : 'Confirm password'} type="password" autoComplete="new-password"
              dir="ltr" value={confirm} onChange={setConfirm} disabled={submitting} />
            {error && <FailureBanner attempt={attempt} message={error} onClose={() => setError(null)} onRetry={() => handleSubmit()} />}
            <Button type="submit" busy={submitting} fullWidth>{isAr ? 'تحديث كلمة المرور' : 'Update password'}</Button>
          </form>}
          {done && <p role="status" className="standard-account__notice">{isAr ? 'تم تحديث كلمة المرور. جارٍ التوجيه…' : 'Password updated. Redirecting…'}</p>}
        </div>
      </div>
    </div>
  );
}
