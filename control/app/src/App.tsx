// Control app routing and offline-by-default operator authentication.
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { LoaderCircle } from 'lucide-react';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { fakeFleetSource } from './data/fake';
import type { FleetSource } from './data/fleet';
import { ControlI18nProvider, useControlI18n, type Language, type MessageKey } from './i18n';
import FleetPage from './pages/FleetPage';

type ControlClient = SupabaseClient;
type ClientFactory = (url: string, anonymousKey: string) => ControlClient;

type AppProps = {
  source?: FleetSource;
  initialLanguage?: Language;
  clientFactory?: ClientFactory;
};

const defaultClientFactory: ClientFactory = (url, anonymousKey) => createClient(url, anonymousKey, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
});

export default function App({ source, initialLanguage = 'ar', clientFactory = defaultClientFactory }: AppProps) {
  return (
    <ControlI18nProvider initialLanguage={initialLanguage}>
      <ControlGate injectedSource={source} clientFactory={clientFactory} />
    </ControlI18nProvider>
  );
}

function ControlGate({ injectedSource, clientFactory }: { injectedSource?: FleetSource; clientFactory: ClientFactory }) {
  const controlUrl = import.meta.env.VITE_CONTROL_SUPABASE_URL?.trim();
  const anonymousKey = import.meta.env.VITE_CONTROL_SUPABASE_ANON_KEY?.trim();
  const forceFake = import.meta.env.VITE_CONTROL_FAKE === '1';
  const realMode = !injectedSource && !forceFake && Boolean(controlUrl && anonymousKey);

  if (!realMode) {
    return <FleetRoutes source={injectedSource ?? fakeFleetSource} fakeMode />;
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

  if (checking) {
    return <main className="flex min-h-screen items-center justify-center px-4 py-6"><p role="status" className="text-base text-brand-earth">{t('checkingSignIn')}</p></main>;
  }

  if (!signedIn || !client || !source) {
    return (
      <SignInPage
        connectionFailed={connectionFailed}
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
    <FleetRoutes
      source={source}
      fakeMode={false}
      onSignOut={async () => {
        const { error } = await client.auth.signOut();
        if (!error) setSignedIn(false);
      }}
    />
  );
}

function FleetRoutes({ source, fakeMode, onSignOut }: { source: FleetSource; fakeMode: boolean; onSignOut?: () => void | Promise<void> }) {
  const routes = [
    { path: '/', element: <FleetPage source={source} fakeMode={fakeMode} onSignOut={onSignOut} /> },
  ];
  const pathname = typeof window === 'undefined' ? '/' : window.location.pathname;
  return (routes.find((route) => route.path === pathname) ?? routes[0]!).element;
}

function SignInPage({ onSendCode, onVerifyCode, connectionFailed }: {
  onSendCode: (email: string) => Promise<void>;
  onVerifyCode: (email: string, token: string) => Promise<void>;
  connectionFailed: boolean;
}) {
  const { language, setLanguage, t } = useControlI18n();
  const [email, setEmail] = useState('');
  const [token, setToken] = useState('');
  const [stage, setStage] = useState<'email' | 'code'>('email');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(connectionFailed ? 'authUnavailable' : null);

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

  function submitEmail(event: FormEvent) {
    event.preventDefault();
    void sendCode();
  }

  function submitCode(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    onVerifyCode(email.trim(), token).catch(() => setError('signInError')).finally(() => setBusy(false));
  }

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
          <p className="mt-2 text-base leading-7 text-brand-earth">{stage === 'email' ? t('signInHint') : t('codeSent')}</p>

          {error && <p role="alert" className="mt-4 rounded-xl px-4 py-3 text-base" style={{ backgroundColor: '#F6DED8', color: '#8E2F22' }}>{t(error)}</p>}

          {stage === 'email' ? (
            <form className="mt-6" onSubmit={submitEmail}>
              <div className="min-h-14 rounded-xl border border-brand-earth/30 bg-white px-4 py-2 focus-within:outline-2 focus-within:outline-brand-earth">
                <label htmlFor="control-email" className="block text-sm font-bold text-brand-earth">{t('email')}</label>
                <input id="control-email" type="email" required autoComplete="email" dir="ltr" className="w-full bg-transparent text-base text-brand-shade outline-none" value={email} onChange={(event) => setEmail(event.target.value)} />
              </div>
              <button type="submit" disabled={busy} className="mt-6 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-brand-earth px-5 py-2 text-base font-bold text-brand-cream focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-earth disabled:cursor-not-allowed sm:min-h-10">
                {busy && <LoaderCircle aria-hidden="true" className="animate-spin" size={20} strokeWidth={2} />}
                {t(busy ? 'sendingCode' : 'sendCode')}
              </button>
            </form>
          ) : (
            <form className="mt-6" onSubmit={submitCode}>
              <div className="min-h-14 rounded-xl border border-brand-earth/30 bg-white px-4 py-2 focus-within:outline-2 focus-within:outline-brand-earth">
                <label htmlFor="control-code" className="block text-sm font-bold text-brand-earth">{t('codeLabel')}</label>
                <input id="control-code" type="text" required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} dir="ltr" className="w-full bg-transparent text-base text-brand-shade outline-none" value={token} onChange={(event) => setToken(event.target.value)} />
              </div>
              <button type="submit" disabled={busy} className="mt-6 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-brand-earth px-5 py-2 text-base font-bold text-brand-cream focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-earth disabled:cursor-not-allowed sm:min-h-10">
                {busy && <LoaderCircle aria-hidden="true" className="animate-spin" size={20} strokeWidth={2} />}
                {t(busy ? 'verifying' : 'verifyCode')}
              </button>
              <button type="button" disabled={busy} className="mt-2 min-h-11 w-full rounded-xl px-4 py-2 text-base font-bold text-brand-earth focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-earth disabled:cursor-not-allowed sm:min-h-10" onClick={() => void sendCode()}>
                {t('resendCode')}
              </button>
            </form>
          )}
        </section>
      </div>
    </main>
  );
}
