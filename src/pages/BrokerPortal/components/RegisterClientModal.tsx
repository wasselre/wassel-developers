/** A request for company review; the receipt never discloses whether the client already exists. */
import { useRef, useState } from 'react';
import { CheckCircle2, UserPlus } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { TextField } from '@/components/ui/standard/Field';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { CustomerModal, useCustomerFence } from '../../public/CustomerStandard';
import { useBrokerPortalApi } from '../lib/apiContext';
import { makeT } from '../lib/i18n';

export default function RegisterClientModal({ token, projectId, projectName, isAr, onClose }: {
  token: string; projectId: string; projectName: string; isAr: boolean; onClose: () => void;
}) {
  const t = makeT(isAr), { registerClient } = useBrokerPortalApi(), current = useCustomerFence(`${token}:${projectId}`);
  const [name, setName] = useState(''), [phone, setPhone] = useState(''), [note, setNote] = useState('');
  const [phase, setPhase] = useState<'form' | 'sending' | 'sent'>('form');
  const [error, setError] = useState(''), [attempt, setAttempt] = useState(0);
  const form = useRef<HTMLFormElement>(null), locked = useRef(false);
  const submit = async () => {
    if (!current() || locked.current || phase === 'sent' || !form.current?.reportValidity()) return false;
    if (name.trim().length < 2) { setError(t('registerErrName')); setAttempt((value) => value + 1); return false; }
    locked.current = true; setPhase('sending');
    try {
      await registerClient(token, { projectId, clientName: name.trim(), clientPhone: phone.trim(), note: note.trim() });
      if (!current()) return false;
      setError(''); setPhase('sent'); return true;
    } catch (reason) {
      if (!current()) return false;
      const { code, status } = reason as { code?: string; status?: number };
      setError(t(code === 'client_name' ? 'registerErrName' : code === 'client_phone' ? 'registerErrPhone' : code === 'rate' ? 'registerErrRate' : status === 404 ? 'registerErrGone' : 'registerFailed'));
      setAttempt((value) => value + 1); setPhase('form'); return false;
    } finally { locked.current = false; }
  };
  const formId = 'broker-register-client';
  return <CustomerModal title={t('registerClient')} busy={phase === 'sending'} onClose={onClose}
    footer={phase !== 'sent' ? <Button tone="main" type="submit" form={formId} busy={phase === 'sending'}><UserPlus size={18} />{t('registerSubmit')}</Button> : undefined}>
    <p>{projectName}</p>
    {phase !== 'sent' ? <form id={formId} ref={form} className="space-y-4" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      <p>{t('registerIntro')}</p>
      <TextField label={t('registerClientName')} value={name} onChange={setName} maxLength={120} required />
      <TextField label={t('clientPhone')} value={phone} onChange={setPhone} type="tel" inputMode="tel" dir="ltr" autoComplete="off" required />
      <TextField label={t('registerNote')} value={note} onChange={setNote} maxLength={500} />
      {error && <FailureBanner message={error} attempt={attempt} onRetry={async () => { if (!await submit()) throw new Error(error); }} onClose={() => setError('')} />}
    </form> : <section role="status" className="customer-panel">
      <CheckCircle2 aria-hidden size={40} /><h2>{t('registerSentTitle')}</h2><p>{t('registerSentBody')}</p>
      <Button tone="secondary" onClick={() => { setName(''); setPhone(''); setNote(''); setPhase('form'); }}>{t('registerAnother')}</Button>
    </section>}
  </CustomerModal>;
}
