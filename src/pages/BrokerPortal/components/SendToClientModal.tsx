import { appLocalStorage } from '../../../lib/isolation/storage';
import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Copy, Download, Send } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { TextField } from '@/components/ui/standard/Field';
import { LoadingShapes } from '@/components/ui/standard/States';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { CustomerModal, useCustomerFence, customerReadFailure } from '../../public/CustomerStandard';
import { useBrokerPortalApi } from '../lib/apiContext';
import { type PortalFile } from '../lib/api';
import { makeT, type TKey } from '../lib/i18n';
import { copyText } from '../lib/clipboard';
import BrokerActionButton from './BrokerActionButton';
const BROKER_KEY = 'wassel_broker_portal_identity';

function loadIdentity(): { name: string; phone: string } {
  try {
    const raw = appLocalStorage.getItem(BROKER_KEY);
    if (!raw) return { name: '', phone: '' };
    const v = JSON.parse(raw) as { name?: unknown; phone?: unknown };
    return { name: typeof v.name === 'string' ? v.name : '', phone: typeof v.phone === 'string' ? v.phone : '' };
  } catch (e) {
    // Private mode / blocked storage: the broker just types their name again.
    console.error('[broker-portal] identity read failed:', e);
    return { name: '', phone: '' };
  }
}

function saveIdentity(name: string, phone: string): void {
  try {
    appLocalStorage.setItem(BROKER_KEY, JSON.stringify({ name, phone }));
  } catch (e) {
    console.error('[broker-portal] identity save failed:', e);
  }
}

const REASONS: Record<string, TKey> = {
  invalid_phone: 'err_invalid_phone',
  invalid_broker_phone: 'err_invalid_broker_phone',
  broker_name_required: 'err_broker_name_required',
  already_sent: 'err_already_sent',
  phone_limit: 'err_phone_limit',
  daily_cap: 'err_daily_cap',
  rate_limited: 'err_rate_limited',
  sending_disabled: 'err_sending_disabled',
};

export default function SendToClientModal({ token, projectId, projectName, isAr, canSend, brochures, onClose }: {
  token: string; projectId: string; projectName: string; isAr: boolean; canSend: boolean; brochures: PortalFile[]; onClose: () => void;
}) {
  const t = makeT(isAr), { fetchProjectMessage, sendProjectToClient } = useBrokerPortalApi(), current = useCustomerFence(`${token}:${projectId}`);
  const [ident] = useState(loadIdentity);
  const [clientPhone, setClientPhone] = useState(''), [clientName, setClientName] = useState('');
  const [brokerName, setBrokerName] = useState(ident.name), [brokerPhone, setBrokerPhone] = useState(ident.phone);
  const [phase, setPhase] = useState<'form' | 'sending' | 'sent'>('form');
  const [error, setError] = useState<string | null>(null), [attempt, setAttempt] = useState(0);
  const [message, setMessage] = useState<{ ar: string; en: string } | null | undefined>(undefined);
  const [messageError, setMessageError] = useState(false), [messageAttempt, setMessageAttempt] = useState(0);
  const form = useRef<HTMLFormElement>(null), locked = useRef(false), messageTicket = useRef(0);
  const loadMessage = async () => {
    const ticket = ++messageTicket.current;
    try {
      const result = await fetchProjectMessage(token, projectId);
      if (current() && messageTicket.current === ticket) { setMessage(result.message); setMessageError(false); }
    } catch {
      if (current() && messageTicket.current === ticket) { setMessageError(true); setMessageAttempt((value) => value + 1); }
      throw new Error(customerReadFailure(isAr));
    }
  };
  useEffect(() => { void loadMessage().catch(() => {}); return () => { messageTicket.current++; }; }, [token, projectId, fetchProjectMessage]);
  const submit = async () => {
    if (!current() || !canSend || locked.current || phase === 'sent' || !form.current?.reportValidity()) return false;
    if (brokerName.trim().length < 2) { setError(t('err_broker_name_required')); setAttempt((value) => value + 1); return false; }
    locked.current = true; setPhase('sending');
    try {
      const result = await sendProjectToClient(token, { projectId, clientPhone, clientName, brokerName: brokerName.trim(), brokerPhone, lang: isAr ? 'ar' : 'en' });
      if (!current()) return false;
      if (result.ok) { saveIdentity(brokerName.trim(), brokerPhone.trim()); setError(null); setPhase('sent'); return true; }
      setError(t(REASONS[result.reason ?? ''] ?? 'err_generic'));
    } catch { if (!current()) return false; setError(t('err_generic')); }
    finally { locked.current = false; }
    if (current()) { setAttempt((value) => value + 1); setPhase('form'); } return false;
  };
  const text = message ? (isAr ? message.ar : message.en) || message.ar : '', formId = 'broker-send-client';
  return <CustomerModal title={t('sendToClient')} onClose={onClose} busy={phase === 'sending'}
    footer={canSend && phase !== 'sent' ? <Button tone="main" type="submit" form={formId} busy={phase === 'sending'}><Send size={18} />{t('send')}</Button> : undefined}>
    <p>{projectName}</p>
    {canSend && phase !== 'sent' && <form ref={form} id={formId} className="space-y-4" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      <p>{t('sendIntro')}</p>
      <TextField label={t('clientPhone')} type="tel" inputMode="tel" dir="ltr" autoComplete="off" required value={clientPhone} onChange={setClientPhone} />
      <TextField label={t('clientName')} value={clientName} onChange={setClientName} maxLength={80} />
      <TextField label={t('brokerName')} value={brokerName} onChange={setBrokerName} maxLength={80} required />
      <TextField label={t('brokerPhone')} type="tel" inputMode="tel" dir="ltr" value={brokerPhone} onChange={setBrokerPhone} />
      {error && <FailureBanner message={error} attempt={attempt} onRetry={async () => { if (!await submit()) throw new Error(error); }} onClose={() => setError(null)} />}
    </form>}
    {phase === 'sent' && <section className="customer-panel" role="status"><CheckCircle2 aria-hidden size={40} /><h2>{t('sentTitle')}</h2><p>{t('sentBody')}</p>
      <Button tone="secondary" onClick={() => { setClientPhone(''); setClientName(''); setPhase('form'); }}>{t('sendAnother')}</Button></section>}
    {!canSend && <p role="status">{t('err_sending_disabled')}</p>}
    <section className="space-y-3"><h2>{t('orYourself')}</h2>
      {message === undefined && !messageError && <LoadingShapes variant="cards" />}
      {messageError && <FailureBanner placement="in-place" message={customerReadFailure(isAr)} attempt={messageAttempt} onRetry={loadMessage} />}
      {text && <div className="customer-panel"><p className="whitespace-pre-wrap" dir={isAr ? 'rtl' : 'ltr'}>{text}</p>
        <BrokerActionButton scope={`${token}:${projectId}:${text}`} action={(current) => copyText(text, t('messageCopied'), t('copyFailed'), current)} failure={t('copyFailed')} success={t('messageCopied')}><Copy size={20} />{t('copyMessage')}</BrokerActionButton></div>}
      {brochures.filter((brochure) => brochure.download).map((brochure) => <a key={brochure.id} href={brochure.download ?? undefined} className="flex items-center gap-2 px-3 py-3 rounded-xl bg-white border border-sand text-charcoal"><Download size={16} aria-hidden /><span>{t('downloadBrochure')} — {brochure.name}</span></a>)}
    </section>
  </CustomerModal>;
}
