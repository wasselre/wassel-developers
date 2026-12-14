// The company page's windows: logging a contact, the next step, «لم تتم» with its reason, a person, and a referral.
import { useEffect, useState } from 'react';
import { Overlay } from '@/components/ui/standard/Overlay';
import { TextField, MoneyField, Tick } from '@/components/ui/standard/Field';
import { SelectField } from '@/components/ui/standard/SelectField';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { DateTimePicker } from '@/components/ui/standard/DateTimePicker';
import { toDateValue } from '@/components/ui/standard/dates';
import type { HqSource } from '../../../data/hq';
import {
  ACTIVITY_KINDS, COMMISSION_STATUSES, LOST_REASONS, addActivity, loadBrokers, saveContact, saveProspect, saveReferral,
  type ActivityKind, type CommissionKind, type CommissionStatus, type LostReason, type SalesBroker, type SalesContact,
  type SalesProspect, type SalesReferral,
} from '../../../data/sales';
import { clean, emailProblem, phoneProblem, useWindowFailure } from './AddRecords';
import { Choices, useSalesWords } from './salesUi';

type When = 'now' | 'hour' | 'yesterday' | 'other';
const OTHER = '__other';

/** The moment a contact happened, as the database keeps it (Riyadh time). */
function momentOf(when: When, day: string, time: string): string {
  const now = new Date();
  if (when === 'now') return now.toISOString();
  if (when === 'hour') return new Date(now.getTime() - 3_600_000).toISOString();
  if (when === 'yesterday') return new Date(now.getTime() - 86_400_000).toISOString();
  return new Date(`${day}T${time || '12:00'}:00+03:00`).toISOString();
}

