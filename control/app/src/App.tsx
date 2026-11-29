// Control app entry: offline-by-default operator sign-in, then Wassel HQ (which includes the fleet view).
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Languages } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { StandardForm, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { StandardLanguageProvider } from '@/components/ui/standard/language';
import '@/pages/auth/account.css';
import { useEffect, useMemo, useState } from 'react';
import { fakeFleetSource } from './data/fake';
import type { FleetSource } from './data/fleet';
import { createFakeHqSource } from './data/fakeHq';
import type { HqSource } from './data/hq';
import { ControlI18nProvider, useControlI18n, type Language, type MessageKey } from './i18n';
import { toLatinDigits } from './hqI18n';
import HqRoot from './pages/hq/HqRoot';
import type { HqRoute } from './pages/hq/routes';
import type { SecondFactorApi } from './pages/hq/SecondFactorPage';

type ControlClient = SupabaseClient;
type ClientFactory = (url: string, anonymousKey: string) => ControlClient;

type AppProps = {
  source?: FleetSource;
  hqSource?: HqSource;
  initialLanguage?: Language;
  initialRoute?: HqRoute;
  clientFactory?: ClientFactory;
};

// One synthetic HQ per page load, so changes made in fake mode stay until the page is reloaded.
let sharedFakeHq: HqSource | null = null;
const fakeHq = () => (sharedFakeHq ??= createFakeHqSource());

const defaultClientFactory: ClientFactory = (url, anonymousKey) => createClient(url, anonymousKey, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
});

export default function App({ source, hqSource, initialLanguage = 'ar', initialRoute, clientFactory = defaultClientFactory }: AppProps) {
  return (
    <ControlI18nProvider initialLanguage={initialLanguage}>
      <ControlGate injectedSource={source} injectedHq={hqSource} initialRoute={initialRoute} clientFactory={clientFactory} />
    </ControlI18nProvider>
  );
}

function ControlGate({ injectedSource, injectedHq, initialRoute, clientFactory }: {
  injectedSource?: FleetSource; injectedHq?: HqSource; initialRoute?: HqRoute; clientFactory: ClientFactory;
}) {
  const controlUrl = import.meta.env.VITE_CONTROL_SUPABASE_URL?.trim();
  const anonymousKey = import.meta.env.VITE_CONTROL_SUPABASE_ANON_KEY?.trim();
  const forceFake = import.meta.env.VITE_CONTROL_FAKE === '1';
  const realMode = !injectedSource && !injectedHq && !forceFake && Boolean(controlUrl && anonymousKey);

  if (!realMode) {
    return <HqRoot fleetSource={injectedSource ?? fakeFleetSource} hqSource={injectedHq ?? fakeHq()} fakeMode initialRoute={initialRoute} />;
  }
  return <RealGate url={controlUrl!} anonymousKey={anonymousKey!} clientFactory={clientFactory} />;
}

function RealGate({ url, anonymousKey, clientFactory }: { url: string; anonymousKey: string; clientFactory: ClientFactory }) {
  const { t } = useControlI18n();
  const [client, setClient] = useState<ControlClient | null>(null);
  const [checking, setChecking] = useState(true);
  const [signedIn, setSignedIn] = useState(false);
  const [connectionFailed, setConnectionFailed] = useState(false);

  useEffect(() => {
    let current = true;
    async function restoreSession() {
      try {
        const nextClient = clientFactory(url, anonymousKey);
        if (!current) return;
        setClient(nextClient);
        const { data, error } = await nextClient.auth.getSession();
        if (error) throw error;
        if (current) setSignedIn(Boolean(data.session));
      } catch {
        if (current) setConnectionFailed(true);
      } finally {
        if (current) setChecking(false);
      }
    }
    void restoreSession();
    return () => { current = false; };
  }, [url, anonymousKey, clientFactory]);

  const source = useMemo<FleetSource | null>(() => client, [client]);
  const secondFactor = useMemo<SecondFactorApi | undefined>(() => client ? secondFactorApi(client) : undefined, [client]);

  if (checking) {
    return <main className="flex min-h-screen items-center justify-center px-4 py-6"><p role="status" className="text-base text-brand-earth">{t('checkingSignIn')}</p></main>;
  }

  if (!signedIn || !client || !source) {
    return (
      <SignInPage
        connectionFailed={connectionFailed}
        onPassword={async (email, password) => {
          if (!client) throw new Error('Control client unavailable');
          const { error } = await client.auth.signInWithPassword({ email, password });
          if (error) throw error;
          setConnectionFailed(false);
          setSignedIn(true);
        }}
        onSendCode={async (email) => {
          if (!client) throw new Error('Control client unavailable');
          const { error } = await client.auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
          if (error) throw error;
        }}
        onVerifyCode={async (email, token) => {
          if (!client) throw new Error('Control client unavailable');
          const { error } = await client.auth.verifyOtp({ email, token, type: 'email' });
          if (error) throw error;
          setConnectionFailed(false);
          setSignedIn(true);
        }}
      />
    );
  }

  return (
    <HqRoot
      fleetSource={source}
      hqSource={client}
      fakeMode={false}
      secondFactor={secondFactor}
      onSignOut={async () => {
        const { error } = await client.auth.signOut();
        if (!error) setSignedIn(false);
      }}
    />
  );
}

