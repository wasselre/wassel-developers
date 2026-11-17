// Authenticator-app step for HQ: set up a TOTP factor once, then confirm a code to raise the session to the second level.
import { ShieldCheck } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { toLatinDigits, useHqText } from '../../hqI18n';
import { Busy, Loading, Notice, card, mainButton, quietButton } from './ui';

export type SecondFactorApi = {
  /** Verified authenticator factors on this account. */
  factors: () => Promise<{ id: string }[]>;
  /** Starts a new authenticator factor; fails when the project has the authenticator app switched off. */
  enroll: () => Promise<{ id: string; secret: string; qr: string | null }>;
  verify: (factorId: string, code: string) => Promise<void>;
};

type Stage =
  | { kind: 'checking' }
  | { kind: 'enroll' }
  | { kind: 'code'; factorId: string; secret?: string; qr?: string | null }
  | { kind: 'unavailable' };

export default function SecondFactorPage({ api, onDone, onSignOut }: { api: SecondFactorApi; onDone: () => void; onSignOut?: () => void | Promise<void> }) {
  const { t, language, setLanguage } = useHqText();
  const [stage, setStage] = useState<Stage>({ kind: 'checking' });
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    api.factors().then((factors) => {
      if (!current) return;
      setStage(factors[0] ? { kind: 'code', factorId: factors[0].id } : { kind: 'enroll' });
    }).catch(() => { if (current) setStage({ kind: 'unavailable' }); });
    return () => { current = false; };
  }, [api]);

  async function enroll() {
    setBusy(true);
    setError(null);
    try {
      const factor = await api.enroll();
      setStage({ kind: 'code', factorId: factor.id, secret: factor.secret, qr: factor.qr });
    } catch {
      setStage({ kind: 'unavailable' });
    } finally {
      setBusy(false);
    }
  }

  async function verify(event: FormEvent) {
    event.preventDefault();
    if (stage.kind !== 'code') return;
    setBusy(true);
    setError(null);
    try {
      await api.verify(stage.factorId, code.trim());
      onDone();
    } catch {
      setError(t('secondFactorFailed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-6 text-brand-shade sm:px-8">
      <div className="w-full max-w-md">
        <div className="mb-4 flex justify-end gap-2">
          <button type="button" className={quietButton} onClick={() => setLanguage(language === 'ar' ? 'en' : 'ar')}>{language === 'ar' ? 'English' : 'العربية'}</button>
          {onSignOut && <button type="button" className={quietButton} onClick={onSignOut}>{t('signOut')}</button>}
        </div>
        <section className={`${card} p-6 sm:p-8`}>
          <ShieldCheck aria-hidden="true" className="text-brand-copper" size={24} strokeWidth={2} />
          <p className="mt-3 text-sm text-brand-earth">{t('hqName')}</p>
          <h1 className="mt-1 text-2xl font-bold leading-9">{t('secondFactorTitle')}</h1>
          <p className="mt-2 text-base leading-7 text-brand-earth">{t('secondFactorHint')}</p>
          <div className="mt-6" aria-live="polite">
            {stage.kind === 'checking' && <Loading />}
            {stage.kind === 'unavailable' && <Notice tone="danger">{t('secondFactorUnavailable')}</Notice>}
            {stage.kind === 'enroll' && <button type="button" className={`${mainButton} w-full`} disabled={busy} onClick={() => void enroll()}><Busy busy={busy}>{t('secondFactorStart')}</Busy></button>}
            {stage.kind === 'code' && (
              <form onSubmit={verify} className="space-y-4">
                {stage.secret && (
                  <div className="space-y-3">
                    <p className="text-base leading-7">{t('secondFactorSecret')}</p>
                    {stage.qr && <img src={stage.qr} alt="" className="mx-auto h-44 w-44 rounded-xl border border-brand-earth/20 bg-white p-2" />}
                    <p dir="ltr" className="break-all rounded-xl bg-brand-sand px-4 py-3 text-center font-mono text-base tracking-wider">{stage.secret}</p>
                  </div>
                )}
                <div className="min-h-14 rounded-xl border border-brand-earth/30 bg-white px-4 py-2 focus-within:outline-2 focus-within:outline-brand-earth">
                  <label htmlFor="hq-totp" className="block text-sm font-bold text-brand-earth">{t('secondFactorCode')}</label>
                  <input id="hq-totp" type="text" required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} dir="ltr" className="w-full bg-transparent text-base text-brand-shade outline-none" value={code} onChange={(event) => setCode(toLatinDigits(event.target.value).replace(/\D/g, ''))} />
                </div>
                {error && <Notice tone="danger">{error}</Notice>}
                <button type="submit" className={`${mainButton} w-full`} disabled={busy || code.length !== 6}><Busy busy={busy}>{t(busy ? 'secondFactorVerifying' : 'secondFactorVerify')}</Busy></button>
              </form>
            )}
          </div>
        </section>
      </div>
    </main>
  );
}
