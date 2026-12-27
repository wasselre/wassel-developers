// The company page's windows: logging a contact, the next step, «لم تتم» with its reason, a person, and a referral.
import { useEffect, useState } from 'react';
import { Overlay } from '@/components/ui/standard/Overlay';
import { TextField, MoneyField, Tick } from '@/components/ui/standard/Field';
import { SelectField } from '@/components/ui/standard/SelectField';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { DateTimePicker } from '@/components/ui/standard/DateTimePicker';
import { toDateValue } from '@/components/ui/standard/dates';
import type { HqSource } from '../../../data/hq';
import { refusalMessage } from '../ui';
import { useCan } from '../access';
import {
  ACTIVITY_KINDS, LOST_REASONS, VISITS, VISITS_PLAN_ALL, nextDay, riyadhToday, saveNext, VISIT_RESULTS, visitStageMove, addActivityWithVoice, loadBrokers, transcribeVoice, saveContact, saveProspect, saveReferral,
  type ActivityKind, type CommissionKind, type LostReason, type SalesBroker, type SalesContact,
  type SalesProspect, type SalesReferral, type SalesTeammate, type SalesStage, type VisitResult,
} from '../../../data/sales';
import { VoiceRecorder, type Recording } from '../VoiceRecorder';
import { BrokerPicker, clean, emailProblem, phoneProblem, useWindowFailure } from './AddRecords';
import { NextFields, currentNext, goToField, nextInput, nextProblem, type NextDraft } from './nextStep';
import { Choices, Terms, stepWords, useSalesWords } from './salesUi';

const NO_NEXT: NextDraft = { kind: '', step: '', on: '', by: '' };
const NOBODY: SalesTeammate[] = [];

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

