/**
 * MFA Setup / Challenge page.
 *
 * Used in two cases:
 *   1. **First-time enrollment** — admin user signs in fresh, has no
 *      factor yet. We call `enrollTotpFactor()`, show the QR code,
 *      ask them to scan it in their authenticator (Google Authenticator,
 *      Authy, 1Password, …) and submit the first 6-digit code.
 *   2. **Routine challenge** — admin user signs in, already has a
 *      verified factor, but the session is at aal1. We list their
 *      factors, ask them to enter the current code, and verify against
 *      it to upgrade the session to aal2.
 *
 * The page picks the right mode automatically based on
 * `listMfaFactors()`. Once aal2 is reached, navigates to the originally-
 * requested route (or `/` as a fallback).
 *
 * Enrollment is optional. The `RequireConfigAccess` route guard challenges an
 * administrator only when they have already enabled a verified factor.
 */
import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { TextField } from '@/components/ui/standard/Field';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { LoadingShapes } from '@/components/ui/standard/States';
import { useAppStore } from '@/stores/appStore';
import {
  enrollTotpFactor,
  listMfaFactors,
  verifyMfaEnrollment,
  challengeAndVerifyMfa,
  unenrollMfaFactor,
  getCurrentAal,
  type MfaFactor,
} from '@/lib/auth';
import './account.css';
import { authFailureMessage } from './messages';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';

type Mode = 'loading' | 'enroll' | 'challenge' | 'done';