/** Supabase's authenticator-app calls behind the HQ second-factor screen. */
function secondFactorApi(client: ControlClient): SecondFactorApi {
  return {
    async factors() {
      const { data, error } = await client.auth.mfa.listFactors();
      if (error) throw error;
      return (data?.totp ?? []).filter((factor) => factor.status === 'verified').map((factor) => ({ id: factor.id }));
    },
    async enroll() {
      // A set-up started earlier and never confirmed leaves an unverified factor behind; remove it first.
      const listed = await client.auth.mfa.listFactors();
      if (listed.error) throw listed.error;
      for (const factor of listed.data?.all ?? []) {
        if (factor.factor_type === 'totp' && factor.status === 'unverified') {
          const { error: removeError } = await client.auth.mfa.unenroll({ factorId: factor.id });
          if (removeError) throw removeError;
        }
      }
      const { data, error } = await client.auth.mfa.enroll({ factorType: 'totp', friendlyName: `Wassel HQ ${new Date().toISOString().slice(0, 10)}` });
      if (error || !data) throw error ?? new Error('enroll failed');
      return { id: data.id, secret: data.totp.secret, qr: data.totp.qr_code ?? null };
    },
    async verify(factorId, code) {
      const { error } = await client.auth.mfa.challengeAndVerify({ factorId, code });
      if (error) throw error;
    },
  };
}

/** Wrong details only when Auth says so; too many tries and an unreachable service say what they are. */
function signInFailure(cause: unknown): MessageKey {
  const error = (cause ?? {}) as { status?: number; code?: string; message?: string };
  if (error.status === 429 || error.code === 'over_request_rate_limit' || /rate limit|too many/i.test(error.message ?? '')) return 'tooManyTries';
  if (error.code === 'invalid_credentials' || error.status === 400 || /invalid login credentials/i.test(error.message ?? '')) return 'passwordError';
  return 'authUnavailable';
}

