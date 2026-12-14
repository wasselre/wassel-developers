// Adding a company or a broker: one window each, a few boxes, then the new record opens (P13, F1).
import { useEffect, useState } from 'react';
import { Overlay } from '@/components/ui/standard/Overlay';
import { TextField, MoneyField } from '@/components/ui/standard/Field';
import { SelectField } from '@/components/ui/standard/SelectField';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { toDateValue } from '@/components/ui/standard/dates';
import type { HqSource } from '../../../data/hq';
import {
  BROKERS_MANAGE, BROKERS_VIEW, LEAD_SOURCES, loadBrokers, saveBroker, saveProspect, saveReferral,
  type BrokerInput, type CommissionKind, type LeadSource, type SalesBroker, type SalesOwner,
} from '../../../data/sales';
import { useCan } from '../access';
import { refusalMessage } from '../ui';
import { Choices, useSalesWords } from './salesUi';
import type { SalesWords } from './salesText';

export const clean = (value: string) => value.trim() || null;
export const phoneProblem = (value: string, w: SalesWords) => (value.trim() && !/^\+?[0-9\s-]{6,20}$/.test(value.trim()) ? w.phoneWrong : undefined);
export const emailProblem = (value: string, w: SalesWords) => (value.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim()) ? w.emailWrong : undefined);

type Failure = { message: string; attempt: number } | null;

/** The window's failure line: the database's refusal in words, and what was typed stays (S3). */
export function useWindowFailure() {
  const { language } = useSalesWords();
  const [failure, setFailure] = useState<Failure>(null);
  const report = (error: unknown) => setFailure((current) => ({ message: refusalMessage(error, language), attempt: (current?.attempt ?? 0) + 1 }));
  const banner = failure ? <div className="mb-4"><FailureBanner message={failure.message} attempt={failure.attempt} onClose={() => setFailure(null)} /></div> : null;
  return { banner, report, clear: () => setFailure(null) };
}

/** A referral as the database keeps it, from the broker's own terms (every field is sent: the save overwrites). */
export function referralFromTerms(broker: SalesBroker) {
  return {
    referredOn: toDateValue(new Date()),
    commissionKind: broker.commissionKind,
    commissionPercent: broker.commissionKind === 'percent' ? broker.commissionPercent : null,
    commissionSar: broker.commissionKind === 'fixed' ? broker.commissionSar : null,
    status: 'pending' as const,
    paidOn: null,
    note: null,
  };
}

