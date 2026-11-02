/**
 * "Register a client" — the broker asks the company to register a client of theirs for this
 * project (docs/sales/broker-portal.md). It is only a request: a person at the company reviews
 * it, and only an approved registration counts toward a commission. Every request answers the
 * same, so the page never reveals whether the company already knows the client.
 */
import { useState } from 'react';
import { CheckCircle2, Loader2, UserPlus, X } from 'lucide-react';
import { registerClient } from '../lib/api';
import { makeT } from '../lib/i18n';

export default function RegisterClientModal({ token, projectId, projectName, isAr, onClose }: {
  token: string; projectId: string; projectName: string; isAr: boolean; onClose: () => void;
}) {
  const t = makeT(isAr);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [note, setNote] = useState('');
  const [phase, setPhase] = useState<'form' | 'sending' | 'sent'>('form');
  const [error, setError] = useState('');
  const input = 'w-full h-11 rounded-xl border border-sand bg-white px-3 text-sm text-charcoal focus:outline-hidden focus:border-copper';

  const submit = async () => {
    setPhase('sending'); setError('');
    try {
      await registerClient(token, { projectId, clientName: name.trim(), clientPhone: phone.trim(), note: note.trim() });
      setPhase('sent');
    } catch (e) {
      console.error('[broker-portal] registration request failed:', e);
      const { code, status } = e as { code?: string; status?: number };
      setError(t(code === 'client_name' ? 'registerErrName' : code === 'client_phone' ? 'registerErrPhone' : code === 'rate' ? 'registerErrRate'
        : status === 404 ? 'registerErrGone' : 'registerFailed'));
      setPhase('form');
    }
  };

  return (
    <div className="fixed inset-0 z-75 bg-black/50 flex items-end sm:items-center justify-center sm:p-4" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="w-full sm:max-w-lg max-h-[92vh] overflow-y-auto bg-cream-light rounded-t-3xl sm:rounded-2xl shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 px-5 py-4 bg-white/95 backdrop-blur-sm border-b border-sand/40">
          <div className="min-w-0">
            <div className="text-xs text-charcoal/50 truncate">{projectName}</div>
            <div className="text-lg font-bold text-chocolate">{t('registerClient')}</div>
          </div>
          <button type="button" onClick={onClose} aria-label={t('close')} className="p-2 rounded-lg hover:bg-cream"><X size={18} /></button>
        </div>
        <div className="p-5 space-y-4">
          {phase !== 'sent' && (
            <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
              <p className="text-sm text-charcoal/70 leading-7">{t('registerIntro')}</p>
              <label className="block">
                <span className="text-xs font-bold text-charcoal/60">{t('registerClientName')}</span>
                <input className={input} value={name} onChange={(e) => setName(e.target.value)} minLength={2} maxLength={120} required />
              </label>
              <label className="block">
                <span className="text-xs font-bold text-charcoal/60">{t('clientPhone')}</span>
                <input className={input} dir="ltr" inputMode="tel" autoComplete="off" placeholder="05XXXXXXXX" value={phone} onChange={(e) => setPhone(e.target.value)} required />
              </label>
              <label className="block">
                <span className="text-xs font-bold text-charcoal/60">{t('registerNote')}</span>
                <input className={input} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
              </label>
              {error && <div role="alert" className="rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-sm px-3 py-2">{error}</div>}
              <button type="submit" disabled={phase === 'sending'}
                className="w-full h-12 rounded-xl bg-chocolate text-white font-bold inline-flex items-center justify-center gap-2 hover:opacity-90 disabled:opacity-60">
                {phase === 'sending' ? <><Loader2 size={18} className="animate-spin" /> {t('sending')}</> : <><UserPlus size={18} /> {t('registerSubmit')}</>}
              </button>
            </form>
          )}
          {phase === 'sent' && (
            <div className="text-center rounded-2xl bg-white border border-emerald-200 p-6" role="status">
              <CheckCircle2 size={40} className="mx-auto text-emerald-600" />
              <div className="mt-2 text-lg font-bold text-chocolate">{t('registerSentTitle')}</div>
              <p className="mt-1 text-sm text-charcoal/70 leading-7">{t('registerSentBody')}</p>
              <button type="button" onClick={() => { setName(''); setPhone(''); setNote(''); setPhase('form'); }}
                className="mt-4 px-4 py-2 rounded-xl border border-sand text-sm font-bold text-charcoal hover:border-copper">{t('registerAnother')}</button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