/** Email and password first (owner decision 2026-11-28); an emailed one-time code stays one quiet tap away. */
function SignInPage({ onPassword, onSendCode, onVerifyCode, connectionFailed }: {
  onPassword: (email: string, password: string) => Promise<void>;
  onSendCode: (email: string) => Promise<void>;
  onVerifyCode: (email: string, token: string) => Promise<void>;
  connectionFailed: boolean;
}) {
  const { language, setLanguage, t } = useControlI18n();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [token, setToken] = useState('');
  const [stage, setStage] = useState<'password' | 'email' | 'code'>('password');
  const [busy, setBusy] = useState(false);
  const [error, setErrorKey] = useState<MessageKey | null>(connectionFailed ? 'authUnavailable' : null);
  const [attempt, setAttempt] = useState(1);
  // Each new failure raises the attempt, so the same message is announced again.
  const setError = (next: MessageKey | null) => { setErrorKey(next); if (next) setAttempt((value) => value + 1); };

  function switchTo(next: 'password' | 'email') {
    setError(connectionFailed ? 'authUnavailable' : null);
    setToken('');
    setStage(next);
  }

  async function sendCode() {
    setBusy(true);
    setError(null);
    try {
      await onSendCode(email.trim());
      setStage('code');
    } catch {
      setError('signInError');
    } finally {
      setBusy(false);
    }
  }

  function submitPassword() {
    if (busy) return;
    setBusy(true);
    setError(null);
    onPassword(email.trim(), password).catch((cause: unknown) => setError(signInFailure(cause))).finally(() => setBusy(false));
  }

  function submitEmail() {
    if (busy) return;
    void sendCode();
  }

  function submitCode() {
    if (busy) return;
    setBusy(true);
    setError(null);
    onVerifyCode(email.trim(), token).catch(() => setError('signInError')).finally(() => setBusy(false));
  }

  // Empty boxes and a code that is not 6 to 10 digits are stopped here, with the box's own message (P7.4).
  const form = useStandardForm();
  const failureText = error ? t(error) : '';
  const emailField = (
    <TextField id="control-email" label={t('email')} type="email" required autoComplete="username" dir="ltr" value={email} onChange={setEmail} disabled={busy} />
  );

  return (
    <StandardLanguageProvider language={language}>
      <main className="standard-account" dir={language === 'ar' ? 'rtl' : 'ltr'}>
        <div className="standard-account__language">
          <Button tone="secondary" disabled={busy} onClick={() => setLanguage(language === 'ar' ? 'en' : 'ar')} icon={<Languages aria-hidden size={18} />}>
            {t('switchLanguage')}
          </Button>
        </div>
        <div className="standard-account__content">
          <header className="standard-account__heading">
            <img src="/brand/wassel-logo-earth.svg" alt={language === 'ar' ? 'وصل' : 'Wassel'} className="brand-logo" />
            <p>{t('hqTagline')}</p>
            <h1>{t('signInTitle')}</h1>
          </header>
          <div className="standard-account__card">
            {stage === 'password' && (
              <StandardForm form={form} className="standard-account__form" onSubmit={submitPassword}>
                <p>{t('signInHint')}</p>
                {emailField}
                <TextField id="control-password" label={t('password')} type="password" required autoComplete="current-password" dir="ltr" value={password} onChange={setPassword} disabled={busy} />
                {error && <FailureBanner attempt={attempt} message={failureText} onClose={() => setError(null)} />}
                <Button type="submit" busy={busy} fullWidth>{t(busy ? 'signingIn' : 'signIn')}</Button>
                <div className="standard-account__actions">
                  <Button tone="quiet" disabled={busy} onClick={() => switchTo('email')}>{t('useCodeInstead')}</Button>
                </div>
              </StandardForm>
            )}

            {stage === 'email' && (
              <StandardForm form={form} className="standard-account__form" onSubmit={submitEmail}>
                <p>{t('codeHint')}</p>
                {emailField}
                {error && <FailureBanner attempt={attempt} message={failureText} onClose={() => setError(null)} />}
                <Button type="submit" busy={busy} fullWidth>{t(busy ? 'sendingCode' : 'sendCode')}</Button>
                <div className="standard-account__actions">
                  <Button tone="quiet" disabled={busy} onClick={() => switchTo('password')}>{t('usePasswordInstead')}</Button>
                </div>
              </StandardForm>
            )}

            {stage === 'code' && (
              <StandardForm form={form} className="standard-account__form" onSubmit={submitCode}>
                <p>{t('codeSent')}</p>
                <TextField id="control-code" label={t('codeLabel')} required inputMode="numeric" autoComplete="one-time-code" maxLength={10} dir="ltr"
                  value={token} onChange={(value) => setToken(toLatinDigits(value).replace(/\D/g, ''))} disabled={busy}
                  validate={(value) => /^[0-9]{6,10}$/.test(value) ? undefined : t('codeFormat')} />
                {error && <FailureBanner attempt={attempt} message={failureText} onClose={() => setError(null)} />}
                <Button type="submit" busy={busy} fullWidth>{t(busy ? 'verifying' : 'verifyCode')}</Button>
                <div className="standard-account__actions">
                  <Button tone="quiet" disabled={busy} onClick={() => void sendCode()}>{t('resendCode')}</Button>
                  <Button tone="quiet" disabled={busy} onClick={() => switchTo('password')}>{t('usePasswordInstead')}</Button>
                </div>
              </StandardForm>
            )}
          </div>
          <p className="standard-account__footer">{t('signInFooter')}</p>
        </div>
      </main>
    </StandardLanguageProvider>
  );
}
