/**
 * Login page — email + password → Supabase Auth → app.
 *
 * Sits OUTSIDE the AppLayout. When a session exists, the App-level auth gate
 * redirects away from here. On successful sign-in we do nothing special — the
 * gate watches `onAuthStateChange` and will render the app itself.
 */
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { Languages } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { TextField } from '@/components/ui/standard/Field';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { useAppStore } from '@/stores/appStore';
import { signIn, sendPasswordResetEmail } from '@/lib/auth';
import { authFailureMessage } from './auth/messages';
import './auth/account.css';

type Mode = 'sign-in' | 'forgot';

export default function Login() {
  const { language, setLanguage } = useAppStore();
  const isAr = language === 'ar';
  const { i18n } = useTranslation();
  const navigate = useNavigate();

  const [mode, setMode] = useState<Mode>('sign-in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [attempt, setAttempt] = useState(0);

  const toggleLanguage = (): void => {
    const next = isAr ? 'en' : 'ar';
    setLanguage(next);
    void i18n.changeLanguage(next);
  };

  const handleSignIn = async (e?: FormEvent<HTMLFormElement>): Promise<void> => {
    e?.preventDefault();
    setAttempt((n) => n + 1);
    setError(null);
    setInfo(null);
    if (!email.trim() || !password) {
      const message = isAr ? 'يرجى إدخال البريد وكلمة المرور' : 'Please enter email and password.';
      setError(message);
      throw new UserFacingError(message);
    }
    setSubmitting(true);
    const result = await signIn(email.trim(), password).catch(() => ({ error: 'Request failed' }));
    setSubmitting(false);
    if (result.error) {
      const message = authFailureMessage(result.error, isAr);
      setError(message);
      throw new UserFacingError(message);
    }
    // Success — the auth gate in App.tsx listens for onAuthStateChange and
    // will render the app. Navigate home as a safety net in case the listener
    // hasn't fired yet by the time we redirect.
    navigate('/', { replace: true });
  };

  const handleForgot = async (e?: FormEvent<HTMLFormElement>): Promise<void> => {
    e?.preventDefault();
    setAttempt((n) => n + 1);
    setError(null);
    setInfo(null);
    if (!email.trim()) {
      const message = isAr ? 'يرجى إدخال البريد' : 'Please enter your email.';
      setError(message);
      throw new UserFacingError(message);
    }
    setSubmitting(true);
    const result = await sendPasswordResetEmail(email.trim()).catch(() => ({ error: 'Request failed' }));
    setSubmitting(false);
    if (result.error) {
      const message = authFailureMessage(result.error, isAr);
      setError(message);
      throw new UserFacingError(message);
    }
    setInfo(
      isAr
        ? 'أرسلنا رابط إعادة تعيين كلمة المرور إلى بريدك.'
        : 'We sent a password-reset link to your email.',
    );
  };

  return (
    <div className="standard-account" dir={isAr ? 'rtl' : 'ltr'}>
      <div className="standard-account__language">
        <Button tone="secondary" disabled={submitting} onClick={toggleLanguage} aria-label={isAr ? 'English' : 'العربية'} icon={<Languages aria-hidden size={18} />}>
          {isAr ? 'English' : 'العربية'}
        </Button>
      </div>
      <div className="standard-account__content">
        <header className="standard-account__heading">
          <img src="/brand/wassel-logo-earth.svg" alt={isAr ? 'وصل' : 'Wassel'} className="brand-logo"
            onError={(e) => { e.currentTarget.style.display = 'none'; }} />
          <p>{isAr ? 'وصل للمطورين' : 'Wassel for Developers'}</p>
          <h1>{mode === 'sign-in' ? (isAr ? 'تسجيل الدخول' : 'Sign in') : (isAr ? 'إعادة تعيين كلمة المرور' : 'Reset your password')}</h1>
        </header>
        <div className="standard-account__card">
          <form onSubmit={(event) => { void (mode === 'sign-in' ? handleSignIn(event) : handleForgot(event)).catch(() => undefined); }} className="standard-account__form" noValidate>
            <TextField id="login-email" label={isAr ? 'البريد الإلكتروني' : 'Email'} type="email" autoComplete="email"
              dir="ltr" value={email} onChange={setEmail} disabled={submitting} />
            {mode === 'sign-in' && <TextField id="login-password" label={isAr ? 'كلمة المرور' : 'Password'} type="password"
              autoComplete="current-password" dir="ltr" value={password} onChange={setPassword} disabled={submitting} />}
            {error && <FailureBanner attempt={attempt} message={error} onClose={() => setError(null)} onRetry={() => mode === 'sign-in' ? handleSignIn() : handleForgot()} />}
            {info && <p role="status" className="standard-account__notice">{info}</p>}
            <Button type="submit" busy={submitting} fullWidth>
              {mode === 'sign-in' ? (isAr ? 'تسجيل الدخول' : 'Sign in') : (isAr ? 'إرسال الرابط' : 'Send reset link')}
            </Button>
            <div className="standard-account__actions">
              <Button tone="quiet" disabled={submitting} onClick={() => { setMode(mode === 'sign-in' ? 'forgot' : 'sign-in'); setError(null); setInfo(null); }}>
                {mode === 'sign-in' ? (isAr ? 'نسيت كلمة المرور؟' : 'Forgot password?') : (isAr ? 'العودة لتسجيل الدخول' : 'Back to sign in')}
              </Button>
            </div>
          </form>
        </div>
        <p className="standard-account__footer">{isAr ? 'للوصول إلى حسابك تواصل مع مسؤول النظام.' : 'Need an account? Contact your administrator.'}</p>
      </div>
    </div>
  );
}
