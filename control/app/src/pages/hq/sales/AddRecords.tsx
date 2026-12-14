// Adding a company or a broker: one window each, a few boxes, then the new record opens (P13, F1).
import { useEffect, useMemo, useState } from 'react';
import { Overlay } from '@/components/ui/standard/Overlay';
import { TextField, MoneyField } from '@/components/ui/standard/Field';
import { SelectField } from '@/components/ui/standard/SelectField';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { toDateValue } from '@/components/ui/standard/dates';
import { normalizeArabicSearch } from '@/components/ui/standard/search';
import type { HqSource } from '../../../data/hq';
import {
  BROKERS_MANAGE, BROKERS_VIEW, LEAD_SOURCES, loadBrokers, saveBroker, saveProspect, saveReferral,
  type BrokerInput, type CommissionKind, type LeadSource, type SalesBroker, type SalesRow,
} from '../../../data/sales';
import { useCan } from '../access';
import { refusalMessage } from '../ui';
import { Choices, linkClass, useSalesWords } from './salesUi';
import { placeName, useGeo } from './CompanyExtras';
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

/** A referral as the database keeps it, from the broker's own terms (every field is sent: the save overwrites). Its
 * status follows the company's stage. */
export function referralFromTerms(broker: SalesBroker) {
  return {
    referredOn: toDateValue(new Date()),
    commissionKind: broker.commissionKind,
    commissionPercent: broker.commissionKind === 'percent' ? broker.commissionPercent : null,
    commissionSar: broker.commissionKind === 'fixed' ? broker.commissionSar : null,
    status: 'active' as const,
    paidOn: null,
    paidSar: null,
    note: null,
  };
}

/** The «إضافة وسيط» choice of a broker picker (only with brokers.manage). */
export const NEW_BROKER = '__new_broker';

/**
 * A small window over a form that picks a broker: the name, person or company, and the terms. It saves the broker and
 * hands back its id, so the form underneath selects it and keeps everything typed (U1).
 */
export function QuickBrokerWindow({ source, open, onClose, onAdded }: {
  source: HqSource; open: boolean; onClose: () => void; onAdded: (broker: SalesBroker) => void;
}) {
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
      const input = brokerInput(draft, true);
      const saved = await saveBroker(source, null, input);
      onAdded({
        id: saved.id, number: saved.number ?? 0, name: input.name, kind: input.kind, phone: null, email: null,
        commissionKind: input.commissionKind, commissionPercent: input.commissionPercent ?? null, commissionSar: input.commissionSar ?? null,
        note: null, active: true, referred: 0, won: 0, due: 0, paid: 0, dueFixedSar: 0, duePercent: 0, paidSar: 0, referrals: [],
      });
    } catch (error) {
      failure.report(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    // replace: drawn as a layer of the form's own window, which keeps its values underneath and shows again on close.
    <Overlay open={open} onClose={onClose} title={w.newBrokerTitle} closeBlocked={busy} replace
      primary={{ label: w.addBrokerButton, onClick: save, busy }} secondary={{ label: w.cancel, onClick: onClose }}>
      {failure.banner}
      <BrokerFields draft={draft} onChange={setDraft} tried={tried} w={w} short />
    </Overlay>
  );
}

/** A broker picker with «إضافة وسيط» at its end for those who manage brokers. */
export function BrokerPicker({ source, label, value, brokers, empty, onChange, onBrokerAdded }: {
  source: HqSource; label: string; value: string; brokers: SalesBroker[]; empty: string; onChange: (id: string) => void;
  onBrokerAdded: (broker: SalesBroker) => void;
}) {
  const { w } = useSalesWords();
  const canAdd = useCan(BROKERS_MANAGE);
  const [adding, setAdding] = useState(false);
  return (
    <>
      <SelectField label={label} value={value}
        options={[{ value: '', label: empty }, ...brokers.map((broker) => ({ value: broker.id, label: broker.name })),
          ...(canAdd ? [{ value: NEW_BROKER, label: `+ ${w.newBroker}` }] : [])]}
        onChange={(id) => (id === NEW_BROKER ? setAdding(true) : onChange(id))} />
      <QuickBrokerWindow source={source} open={adding} onClose={() => setAdding(false)}
        onAdded={(broker) => { setAdding(false); onBrokerAdded(broker); onChange(broker.id); }} />
    </>
  );
}