export function LogContactWindow({ source, prospect, contacts, open, onClose, onSaved }: {
  source: HqSource; prospect: SalesProspect; contacts: SalesContact[]; open: boolean; onClose: () => void; onSaved: (message: string) => void;
}) {
  const { w } = useSalesWords();
  const [kind, setKind] = useState<ActivityKind>('call');
  const [when, setWhen] = useState<When>('now');
  const [day, setDay] = useState('');
  const [time, setTime] = useState('');
  const [who, setWho] = useState('');
  const [otherName, setOtherName] = useState('');
  const [outcome, setOutcome] = useState('');
  const [nextStep, setNextStep] = useState('');
  const [nextOn, setNextOn] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const failure = useWindowFailure();

  useEffect(() => {
    if (!open) return;
    setKind('call'); setWhen('now'); setDay(''); setTime(''); setOtherName(''); setOutcome(''); setTried(false); failure.clear();
    setWho(contacts.find((contact) => contact.main)?.name ?? contacts[0]?.name ?? '');
    setNextStep(prospect.nextStep ?? ''); setNextOn(prospect.nextStepOn ?? '');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const outcomeProblem = outcome.trim() ? undefined : w.writeHappened;
  const dayMissing = when === 'other' && !day;
  const save = async () => {
    setTried(true);
    if (outcomeProblem || dayMissing) return;
    setBusy(true);
    failure.clear();
    const stepChanged = (clean(nextStep) ?? null) !== (prospect.nextStep ?? null) || (nextOn || null) !== (prospect.nextStepOn ?? null);
    try {
      await addActivity(source, prospect.id, {
        kind, outcome: outcome.trim(), at: momentOf(when, day, time),
        withWhom: who === OTHER ? clean(otherName) : (who || null),
        ...(stepChanged ? { nextStep: clean(nextStep), nextStepOn: nextOn || null } : {}),
      });
      onSaved(w.logged(prospect.name));
    } catch (error) {
      failure.report(error);
    } finally {
      setBusy(false);
    }
  };

  const people = [...contacts.map((contact) => ({ value: contact.name, label: contact.name })), { value: OTHER, label: w.someoneElse }];
  return (
    <Overlay open={open} onClose={onClose} title={w.logTitle(prospect.name)} closeBlocked={busy}
      primary={{ label: w.saveLog, onClick: save, busy }} secondary={{ label: w.cancel, onClick: onClose }}>
      {failure.banner}
      <div className="flex flex-col gap-4">
        <Choices label={w.how} value={kind} onChange={(value) => setKind(value as ActivityKind)}
          options={ACTIVITY_KINDS.map((value) => ({ value, label: w.kind[value] }))} />
        <Choices label={w.when} value={when} onChange={(value) => setWhen(value as When)}
          options={[{ value: 'now', label: w.now }, { value: 'hour', label: w.hourAgo }, { value: 'yesterday', label: w.yesterday }, { value: 'other', label: w.otherTime }]} />
        {when === 'other' && (
          <div>
            <DateTimePicker label={w.whenExact} dateValue={day} timeValue={time} onChange={(nextDay, nextTime) => { setDay(nextDay); setTime(nextTime); }}
              allowPast max={toDateValue(new Date())} from="07:00" to="23:30" />
            {tried && dayMissing && <p className="mt-1 text-sm font-bold text-[#8E2F22]" role="alert">{w.whenExact}</p>}
          </div>
        )}
        {people.length <= 7
          ? <Choices label={w.withWho} value={who} onChange={setWho} options={people} />
          : <SelectField label={w.withWho} value={who} onChange={setWho} options={people} />}
        {who === OTHER && <TextField label={w.otherName} value={otherName} onChange={setOtherName} optional />}
        <TextField label={w.happened} value={outcome} onChange={setOutcome} textarea rows={3} required placeholder={w.happenedExample}
          error={tried ? outcomeProblem : undefined} />
        <TextField label={w.nextField} value={nextStep} onChange={setNextStep} optional placeholder={w.stepExample} />
        <DatePicker label={w.nextOnField} value={nextOn} onChange={setNextOn} optional clearable />
      </div>
    </Overlay>
  );
}

export function NextStepWindow({ source, prospect, open, onClose, onSaved }: {
  source: HqSource; prospect: SalesProspect; open: boolean; onClose: () => void; onSaved: (message: string) => void;
}) {
  const { w } = useSalesWords();
  const [step, setStep] = useState('');
  const [on, setOn] = useState('');
  const [busy, setBusy] = useState(false);
  const failure = useWindowFailure();
  useEffect(() => {
    if (open) { setStep(prospect.nextStep ?? ''); setOn(prospect.nextStepOn ?? ''); failure.clear(); }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const save = async () => {
    setBusy(true);
    failure.clear();
    try {
      await saveProspect(source, prospect.id, { nextStep: clean(step), nextStepOn: on || null });
      onSaved(w.saved);
    } catch (error) {
      failure.report(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Overlay open={open} onClose={onClose} title={w.stepTitle} closeBlocked={busy}
      primary={{ label: w.saveStep, onClick: save, busy }} secondary={{ label: w.cancel, onClick: onClose }}>
      {failure.banner}
      <div className="flex flex-col gap-4">
        <TextField label={w.stepField} value={step} onChange={setStep} optional placeholder={w.stepExample} autoFocus />
        <DatePicker label={w.stepOn} value={on} onChange={setOn} optional clearable />
      </div>
    </Overlay>
  );
}

export function LostWindow({ source, prospect, open, onClose, onSaved }: {
  source: HqSource; prospect: SalesProspect; open: boolean; onClose: () => void; onSaved: (message: string) => void;
}) {
  const { w } = useSalesWords();
  const [reason, setReason] = useState<LostReason | ''>('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const failure = useWindowFailure();
  useEffect(() => {
    if (open) { setReason(''); setTried(false); failure.clear(); }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const save = async () => {
    setTried(true);
    if (!reason) return;
    setBusy(true);
    failure.clear();
    try {
      await saveProspect(source, prospect.id, { stage: 'lost', lostReason: reason });
      onSaved(w.moved(prospect.name, w.stage.lost));
    } catch (error) {
      failure.report(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Overlay open={open} onClose={onClose} title={w.lostTitle(prospect.name)} closeBlocked={busy}
      primary={{ label: w.moveTo(w.stage.lost), onClick: save, busy }} secondary={{ label: w.cancel, onClick: onClose }}>
      {failure.banner}
      <Choices label={w.lostWhy} value={reason} onChange={(value) => setReason(value as LostReason)}
        options={LOST_REASONS.map((value) => ({ value, label: w.lostReason[value] }))} />
      {tried && !reason && <p className="mt-2 text-sm font-bold text-[#8E2F22]" role="alert">{w.chooseReason}</p>}
    </Overlay>
  );
}

export function PersonWindow({ source, prospectId, person, open, onClose, onSaved }: {
  source: HqSource; prospectId: string; person: SalesContact | null; open: boolean; onClose: () => void; onSaved: (message: string) => void;
}) {
  const { w } = useSalesWords();
  const [name, setName] = useState('');
  const [role, setRole] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [main, setMain] = useState(false);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const failure = useWindowFailure();
  useEffect(() => {
    if (!open) return;
    setName(person?.name ?? ''); setRole(person?.role ?? ''); setPhone(person?.phone ?? ''); setEmail(person?.email ?? '');
    setMain(person?.main ?? false); setTried(false); failure.clear();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const problems = { name: name.trim().length < 2 ? w.personNameWrong : undefined, phone: phoneProblem(phone, w), email: emailProblem(email, w) };
  const save = async () => {
    setTried(true);
    if (Object.values(problems).some(Boolean)) return;
    setBusy(true);
    failure.clear();
    try {
      await saveContact(source, prospectId, person?.id ?? null, { name: name.trim(), role: clean(role), phone: clean(phone), email: clean(email), main });
      onSaved(w.saved);
    } catch (error) {
      failure.report(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Overlay open={open} onClose={onClose} title={person ? w.editPerson(person.name) : w.addPerson} closeBlocked={busy}
      primary={{ label: w.savePerson, onClick: save, busy }} secondary={{ label: w.cancel, onClick: onClose }}>
      {failure.banner}
      <div className="flex flex-col gap-4">
        <TextField label={w.name} value={name} onChange={setName} required error={tried ? problems.name : undefined} autoFocus />
        <TextField label={w.role} value={role} onChange={setRole} optional />
        <TextField label={w.mobile} value={phone} onChange={setPhone} optional dir="ltr" inputMode="tel" error={tried ? problems.phone : undefined} />
        <TextField label={w.email} value={email} onChange={setEmail} optional dir="ltr" inputMode="email" error={tried ? problems.email : undefined} />
        <Tick label={w.mainPerson} checked={main} onChange={setMain} />
      </div>
    </Overlay>
  );
}

/** Every field of a referral: the database's save replaces the whole referral, so nothing is left to its defaults. */
export function referralInput(referral: Pick<SalesReferral, 'referredOn' | 'commissionKind' | 'commissionPercent' | 'commissionSar' | 'status' | 'paidOn' | 'note'>) {
  return {
    referredOn: referral.referredOn, commissionKind: referral.commissionKind,
    commissionPercent: referral.commissionKind === 'percent' ? referral.commissionPercent : null,
    commissionSar: referral.commissionKind === 'fixed' ? referral.commissionSar : null,
    status: referral.status, paidOn: referral.status === 'paid' ? referral.paidOn : null, note: referral.note,
  };
}

export function ReferralWindow({ source, prospectId, referral, taken, open, onClose, onSaved }: {
  source: HqSource; prospectId: string; referral: SalesReferral | null; taken: string[]; open: boolean; onClose: () => void; onSaved: (message: string) => void;
}) {
  const { w } = useSalesWords();
  const [brokers, setBrokers] = useState<SalesBroker[] | null>(null);
  const [brokerId, setBrokerId] = useState('');
  const [referredOn, setReferredOn] = useState('');
  const [kind, setKind] = useState<CommissionKind>('percent');
  const [percent, setPercent] = useState('');
  const [sar, setSar] = useState<number | null>(null);
  const [status, setStatus] = useState<CommissionStatus>('pending');
  const [paidOn, setPaidOn] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const failure = useWindowFailure();

  useEffect(() => {
    if (!open) return;
    setTried(false); failure.clear();
    setBrokerId(referral?.brokerId ?? '');
    setReferredOn(referral?.referredOn ?? toDateValue(new Date()));
    setKind(referral?.commissionKind ?? 'percent');
    setPercent(referral?.commissionPercent === null || referral?.commissionPercent === undefined ? '' : String(referral.commissionPercent));
    setSar(referral?.commissionSar ?? null);
    setStatus(referral?.status ?? 'pending');
    setPaidOn(referral?.paidOn ?? '');
    if (!referral) loadBrokers(source).then((data) => setBrokers(data.items.filter((broker) => broker.active && !taken.includes(broker.id))), () => setBrokers([]));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const chooseBroker = (id: string) => {
    setBrokerId(id);
    const broker = brokers?.find((entry) => entry.id === id);
    if (!broker) return;
    // The broker's own terms, which can still be changed for this company.
    setKind(broker.commissionKind);
    setPercent(broker.commissionPercent === null ? '' : String(broker.commissionPercent));
    setSar(broker.commissionSar);
  };
  const percentValue = Number(percent);
  const problems = {
    broker: brokerId ? undefined : w.chooseBroker,
    percent: kind === 'percent' && percent.trim() && (!Number.isFinite(percentValue) || percentValue < 0 || percentValue > 100) ? w.percentRange : undefined,
    paidOn: status === 'paid' && !paidOn ? w.paidOnField : undefined,
  };
  const save = async () => {
    setTried(true);
    if (Object.values(problems).some(Boolean)) return;
    setBusy(true);
    failure.clear();
    try {
      await saveReferral(source, prospectId, brokerId, referralInput({
        referredOn, commissionKind: kind, commissionPercent: percent.trim() ? percentValue : null, commissionSar: sar,
        status, paidOn: paidOn || null, note: referral?.note ?? null,
      }));
      onSaved(w.saved);
    } catch (error) {
      failure.report(error);
    } finally {
      setBusy(false);
    }
  };
  const noBrokers = !referral && brokers !== null && brokers.length === 0;
  return (
    <Overlay open={open} onClose={onClose} title={referral ? w.editReferral(referral.brokerName) : w.referralTitle} closeBlocked={busy}
      primary={noBrokers ? undefined : { label: w.saveReferral, onClick: save, busy }} secondary={{ label: w.cancel, onClick: onClose }}>
      {failure.banner}
      {noBrokers ? <p className="text-base leading-7 text-brand-shade">{w.noActiveBrokers}</p> : (
        <div className="flex flex-col gap-4">
          {!referral && (
            <div>
              <SelectField label={w.brokerField} value={brokerId} onChange={chooseBroker}
                options={[{ value: '', label: w.chooseBroker }, ...(brokers ?? []).map((broker) => ({ value: broker.id, label: broker.name }))]} />
              {tried && problems.broker && <p className="mt-1 text-sm font-bold text-[#8E2F22]" role="alert">{problems.broker}</p>}
            </div>
          )}
          <DatePicker label={w.referredOnField} value={referredOn} onChange={setReferredOn} allowPast past max={toDateValue(new Date())} />
          <Choices label={w.commissionKind} value={kind} onChange={(value) => setKind(value === 'fixed' ? 'fixed' : 'percent')}
            options={[{ value: 'percent', label: w.percentKind }, { value: 'fixed', label: w.fixedKind }]} />
          {kind === 'percent'
            ? <TextField label={w.percentField} value={percent} onChange={setPercent} optional dir="ltr" inputMode="decimal" error={tried ? problems.percent : undefined} />
            : <MoneyField label={w.amountField} value={sar} onChange={setSar} optional />}
          <Choices label={w.statusField} value={status} onChange={(value) => setStatus(value as CommissionStatus)}
            options={COMMISSION_STATUSES.map((value) => ({ value, label: w.status[value] }))} />
          {status === 'paid' && (
            <div>
              <DatePicker label={w.paidOnField} value={paidOn} onChange={setPaidOn} allowPast past max={toDateValue(new Date())} />
              {tried && problems.paidOn && <p className="mt-1 text-sm font-bold text-[#8E2F22]" role="alert">{w.paidOnField}</p>}
            </div>
          )}
        </div>
      )}
    </Overlay>
  );
}

/** «سجّل الدفع»: the day it was paid; the referral keeps everything else as it is. */
export function PaymentWindow({ source, referral, open, onClose, onPaid }: {
  source: HqSource; referral: SalesReferral | null; open: boolean; onClose: () => void; onPaid: (referral: SalesReferral, paidOn: string) => Promise<void>;
}) {
  const { w } = useSalesWords();
  const [paidOn, setPaidOn] = useState('');
  const [busy, setBusy] = useState(false);
  const failure = useWindowFailure();
  useEffect(() => {
    if (open) { setPaidOn(toDateValue(new Date())); failure.clear(); }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  void source;
  const save = async () => {
    if (!referral || !paidOn) return;
    setBusy(true);
    failure.clear();
    try {
      await onPaid(referral, paidOn);
    } catch (error) {
      failure.report(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Overlay open={open && referral !== null} onClose={onClose} title={referral ? w.payTitle(referral.prospectName ?? referral.brokerName) : w.recordPayment}
      closeBlocked={busy} primary={{ label: w.recordPayment, onClick: save, busy }} secondary={{ label: w.cancel, onClick: onClose }}>
      {failure.banner}
      <DatePicker label={w.paidOnField} value={paidOn} onChange={setPaidOn} allowPast past max={toDateValue(new Date())} />
    </Overlay>
  );
}