export function LogContactWindow({ source, prospect, contacts, team = NOBODY, open, onClose, onSaved, visitId = null, ask = false }: {
  source: HqSource; prospect: SalesProspect; contacts: SalesContact[]; team?: SalesTeammate[]; open: boolean; onClose: () => void;
  /** The message to show; with the stage the company is in after the save. */
  onSaved: (message: string, stage?: SalesStage) => void;
  /** Recording a visit from «زيارات اليوم»: the contact is a visit, and the plan marks it done in the same save. */
  visitId?: string | null;
  /** From «المتابعات»: what comes next must be answered, even with nothing set before. */
  ask?: boolean;
}) {
  const { w } = useSalesWords();
  const planOwn = useCan(VISITS);
  const planOthers = useCan(VISITS_PLAN_ALL);
  const canVisit = planOwn || planOthers;
  const [kind, setKind] = useState<ActivityKind>('call');
  const [when, setWhen] = useState<When>('now');
  const [day, setDay] = useState('');
  const [time, setTime] = useState('');
  const [who, setWho] = useState('');
  const [otherName, setOtherName] = useState('');
  const [outcome, setOutcome] = useState('');
  const [result, setResult] = useState<VisitResult | ''>('');
  const [reason, setReason] = useState<LostReason | ''>('');
  const [voice, setVoice] = useState<Recording | null>(null);
  const [next, setNext] = useState<NextDraft>(NO_NEXT);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const failure = useWindowFailure();
  const today = riyadhToday();
  const hasNext = Boolean(prospect.nextStep || prospect.nextStepOn);
  const keeps = hasNext && prospect.nextStepKind !== 'visit' && !visitId && !ask;

  useEffect(() => {
    if (!open) return;
    setKind(visitId ? 'visit' : 'call'); setWhen('now'); setDay(''); setTime(''); setOtherName(''); setOutcome(''); setResult(''); setReason(''); setVoice(null); setTried(false); failure.clear();
    setWho(contacts.find((contact) => contact.main)?.name ?? contacts[0]?.name ?? '');
    // A call with nothing planned needs no answer. From «المتابعات» the step is what was just done, so it is asked again;
    // elsewhere a follow-up stays as it is unless the person changes it.
    setNext(visitId || ask || (hasNext && !keeps) ? NO_NEXT : keeps ? currentNext(prospect) : { ...NO_NEXT, kind: 'none' });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // What happened, in words or in a voice note (or both).
  const outcomeProblem = outcome.trim() || voice ? undefined : w.writeOrRecord;
  const dayMissing = when === 'other' && !day;
  // A visit says how it went: the result moves the company's stage.
  const isVisit = Boolean(visitId) || kind === 'visit';
  const resultMissing = isVisit && !result;
  // Where the result takes the company (the database's own rule), said before saving. A visit dated before the
  // company's last one moves nothing; the database decides that, and the saved message says the stage it is in.
  const moveTo = isVisit && result ? visitStageMove(prospect.stage, result) : null;
  const ends = moveTo === 'lost';
  const reasonMissing = ends && !reason;
  const pickResult = (value: string) => {
    const picked = value as VisitResult;
    setResult(picked);
    // The likely answer to «ماذا بعد ذلك؟», for the person to complete or change.
    if (picked === 'revisit' || picked === 'interested') setNext((current) => ({ ...(current.step && current.step === prospect.nextStep ? NO_NEXT : current), kind: picked === 'revisit' && canVisit ? 'visit' : 'follow' }));
    // The likely reason first; the person can change it.
    setReason(picked === 'not_interested' ? 'no_need' : '');
  };
  // A visit always says what comes next, even when that is nothing (its result suggests the likely answer).
  const draft = next;
  const kept = keeps && !isVisit && JSON.stringify(draft) === JSON.stringify(currentNext(prospect));
  // Today's visit is being recorded, so the next one is tomorrow at the soonest.
  const earliest = { visit: isVisit ? nextDay(today) : today, follow: today };
  const nextMissing = ends ? null : nextProblem(draft, earliest);
  const save = async () => {
    setTried(true);
    // A refused save brings the person to the first problem (a phone window may be scrolled past it).
    const first = resultMissing ? 'log-result' : reasonMissing ? 'log-reason' : outcomeProblem ? 'log-outcome' : dayMissing ? 'log-when' : nextMissing?.field ?? null;
    if (first) { goToField(first); return; }
    setBusy(true);
    failure.clear();
    try {
      const saved = await addActivityWithVoice(source, prospect.id, {
        kind, outcome: clean(outcome), at: momentOf(when, day, time),
        withWhom: who === OTHER ? clean(otherName) : (who || null),
        ...(!ends && !kept && (draft.kind !== 'none' || hasNext || isVisit || ask) ? { next: nextInput(draft) } : {}),
        ...(visitId ? { visitId } : {}),
        ...(isVisit && result ? { visitResult: result } : {}),
        ...(ends && reason ? { lostReason: reason } : {}),
      }, voice ? { file: voice.file, durationS: voice.durationS } : null);
      // The voice note goes to the transcriber after the save; if that cannot start, the log offers «تحويل إلى نص».
      const voiceId = (saved as { voiceId?: string | null }).voiceId;
      if (voiceId) await transcribeVoice(source, voiceId).catch(() => undefined);
      const stage = (saved as { stage?: SalesStage }).stage;
      const moved = stage && stage !== prospect.stage ? stage : undefined;
      onSaved(moved ? w.visitLoggedStage(prospect.name, w.stage[moved]) : isVisit ? w.visitLogged(prospect.name) : w.logged(prospect.name), stage);
    } catch (error) {
      failure.report(error);
    } finally {
      setBusy(false);
    }
  };

  const people = [...contacts.map((contact) => ({ value: contact.name, label: contact.name })), { value: OTHER, label: w.someoneElse }];
  return (
    <Overlay open={open} onClose={onClose} title={isVisit ? w.visitLogTitle(prospect.name) : w.logTitle(prospect.name)} closeBlocked={busy}
      primary={{ label: isVisit ? w.saveVisit : w.saveLog, onClick: save, busy }} secondary={{ label: w.cancel, onClick: onClose }}>
      {failure.banner}
      <div className="flex flex-col gap-4">
        {!visitId && (
          <Choices label={w.how} value={kind} onChange={(value) => setKind(value as ActivityKind)}
            options={ACTIVITY_KINDS.map((value) => ({ value, label: w.kind[value] }))} />
        )}
        {isVisit && (
          <div className="flex flex-col gap-1">
            <Choices id="log-result" label={w.visitResultLabel} value={result} onChange={pickResult} required
              options={VISIT_RESULTS.map((value) => ({ value, label: w.visitResult[value] }))}
              error={tried && resultMissing ? w.chooseResult : undefined} />
            {result && <p className="m-0 text-sm text-brand-earth">{moveTo ? w.resultMovesTo(w.stage[moveTo]) : w.resultStays(w.stage[prospect.stage])}</p>}
          </div>
        )}
        {ends && (
          <Choices id="log-reason" label={w.lostWhy} value={reason} onChange={(value) => setReason(value as LostReason)} required
            options={LOST_REASONS.map((value) => ({ value, label: w.lostReason[value] }))}
            error={tried && reasonMissing ? w.chooseReason : undefined} />
        )}
        {/* The voice note first (simplest in the street); its text comes by itself. Words are the other way. */}
        <div className="flex flex-col gap-3" id="log-outcome">
          <div className="flex flex-col gap-1">
            <VoiceRecorder value={voice} onChange={setVoice} busy={busy} label={w.record} />
            {!voice && <p className="m-0 text-sm text-brand-earth">{w.voiceFirstHint}</p>}
          </div>
          <TextField label={voice ? w.happened : w.orWrite} value={outcome} onChange={setOutcome} textarea rows={voice ? 2 : 3} optional={Boolean(voice)}
            placeholder={w.happenedExample} error={tried ? outcomeProblem : undefined} />
        </div>
        <Choices label={w.when} value={when} onChange={(value) => setWhen(value as When)}
          options={[{ value: 'now', label: w.now }, { value: 'hour', label: w.hourAgo }, { value: 'yesterday', label: w.yesterday }, { value: 'other', label: w.otherTime }]} />
        {when === 'other' && (
          <div id="log-when">
            <DateTimePicker label={w.whenExact} dateValue={day} timeValue={time} onChange={(nextDay, nextTime) => { setDay(nextDay); setTime(nextTime); }}
              allowPast max={toDateValue(new Date())} from="07:00" to="23:30" />
            {tried && dayMissing && <p className="mt-1 text-sm font-bold text-[#8E2F22]" role="alert">{w.whenExact}</p>}
          </div>
        )}
        {people.length <= 7
          ? <Choices label={w.withWho} value={who} onChange={setWho} options={people} />
          : <SelectField label={w.withWho} value={who} onChange={setWho} options={people} />}
        {who === OTHER && <TextField label={w.otherName} value={otherName} onChange={setOtherName} optional />}
        {/* A company the visit ends has no next step: the save clears it. */}
        {!ends && hasNext && prospect.nextStep && <p className="m-0 text-base text-brand-earth"><bdi>{w.nextNow(stepWords(prospect.nextStep, w))}</bdi></p>}
        {!ends && <NextFields draft={draft} onChange={setNext} team={team} tried={tried} earliest={earliest} today={today} />}
      </div>
    </Overlay>
  );
}

/** Changes what comes next without a contact: from the company page and «المتابعات». */
export function NextStepWindow({ source, prospect, team = NOBODY, open, onClose, onSaved }: {
  source: HqSource; prospect: SalesProspect; team?: SalesTeammate[]; open: boolean; onClose: () => void; onSaved: (message: string) => void;
}) {
  const { w } = useSalesWords();
  const [draft, setDraft] = useState<NextDraft>(NO_NEXT);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const failure = useWindowFailure();
  const today = riyadhToday();
  const earliest = { visit: today, follow: today };
  useEffect(() => {
    if (open) { setDraft(currentNext(prospect)); setTried(false); failure.clear(); }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const save = async () => {
    setTried(true);
    const problem = nextProblem(draft, earliest);
    if (problem) { goToField(problem.field); return; }
    setBusy(true);
    failure.clear();
    try {
      await saveNext(source, prospect.id, nextInput(draft));
      onSaved(w.saved);
    } catch (error) {
      failure.report(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Overlay open={open} onClose={onClose} title={prospect.nextStep ? w.stepTitle : w.setNext} closeBlocked={busy}
      primary={{ label: w.saveStep, onClick: save, busy }} secondary={{ label: w.cancel, onClick: onClose }}>
      {failure.banner}
      <NextFields draft={draft} onChange={setDraft} team={team} tried={tried} earliest={earliest} today={today} />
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

export function PersonWindow({ source, prospectId, person, company, open, onClose, onSaved }: {
  source: HqSource; prospectId: string; person: SalesContact | null; open: boolean; onClose: () => void; onSaved: (message: string) => void;
  /** Named in the title where the window opens outside the company's own page. */
  company?: string;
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
    <Overlay open={open} onClose={onClose} title={person ? w.editPerson(person.name) : company ? w.addPersonTo(company) : w.addPerson} closeBlocked={busy}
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

/**
 * Every field of a referral: the database's save replaces the whole referral, so nothing is left to its defaults. The
 * status is never pending or due by hand: a cancelled one stays cancelled, any other follows the company's stage.
 */
export function referralInput(referral: Pick<SalesReferral, 'referredOn' | 'commissionKind' | 'commissionPercent' | 'commissionSar' | 'status' | 'note'>) {
  return {
    referredOn: referral.referredOn, commissionKind: referral.commissionKind,
    commissionPercent: referral.commissionKind === 'percent' ? referral.commissionPercent : null,
    commissionSar: referral.commissionKind === 'fixed' ? referral.commissionSar : null,
    status: referral.status === 'cancelled' ? 'cancelled' as const : 'active' as const, paidOn: null, paidSar: null, note: referral.note,
  };
}

/** Adds a referral or changes one that is not paid (a paid one is final and is never offered here). */
export function ReferralWindow({ source, prospectId, referral, others, taken, open, onClose, onSaved }: {
  source: HqSource; prospectId: string; referral: SalesReferral | null;
  /** Other referrals of the company that are not cancelled (F5). */
  others: number; taken: string[]; open: boolean; onClose: () => void; onSaved: (message: string) => void;
}) {
  const { w } = useSalesWords();
  const [brokers, setBrokers] = useState<SalesBroker[] | null>(null);
  const [brokerId, setBrokerId] = useState('');
  const [referredOn, setReferredOn] = useState('');
  const [kind, setKind] = useState<CommissionKind>('percent');
  const [percent, setPercent] = useState('');
  const [sar, setSar] = useState<number | null>(null);
  const [cancelled, setCancelled] = useState(false);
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
    setCancelled(referral?.status === 'cancelled');
    if (!referral) loadBrokers(source).then((data) => setBrokers(data.items.filter((broker) => broker.active && !taken.includes(broker.id))), () => setBrokers([]));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const useTerms = (broker: SalesBroker) => {
    // The broker's own terms, which can still be changed for this company.
    setKind(broker.commissionKind);
    setPercent(broker.commissionPercent === null ? '' : String(broker.commissionPercent));
    setSar(broker.commissionSar);
  };
  const chooseBroker = (id: string) => {
    setBrokerId(id);
    const broker = brokers?.find((entry) => entry.id === id);
    if (broker) useTerms(broker);
  };
  const percentValue = Number(percent);
  const problems = {
    broker: brokerId ? undefined : w.chooseBroker,
    percent: kind === 'percent' && percent.trim() && (!Number.isFinite(percentValue) || percentValue < 0 || percentValue > 100) ? w.percentRange : undefined,
  };
  const save = async () => {
    setTried(true);
    if (Object.values(problems).some(Boolean)) return;
    setBusy(true);
    failure.clear();
    try {
      await saveReferral(source, prospectId, brokerId, referralInput({
        referredOn, commissionKind: kind, commissionPercent: percent.trim() ? percentValue : null, commissionSar: sar,
        status: cancelled ? 'cancelled' : 'pending', note: referral?.note ?? null,
      }));
      onSaved(w.saved);
    } catch (error) {
      failure.report(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Overlay open={open} onClose={onClose} title={referral ? w.editReferral(referral.brokerName) : w.referralTitle} closeBlocked={busy}
      primary={{ label: w.saveReferral, onClick: save, busy }} secondary={{ label: w.cancel, onClick: onClose }}>
      {failure.banner}
      <div className="flex flex-col gap-4">
        {!referral && others > 0 && <p role="note" className="rounded-xl bg-brand-sand/50 px-3 py-2 text-base leading-7 text-brand-shade">{w.otherBroker}</p>}
        {!referral && (
          <div>
            <BrokerPicker source={source} label={w.brokerField} value={brokerId} brokers={brokers ?? []} empty={w.chooseBroker} onChange={chooseBroker}
              onBrokerAdded={(broker) => { setBrokers((current) => [...(current ?? []), broker]); setBrokerId(broker.id); useTerms(broker); }} />
            {tried && problems.broker && <p className="mt-1 text-sm font-bold text-[#8E2F22]" role="alert">{problems.broker}</p>}
          </div>
        )}
        <DatePicker label={w.referredOnField} value={referredOn} onChange={setReferredOn} allowPast past max={toDateValue(new Date())} />
        <Choices label={w.commissionKind} value={kind} onChange={(value) => setKind(value === 'fixed' ? 'fixed' : 'percent')}
          options={[{ value: 'percent', label: w.percentKind }, { value: 'fixed', label: w.fixedKind }]} />
        {kind === 'percent'
          ? <TextField label={w.percentField} value={percent} onChange={setPercent} optional dir="ltr" inputMode="decimal" error={tried ? problems.percent : undefined} />
          : <MoneyField label={w.amountField} value={sar} onChange={setSar} optional />}
        {referral && (
          <Choices label={w.statusField} value={cancelled ? 'cancelled' : 'active'} onChange={(value) => setCancelled(value === 'cancelled')}
            options={[{ value: 'active', label: w.statusActive }, { value: 'cancelled', label: w.status.cancelled }]} />
        )}
      </div>
    </Overlay>
  );
}

/** «تسجيل الدفع»: the day and the amount paid in riyals; the referral keeps everything else as it is. */
export function PaymentWindow({ referral, name, open, onClose, onPaid }: {
  referral: SalesReferral | null; name: string; open: boolean; onClose: () => void;
  onPaid: (referral: SalesReferral, paidOn: string, paidSar: number) => Promise<void>;
}) {
  const { w } = useSalesWords();
  const [paidOn, setPaidOn] = useState('');
  const [amount, setAmount] = useState<number | null>(null);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const failure = useWindowFailure();
  useEffect(() => {
    if (!open) return;
    setPaidOn(toDateValue(new Date())); setTried(false); failure.clear();
    // A fixed amount is known; a percentage's amount depends on the subscription, so it is written by hand.
    setAmount(referral?.commissionKind === 'fixed' && referral.commissionSar !== null ? Number(referral.commissionSar) : null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const save = async () => {
    setTried(true);
    if (!referral || !paidOn || amount === null) return;
    setBusy(true);
    failure.clear();
    try {
      await onPaid(referral, paidOn, amount);
    } catch (error) {
      failure.report(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Overlay open={open && referral !== null} onClose={onClose} title={w.payTitle(name)}
      closeBlocked={busy} primary={{ label: w.recordPayment, onClick: save, busy }} secondary={{ label: w.cancel, onClick: onClose }}>
      {failure.banner}
      <div className="flex flex-col gap-4">
        {referral && <p className="text-base text-brand-shade"><Terms kind={referral.commissionKind} percent={referral.commissionPercent} sar={referral.commissionSar} /></p>}
        <MoneyField label={w.paidSarField} value={amount} onChange={setAmount} required error={tried && amount === null ? w.writePaidSar : undefined} />
        <DatePicker label={w.paidOnField} value={paidOn} onChange={setPaidOn} allowPast past max={toDateValue(new Date())} />
      </div>
    </Overlay>
  );
}

/** «إلغاء الدفع»: a payment recorded by mistake is taken back after a plain confirmation; the database records why. */
export function UnpayConfirm({ referral, name, onClose, onConfirm }: {
  referral: SalesReferral | null; name: string; onClose: () => void; onConfirm: (referral: SalesReferral) => Promise<void>;
}) {
  const { language, w } = useSalesWords();
  return (
    <ConfirmAction open={referral !== null} onClose={onClose} title={w.unpayTitle(name)} consequence={w.unpayConsequence} actionLabel={w.unpayAction}
      onConfirm={async () => {
        if (!referral) return;
        try {
          await onConfirm(referral);
        } catch (error) {
          throw new UserFacingError(refusalMessage(error, language));
        }
      }} />
  );
}
