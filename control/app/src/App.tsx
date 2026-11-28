// Control app entry: offline-by-default operator sign-in, then Wassel HQ (which includes the fleet view).
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { LoaderCircle } from 'lucide-react';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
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

const fieldBox = 'min-h-14 rounded-xl border border-brand-earth/30 bg-white px-4 py-2 focus-within:outline-2 focus-within:outline-brand-earth';
const mainAction = 'mt-6 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-brand-earth px-5 py-2 text-base font-bold text-brand-cream focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-earth disabled:cursor-not-allowed';
const quietAction = 'mt-2 min-h-11 w-full rounded-xl px-4 py-2 text-base font-bold text-brand-earth focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-earth disabled:cursor-not-allowed sm:min-h-10';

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
  const [error, setError] = useState<MessageKey | null>(connectionFailed ? 'authUnavailable' : null);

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

  function submitPassword(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    onPassword(email.trim(), password).catch((cause: unknown) => setError(signInFailure(cause))).finally(() => setBusy(false));
  }

  function submitEmail(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    void sendCode();
  }

  function submitCode(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    onVerifyCode(email.trim(), token).catch(() => setError('signInError')).finally(() => setBusy(false));
  }

  const emailField = (
    <div className={fieldBox}>
      <label htmlFor="control-email" className="block text-sm font-bold text-brand-earth">{t('email')}</label>
      <input id="control-email" type="email" required autoComplete="username" dir="ltr" className="w-full bg-transparent text-base text-brand-shade outline-none" value={email} onChange={(event) => setEmail(event.target.value)} />
    </div>
  );

  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-6 text-brand-shade sm:px-8">
      <div className="w-full max-w-md">
        <div className="mb-4 flex justify-end">
          <button type="button" className="min-h-11 rounded-xl px-4 py-2 text-base font-bold text-brand-earth focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-earth sm:min-h-10" onClick={() => setLanguage(language === 'ar' ? 'en' : 'ar')}>
            {t('switchLanguage')}
          </button>
        </div>
        <section className="rounded-2xl border border-brand-earth/20 bg-white p-6 sm:p-8">
          <p className="text-sm text-brand-earth">{t('operations')}</p>
          <h1 className="mt-1 text-2xl font-bold leading-9 sm:text-[28px]">{t('signInTitle')}</h1>
          <p className="mt-2 text-base leading-7 text-brand-earth">{stage === 'password' ? t('signInHint') : stage === 'email' ? t('codeHint') : t('codeSent')}</p>

          {error && <p role="alert" className="mt-4 rounded-xl px-4 py-3 text-base" style={{ backgroundColor: '#F6DED8', color: '#8E2F22' }}>{t(error)}</p>}

          {stage === 'password' && (
            <form className="mt-6" onSubmit={submitPassword}>
              {emailField}
              <div className={`${fieldBox} mt-4`}>
                <label htmlFor="control-password" className="block text-sm font-bold text-brand-earth">{t('password')}</label>
                <input id="control-password" type="password" required autoComplete="current-password" dir="ltr" className="w-full bg-transparent text-base text-brand-shade outline-none" value={password} onChange={(event) => setPassword(event.target.value)} />
              </div>
              <button type="submit" disabled={busy} className={mainAction}>
                {busy && <LoaderCircle aria-hidden="true" className="animate-spin" size={20} strokeWidth={2} />}
                {t(busy ? 'signingIn' : 'signIn')}
              </button>
              <button type="button" disabled={busy} className={quietAction} onClick={() => switchTo('email')}>{t('useCodeInstead')}</button>
            </form>
          )}

          {stage === 'email' && (
            <form className="mt-6" onSubmit={submitEmail}>
              {emailField}
              <button type="submit" disabled={busy} className={mainAction}>
                {busy && <LoaderCircle aria-hidden="true" className="animate-spin" size={20} strokeWidth={2} />}
                {t(busy ? 'sendingCode' : 'sendCode')}
              </button>
              <button type="button" disabled={busy} className={quietAction} onClick={() => switchTo('password')}>{t('usePasswordInstead')}</button>
            </form>
          )}

          {stage === 'code' && (
            <form className="mt-6" onSubmit={submitCode}>
              <div className={fieldBox}>
                <label htmlFor="control-code" className="block text-sm font-bold text-brand-earth">{t('codeLabel')}</label>
                <input id="control-code" type="text" required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6,10}" maxLength={10} dir="ltr" className="w-full bg-transparent text-base text-brand-shade outline-none" value={token} onChange={(event) => setToken(toLatinDigits(event.target.value).replace(/\D/g, ""))} />
              </div>
              <button type="submit" disabled={busy} className={mainAction}>
                {busy && <LoaderCircle aria-hidden="true" className="animate-spin" size={20} strokeWidth={2} />}
                {t(busy ? 'verifying' : 'verifyCode')}
              </button>
              <button type="button" disabled={busy} className={quietAction} onClick={() => void sendCode()}>
                {t('resendCode')}
              </button>
              <button type="button" disabled={busy} className={quietAction} onClick={() => switchTo('password')}>{t('usePasswordInstead')}</button>
            </form>
          )}
        </section>
      </div>
    </main>
  );
}