export default function MfaSetup() {
  const { language } = useAppStore();
  const isAr = language === 'ar';
  const navigate = useNavigate();
  const location = useLocation();
  const returnTo = (location.state as { from?: string } | null)?.from ?? '/';

  const [mode, setMode] = useState<Mode>('loading');
  const [factors, setFactors] = useState<MfaFactor[]>([]);
  const [enrollState, setEnrollState] = useState<{ factorId: string; qr: string; secret: string } | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [initAttempt, setInitAttempt] = useState(0);
  const [submitAttempt, setSubmitAttempt] = useState(0);

  // Decide between enroll and challenge mode on first render.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
      const aal = await getCurrentAal();
      if (cancelled) return;
      if (aal.error) throw new Error('Verification assurance unavailable');
      // Already aal2 — nothing to do, send them home.
      if (aal.currentLevel === 'aal2') {
        navigate(returnTo, { replace: true });
        return;
      }
      const { factors: existing, error: factorsError } = await listMfaFactors();
      if (factorsError) throw new Error('Verification methods unavailable');
      if (cancelled) return;
      setFactors(existing);
      const verified = existing.find((f) => f.status === 'verified');
      if (verified) {
        setMode('challenge');
      } else {
        // No verified factor yet — kick off enrollment.
        const { factorId, qrCode, secret, error: enrollErr } = await enrollTotpFactor();
        if (cancelled) return;
        if (enrollErr || !factorId || !qrCode || !secret) {
          // If a previous enroll attempt left an unverified factor on the
          // account, Supabase rejects a fresh enroll. Clean it up and retry.
          const stale = existing.find((f) => f.status === 'unverified');
          if (stale) {
            await unenrollMfaFactor(stale.id);
            const retry = await enrollTotpFactor();
            if (cancelled) return;
            if (retry.error || !retry.factorId || !retry.qrCode || !retry.secret) {
              setError(authFailureMessage(retry.error ?? 'Enrollment unavailable', isAr));
              setMode('enroll');
              return;
            }
            setEnrollState({ factorId: retry.factorId, qr: retry.qrCode, secret: retry.secret });
          } else {
            setError(authFailureMessage(enrollErr ?? 'Enrollment unavailable', isAr));
            setMode('enroll');
            return;
          }
        } else {
          setEnrollState({ factorId, qr: qrCode, secret });
        }
        setMode('enroll');
      }
      } catch {
        if (!cancelled) {
          setError(isAr ? 'تعذّر تحميل إعداد التحقق. أعد المحاولة.' : 'Could not load verification setup. Try again.');
          setMode('enroll');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initAttempt]);

  const handleSubmit = async (e?: FormEvent) => {
    e?.preventDefault();
    setSubmitAttempt((n) => n + 1);
    setError(null);
    if (code.length !== 6 || (mode === 'enroll' && !enrollState) || (mode !== 'enroll' && mode !== 'challenge')) {
      const message = isAr ? 'لم يكتمل إعداد التحقق. أعد المحاولة ثم أدخل الرمز المكوّن من 6 أرقام.' : 'Verification setup is not ready. Retry setup, then enter the 6-digit code.';
      setError(message);
      throw new UserFacingError(message);
    }
    setSubmitting(true);
    try {
      if (mode === 'enroll' && enrollState) {
        const { error: verifyErr } = await verifyMfaEnrollment(enrollState.factorId, code);
        if (verifyErr) {
          const message = authFailureMessage(verifyErr, isAr);
          setError(message);
          throw new UserFacingError(message);
        }
      } else if (mode === 'challenge') {
        const verified = factors.find((f) => f.status === 'verified');
        if (!verified) {
          const message = isAr ? 'لا توجد طريقة تحقق جاهزة. أعد إعداد التحقق.' : 'No verification method is ready. Set up verification again.';
          setError(message);
          throw new UserFacingError(message);
        }
        const { error: verifyErr } = await challengeAndVerifyMfa(verified.id, code);
        if (verifyErr) {
          const message = authFailureMessage(verifyErr, isAr);
          setError(message);
          throw new UserFacingError(message);
        }
      }
      setMode('done');
      // Brief beat so the user sees the success state before redirect.
      window.setTimeout(() => navigate(returnTo, { replace: true }), 600);
    } catch (reason) {
      if (reason instanceof UserFacingError) throw reason;
      const message = isAr ? 'تعذّر التحقق من الرمز. ما أدخلته ما زال هنا؛ حاول مرة أخرى.' : 'Could not verify the code. Your entry is still here; try again.';
      setError(message);
      throw new UserFacingError(message);
    } finally {
      setSubmitting(false);
    }
  };

  const ready = mode === 'challenge' || (mode === 'enroll' && enrollState !== null);
  const retrySetup = () => { setError(null); setEnrollState(null); setMode('loading'); setInitAttempt((n) => n + 1); };
  return (
    <div className="standard-account" dir={isAr ? 'rtl' : 'ltr'}>
      <div className="standard-account__content">
        <header className="standard-account__heading">
          <ShieldCheck aria-hidden size={28} />
          <h1>{mode === 'enroll' ? (isAr ? 'تفعيل التحقق بخطوتين' : 'Set up two-step verification')
            : mode === 'challenge' ? (isAr ? 'أدخل رمز التحقق' : 'Enter your verification code')
            : mode === 'loading' ? (isAr ? 'التحقق بخطوتين' : 'Two-step verification') : (isAr ? 'تم التحقق' : 'Verified')}</h1>
        </header>
        <div className="standard-account__card standard-account__form">
          {mode === 'loading' && <LoadingShapes variant="form" rows={2} label={isAr ? 'جارٍ إعداد التحقق' : 'Preparing verification'} />}
          {mode === 'enroll' && enrollState && <>
            <p>{isAr ? 'امسح الرمز بتطبيق المصادقة، ثم أدخل الرمز المكوّن من 6 أرقام.' : 'Scan the QR code with your authenticator app, then enter its 6-digit code.'}</p>
            <div className="standard-account__qr">
              <img src={enrollState.qr} alt={isAr ? 'رمز إعداد تطبيق المصادقة' : 'Authenticator setup QR code'} width={192} height={192} />
              <details>
                <summary>{isAr ? 'لا يمكنك مسح الرمز؟' : 'Cannot scan the QR code?'}</summary>
                <code dir="ltr">{enrollState.secret}</code>
              </details>
            </div>
          </>}
          {mode === 'challenge' && <p>{isAr ? 'افتح تطبيق المصادقة وأدخل الرمز الحالي.' : 'Open your authenticator app and enter the current code.'}</p>}
          {mode === 'done' && <p role="status" className="standard-account__notice">{isAr ? 'تم التحقق. جارٍ التوجيه…' : 'Verified. Redirecting…'}</p>}
          {error && <FailureBanner attempt={initAttempt + submitAttempt + 1} message={error} {...(ready ? { onClose: () => setError(null) } : { placement: 'in-place' as const })}
            onRetry={ready ? () => handleSubmit() : retrySetup} />}
          {ready && <form onSubmit={(event) => { void handleSubmit(event).catch(() => undefined); }} className="standard-account__form">
            <TextField id="mfa-code" label={isAr ? 'رمز التحقق المكوّن من 6 أرقام' : '6-digit verification code'}
              type="text" inputMode="numeric" maxLength={6} autoComplete="one-time-code" value={code}
              onChange={(value) => setCode(value.replace(/\D/g, '').slice(0, 6))} dir="ltr" disabled={submitting} />
            <Button type="submit" busy={submitting} disabledReason={code.length !== 6 ? (isAr ? 'أدخل 6 أرقام للمتابعة.' : 'Enter 6 digits to continue.') : undefined}
              fullWidth>{isAr ? 'التحقق من الرمز' : 'Verify code'}</Button>
          </form>}
        </div>
      </div>
    </div>
  );
}