export function AddCompany({ source, open, onClose, onAdded }: {
  source: HqSource; open: boolean; onClose: () => void; owners: SalesOwner[]; onAdded: (id: string) => void;
}) {
  const { w } = useSalesWords();
  const manageBrokers = useCan(BROKERS_MANAGE);
  const seeBrokers = useCan(BROKERS_VIEW);
  const canRefer = manageBrokers && seeBrokers;
  const [name, setName] = useState('');
  const [city, setCity] = useState('');
  const [phone, setPhone] = useState('');
  const [website, setWebsite] = useState('');
  const [leadSource, setLeadSource] = useState<LeadSource | ''>('');
  const [brokerId, setBrokerId] = useState('');
  const [brokers, setBrokers] = useState<SalesBroker[]>([]);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [doneNote, setDoneNote] = useState<{ id: string; name: string } | null>(null);
  const failure = useWindowFailure();

  useEffect(() => {
    if (!open) return;
    setName(''); setCity(''); setPhone(''); setWebsite(''); setLeadSource(''); setBrokerId(''); setTried(false); setDoneNote(null); failure.clear();
    if (canRefer) loadBrokers(source).then((data) => setBrokers(data.items.filter((broker) => broker.active)), () => setBrokers([]));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const nameProblem = name.trim().length < 2 ? w.writeName : undefined;
  const phoneWrong = phoneProblem(phone, w);
  const save = async () => {
    setTried(true);
    if (nameProblem || phoneWrong) return;
    setBusy(true);
    failure.clear();
    try {
      const saved = await saveProspect(source, null, {
        name: name.trim(), city: clean(city), phone: clean(phone), website: clean(website),
        source: brokerId ? 'referral' : (leadSource || null),
      });
      const broker = brokers.find((entry) => entry.id === brokerId);
      if (broker) {
        try {
          await saveReferral(source, saved.id, broker.id, referralFromTerms(broker));
        } catch {
          // The company is saved; say what is left and let them open it (never a silent half-save).
          setDoneNote({ id: saved.id, name: name.trim() });
          return;
        }
      }
      onAdded(saved.id);
    } catch (error) {
      failure.report(error);
    } finally {
      setBusy(false);
    }
  };

  if (doneNote) {
    return (
      <Overlay open={open} onClose={onClose} title={w.addTitle} primary={{ label: w.openCompany, onClick: () => onAdded(doneNote.id) }}>
        <p className="text-base leading-7 text-brand-shade">{w.addedButReferral(doneNote.name)}</p>
      </Overlay>
    );
  }
  return (
    <Overlay open={open} onClose={onClose} title={w.addTitle} closeBlocked={busy}
      primary={{ label: w.addCompany, onClick: save, busy }} secondary={{ label: w.cancel, onClick: onClose }}>
      {failure.banner}
      <div className="flex flex-col gap-4">
        <TextField label={w.name} value={name} onChange={setName} required placeholder={w.nameExample} error={tried ? nameProblem : undefined} autoFocus />
        <TextField label={w.city} value={city} onChange={setCity} optional />
        <TextField label={w.phone} value={phone} onChange={setPhone} optional dir="ltr" inputMode="tel" error={tried ? phoneWrong : undefined} />
        <TextField label={w.website} value={website} onChange={setWebsite} optional dir="ltr" inputMode="url" />
        {!brokerId && (
          <SelectField label={w.sourceLabel} value={leadSource}
            options={[{ value: '', label: w.notSet }, ...LEAD_SOURCES.map((value) => ({ value, label: w.source[value] }))]}
            onChange={(value) => setLeadSource(value as LeadSource | '')} />
        )}
        {canRefer && brokers.length > 0 && (
          <SelectField label={w.referredBy} value={brokerId}
            options={[{ value: '', label: w.noBroker }, ...brokers.map((broker) => ({ value: broker.id, label: broker.name }))]}
            onChange={setBrokerId} />
        )}
      </div>
    </Overlay>
  );
}

export type BrokerDraft = {
  name: string; kind: 'person' | 'company'; phone: string; email: string; commissionKind: CommissionKind;
  percent: string; sar: number | null; note: string;
};

export const emptyBroker: BrokerDraft = { name: '', kind: 'person', phone: '', email: '', commissionKind: 'percent', percent: '', sar: null, note: '' };

export function draftOf(broker: SalesBroker): BrokerDraft {
  return {
    name: broker.name, kind: broker.kind, phone: broker.phone ?? '', email: broker.email ?? '', commissionKind: broker.commissionKind,
    percent: broker.commissionPercent === null ? '' : String(broker.commissionPercent), sar: broker.commissionSar, note: broker.note ?? '',
  };
}

export function brokerProblems(draft: BrokerDraft, w: SalesWords) {
  const percent = Number(draft.percent);
  return {
    name: draft.name.trim().length < 2 ? w.writeBrokerName : undefined,
    phone: phoneProblem(draft.phone, w),
    email: emailProblem(draft.email, w),
    percent: draft.commissionKind === 'percent' && draft.percent.trim() && (!Number.isFinite(percent) || percent < 0 || percent > 100) ? w.percentRange : undefined,
  };
}

/** Every field of the broker: the database's save replaces the whole broker. */
export function brokerInput(draft: BrokerDraft, active: boolean): BrokerInput {
  return {
    name: draft.name.trim(), kind: draft.kind, phone: clean(draft.phone), email: clean(draft.email), commissionKind: draft.commissionKind,
    commissionPercent: draft.commissionKind === 'percent' && draft.percent.trim() ? Number(draft.percent) : null,
    commissionSar: draft.commissionKind === 'fixed' ? draft.sar : null,
    note: clean(draft.note), active,
  };
}

export function BrokerFields({ draft, onChange, tried, w }: { draft: BrokerDraft; onChange: (draft: BrokerDraft) => void; tried: boolean; w: SalesWords }) {
  const problems = brokerProblems(draft, w);
  const set = <K extends keyof BrokerDraft>(key: K, value: BrokerDraft[K]) => onChange({ ...draft, [key]: value });
  return (
    <div className="flex flex-col gap-4">
      <TextField label={w.name} value={draft.name} onChange={(value) => set('name', value)} required placeholder={w.brokerNameExample}
        error={tried ? problems.name : undefined} />
      <Choices label={w.kindLabel} value={draft.kind} onChange={(value) => set('kind', value === 'company' ? 'company' : 'person')}
        options={[{ value: 'person', label: w.person }, { value: 'company', label: w.companyKind }]} />
      <TextField label={w.phone} value={draft.phone} onChange={(value) => set('phone', value)} optional dir="ltr" inputMode="tel"
        error={tried ? problems.phone : undefined} />
      <TextField label={w.email} value={draft.email} onChange={(value) => set('email', value)} optional dir="ltr" inputMode="email"
        error={tried ? problems.email : undefined} />
      <Choices label={w.commissionKind} value={draft.commissionKind} onChange={(value) => set('commissionKind', value === 'fixed' ? 'fixed' : 'percent')}
        options={[{ value: 'percent', label: w.percentKind }, { value: 'fixed', label: w.fixedKind }]} />
      {draft.commissionKind === 'percent'
        ? <TextField label={w.percentField} value={draft.percent} onChange={(value) => set('percent', value)} optional dir="ltr" inputMode="decimal"
            error={tried ? problems.percent : undefined} />
        : <MoneyField label={w.amountField} value={draft.sar} onChange={(value) => set('sar', value)} optional />}
      <TextField label={w.note} value={draft.note} onChange={(value) => set('note', value)} optional textarea rows={2} />
    </div>
  );
}

export function AddBroker({ source, open, onClose, onAdded }: { source: HqSource; open: boolean; onClose: () => void; onAdded: (id: string) => void }) {
  const { w } = useSalesWords();
  const [draft, setDraft] = useState<BrokerDraft>(emptyBroker);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const failure = useWindowFailure();
  useEffect(() => {
    if (open) { setDraft(emptyBroker); setTried(false); failure.clear(); }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const save = async () => {
    setTried(true);
    if (Object.values(brokerProblems(draft, w)).some(Boolean)) return;
    setBusy(true);
    failure.clear();
    try {
      const saved = await saveBroker(source, null, brokerInput(draft, true));
      onAdded(saved.id);
    } catch (error) {
      failure.report(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Overlay open={open} onClose={onClose} title={w.addBroker} closeBlocked={busy}
      primary={{ label: w.addBrokerButton, onClick: save, busy }} secondary={{ label: w.cancel, onClick: onClose }}>
      {failure.banner}
      <BrokerFields draft={draft} onChange={setDraft} tried={tried} w={w} />
    </Overlay>
  );
}