export function AddCompany({ source, open, onClose, onAdded, existing }: {
  source: HqSource; open: boolean; onClose: () => void; existing: SalesRow[]; onAdded: (id: string) => void;
}) {
  const { w } = useSalesWords();
  const manageBrokers = useCan(BROKERS_MANAGE);
  const seeBrokers = useCan(BROKERS_VIEW);
  const canRefer = manageBrokers && seeBrokers;
  const [name, setName] = useState('');
  const [city, setCity] = useState('');
  const [cityId, setCityId] = useState('');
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
    setName(''); setCity(''); setCityId(''); setPhone(''); setWebsite(''); setLeadSource(''); setBrokerId(''); setTried(false); setDoneNote(null); failure.clear();
    if (canRefer) loadBrokers(source).then((data) => setBrokers(data.items.filter((broker) => broker.active)), () => setBrokers([]));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // The city from the geography when HQ has it (the region fills in by itself), else typed as before.
  const { language } = useSalesWords();
  const geoCities = useGeo(source, 'cities', null, false);
  const picked = geoCities.items.find((item) => item.id === cityId);
  const nameProblem = name.trim().length < 2 ? w.writeName : undefined;
  // F4: companies already in the list whose name holds what is typed, so the same company is not added twice.
  const names = useMemo(() => existing.map((row) => ({ id: row.id, name: row.name, key: normalizeArabicSearch(row.name) })), [existing]);
  const typed = normalizeArabicSearch(name);
  const matches = typed.length >= 2 ? names.filter((row) => row.key.includes(typed)).slice(0, 3) : [];
  const phoneWrong = phoneProblem(phone, w);
  const save = async () => {
    setTried(true);
    if (nameProblem || phoneWrong) return;
    setBusy(true);
    failure.clear();
    try {
      const saved = await saveProspect(source, null, {
        name: name.trim(), ...(picked ? { city: picked.ar, cityId: picked.id } : { city: clean(city) }), phone: clean(phone), website: clean(website),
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
        <div className="flex flex-col gap-2">
          <TextField label={w.name} value={name} onChange={setName} required placeholder={w.nameExample} error={tried ? nameProblem : undefined} autoFocus />
          {matches.length > 0 && (
            <ul aria-label={w.existsLabel} className="flex flex-col gap-1 text-base">
              {matches.map((row) => (
                <li key={row.id} className="flex flex-wrap items-center gap-2">
                  <bdi className="text-brand-shade">{row.name}</bdi>
                  <button type="button" className={linkClass} onClick={() => onAdded(row.id)}>{w.exists}</button>
                </li>
              ))}
            </ul>
          )}
        </div>
        {geoCities.items.length > 0 ? (
          <SelectField label={w.city} value={cityId} onChange={setCityId}
            options={[{ value: '', label: w.notSet }, ...geoCities.items.map((item) => ({
              value: item.id, label: placeName(item.ar, item.en, language), group: placeName(item.regionAr, item.regionEn, language) || undefined }))]} />
        ) : <TextField label={w.city} value={city} onChange={setCity} optional />}
        <TextField label={w.phone} value={phone} onChange={setPhone} optional dir="ltr" inputMode="tel" error={tried ? phoneWrong : undefined} />
        <TextField label={w.website} value={website} onChange={setWebsite} optional dir="ltr" inputMode="url" />
        {!brokerId && (
          <SelectField label={w.sourceLabel} value={leadSource}
            options={[{ value: '', label: w.notSet }, ...LEAD_SOURCES.map((value) => ({ value, label: w.source[value] }))]}
            onChange={(value) => setLeadSource(value as LeadSource | '')} />
        )}
        {canRefer && (
          <BrokerPicker source={source} label={w.referredBy} value={brokerId} brokers={brokers} empty={w.noBroker} onChange={setBrokerId}
            onBrokerAdded={(broker) => setBrokers((current) => [...current, broker])} />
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

export function BrokerFields({ draft, onChange, tried, w, short = false }: {
  draft: BrokerDraft; onChange: (draft: BrokerDraft) => void; tried: boolean; w: SalesWords;
  /** Only the name, person or company, and the terms (adding a broker in place). */
  short?: boolean;
}) {
  const problems = brokerProblems(draft, w);
  const set = <K extends keyof BrokerDraft>(key: K, value: BrokerDraft[K]) => onChange({ ...draft, [key]: value });
  return (
    <div className="flex flex-col gap-4">
      <TextField label={w.name} value={draft.name} onChange={(value) => set('name', value)} required placeholder={w.brokerNameExample}
        error={tried ? problems.name : undefined} />
      <Choices label={w.kindLabel} value={draft.kind} onChange={(value) => set('kind', value === 'company' ? 'company' : 'person')}
        options={[{ value: 'person', label: w.person }, { value: 'company', label: w.companyKind }]} />
      {!short && (
        <>
          <TextField label={w.phone} value={draft.phone} onChange={(value) => set('phone', value)} optional dir="ltr" inputMode="tel"
            error={tried ? problems.phone : undefined} />
          <TextField label={w.email} value={draft.email} onChange={(value) => set('email', value)} optional dir="ltr" inputMode="email"
            error={tried ? problems.email : undefined} />
        </>
      )}
      <Choices label={w.commissionKind} value={draft.commissionKind} onChange={(value) => set('commissionKind', value === 'fixed' ? 'fixed' : 'percent')}
        options={[{ value: 'percent', label: w.percentKind }, { value: 'fixed', label: w.fixedKind }]} />
      {draft.commissionKind === 'percent'
        ? <TextField label={w.percentField} value={draft.percent} onChange={(value) => set('percent', value)} optional dir="ltr" inputMode="decimal"
            error={tried ? problems.percent : undefined} />
        : <MoneyField label={w.amountField} value={draft.sar} onChange={(value) => set('sar', value)} optional />}
      {!short && <TextField label={w.note} value={draft.note} onChange={(value) => set('note', value)} optional textarea rows={2} />}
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
