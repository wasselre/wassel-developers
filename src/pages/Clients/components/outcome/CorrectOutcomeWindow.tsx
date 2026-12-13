/**
 * «تصحيح النتيجة» Correct outcome (docs/correct-outcome.md): choose the right outcome, see what will change, confirm.
 * What will change is the database's own answer: it makes the correction and takes it back. On another day, or after a
 * deal, the same window sends a request to the manager; the manager opens the same window to approve or reject it.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { StatusChip, type StatusTone } from '@/components/ui/standard/Chips';
import { DateTimePicker } from '@/components/ui/standard/DateTimePicker';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { TextField } from '@/components/ui/standard/Field';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { Num } from '@/components/ui/standard/Num';
import { Overlay, type OverlayAction } from '@/components/ui/standard/Overlay';
import { SelectField } from '@/components/ui/standard/SelectField';
import { LoadingShapes } from '@/components/ui/standard/States';
import { canFill, correctionApi, correctionErrorText, isDealOutcome, isKnownRefusal, newOutcomeReference, type CorrectionApi, type CorrectionChoices, type CorrectionReport, type CorrectionSaved, type CorrectionStart, type CorrectionValues } from '@/lib/appSales/outcomeCorrection';
import { useLiveSalesProcess } from '@/lib/levelZero/liveCatalog';
import { getFollowUpTypeConfig, getOutcome } from '@/lib/salesProcess';
import { lostReasonWords } from '@/lib/salesProcess/lostReasons';
import { choiceLabel } from '@/lib/salesProcess/outcomes';
import { statusLabel } from '@/lib/salesProcess/statusLabel';
import { fromRiyadhInput, riyadhInputValue } from '@/lib/time/riyadhInput';
import { fuWhen } from '@/pages/Followups/standard';
import { useAppStore } from '@/stores/appStore';
import './correctOutcome.css';

const TEXT = {
  ar: {
    arrow: '←', useTime: 'اختيار هذا الوقت', title: 'تصحيح النتيجة', loading: 'جارٍ فتح المتابعة…', recorded: 'النتيجة المسجّلة', right: 'النتيجة الصحيحة', chooseRight: 'اختر النتيجة الصحيحة', changes: 'ما الذي سيتغير', reason: 'سبب الخسارة', notes: 'ملاحظات',
    recontact: 'موعد التواصل', newAppointment: 'الموعد الجديد', whichAppointment: 'الموعد', bookFirst: 'لتصحيحها إلى «تم حجز موعد»، احجز الموعد أولاً ثم اختره هنا.', stage: 'يعود العميل إلى مرحلة',
    counting: 'التقرير يبقى يحسب النتيجة الأولى.', kept: 'تبقى النتيجة الأولى في السجل.', first: 'اختر النتيجة الصحيحة لترى ما سيتغير.', fill: 'أكمل الحقول المطلوبة لترى ما سيتغير.', calculating: 'نجهّز ما سيتغير…',
    stageRow: 'المرحلة', statusRow: 'الحالة', reasonRow: 'سبب الخسارة', same: 'لا تتغير المرحلة ولا الحالة.', followups: 'المتابعات بعد التصحيح', noFollowups: 'لا توجد متابعة مفتوحة بعد التصحيح.', stopped: 'تُلغى', how: { back: 'تعود', new: 'جديدة', kept: 'كما هي' },
    passed: 'مضى وقتها، اختر وقتاً جديداً', newTime: 'الوقت الجديد', notBack: 'لا تعود', why: { series: 'توقفت سلسلة رسائلها', newer_task: 'توجد متابعة أحدث من نوعها', appointment: 'موعدها لم يعد قائماً' },
    appointment: 'الموعد', appointmentBack: 'يعود إلى', appointmentWhy: { booked: 'يبقى الموعد. إذا لم يعد مطلوباً فألغِه من الموعد نفسه.', changed_since: 'يبقى كما هو: تغيّر بعد هذه النتيجة.', time_passed: 'يبقى كما هو: مضى وقته.', choose: '', left: 'يبقى كما هو، حسب اختيارك.', not_now: 'يبقى كما هو.' },
    issue: { unit_sold: 'بيعت وحدة هذا الموعد.', employee_busy: 'لدى الموظف موعد آخر في هذا الوقت.' }, bringBack: 'هل يعود الموعد؟', yesBack: 'يعود الموعد', noBack: 'يبقى كما هو',
    messagesBack: (n: number) => `رسائل منتظرة تعود: ${n}`, messagesStopped: (n: number) => `رسائل منتظرة تتوقف: ${n}`, messagesLeft: (n: number) => `رسائل مضى وقتها ولن تُرسل: ${n}`, series: { started: 'تبدأ سلسلة رسائل', back: 'تعود سلسلة رسائل', stopped: 'تتوقف سلسلة رسائل' },
    later: 'سُجّلت نتيجة أحدث لهذا العميل، فتبقى حالته ومتابعته التالية منها.',
    request: { day: 'سُجّلت هذه النتيجة في يوم سابق.', deal_since: 'تبع هذه النتيجة حجز أو دفعة أو خطوة بيع.' }, needsManager: 'يعتمدها المدير، ولا يتغير شيء قبل ذلك.', note: 'رسالة إلى المدير (اختياري)',
    save: 'تصحيح النتيجة', send: 'إرسال إلى المدير', approve: 'اعتماد التصحيح', reject: 'رفض الطلب', withdraw: 'سحب الطلب', rejectWhy: 'سبب الرفض', rejectFirst: 'اكتب سبب الرفض', close: 'إغلاق',
    asked: (name: string) => `طلب التصحيح: ${name}`, mine: 'طلبك بانتظار المدير. لم يتغير شيء بعد.', theirs: 'يوجد طلب تصحيح بانتظار المدير. لم يتغير شيء بعد.',
    blocked: { deal: 'تُصحَّح هذه النتيجة من صفحة الصفقة.', corrected: 'صُحّحت هذه النتيجة من قبل. افتح المتابعة الأحدث إذا احتاجت تصحيحاً.', retired: 'أُوقف التعامل مع هذا العميل. أعِده أولاً ثم صحّح النتيجة.' },
    complete: 'أكمل الحقول المطلوبة', needTime: 'اختر وقتاً جديداً للمتابعة التي ستعود', needAppointment: 'اختر هل يعود الموعد', unknown: 'غير معروف', none: 'بلا', nobody: 'بانتظار من يستلمها', anyone: 'موظف',
  },
  en: {
    arrow: '→', useTime: 'Use this time', title: 'Correct outcome', loading: 'Opening the follow-up…', recorded: 'Recorded outcome', right: 'Right outcome', chooseRight: 'Choose the right outcome', changes: 'What will change', reason: 'Loss reason', notes: 'Notes',
    recontact: 'Contact them on', newAppointment: 'New appointment', whichAppointment: 'Appointment', bookFirst: 'To correct it to “Appointment booked”, book the appointment first, then choose it here.', stage: 'The client goes back to',
    counting: 'The report still counts the first outcome.', kept: 'The first outcome stays in the log.', first: 'Choose the right outcome to see what will change.', fill: 'Fill in the required boxes to see what will change.', calculating: 'Working out what will change…',
    stageRow: 'Stage', statusRow: 'Status', reasonRow: 'Loss reason', same: 'The stage and status don’t change.', followups: 'Follow-ups after the correction', noFollowups: 'No follow-up is open after the correction.', stopped: 'Cancelled', how: { back: 'Comes back', new: 'New', kept: 'Stays' },
    passed: 'Its time has passed, choose a new one', newTime: 'New time', notBack: 'Stays cancelled', why: { series: 'Its message series has ended', newer_task: 'There is a newer one of its kind', appointment: 'Its appointment no longer stands' },
    appointment: 'Appointment', appointmentBack: 'Goes back to', appointmentWhy: { booked: 'The appointment stays. If it isn’t wanted, cancel it on the appointment itself.', changed_since: 'Stays as it is: it changed after this outcome.', time_passed: 'Stays as it is: its time has passed.', choose: '', left: 'Stays as it is, as you chose.', not_now: 'Stays as it is.' },
    issue: { unit_sold: 'This appointment’s unit has been sold.', employee_busy: 'The employee has another appointment at that time.' }, bringBack: 'Bring the appointment back?', yesBack: 'Bring it back', noBack: 'Leave it as it is',
    messagesBack: (n: number) => `Waiting messages that come back: ${n}`, messagesStopped: (n: number) => `Waiting messages that stop: ${n}`, messagesLeft: (n: number) => `Messages whose time has passed, not sent: ${n}`, series: { started: 'A message series starts', back: 'A message series comes back', stopped: 'A message series stops' },
    later: 'This client has a newer outcome, so their status and next follow-up stay as that one left them.',
    request: { day: 'This outcome was recorded on an earlier day.', deal_since: 'A reservation, payment or sale step followed this outcome.' }, needsManager: 'A manager approves it, and nothing changes before that.', note: 'Message to the manager (optional)',
    save: 'Correct the outcome', send: 'Send to the manager', approve: 'Approve the correction', reject: 'Reject the request', withdraw: 'Withdraw the request', rejectWhy: 'Why it is rejected', rejectFirst: 'Write why it is rejected', close: 'Close',
    asked: (name: string) => `Correction asked by: ${name}`, mine: 'Your request is waiting for the manager. Nothing has changed yet.', theirs: 'A correction is waiting for the manager. Nothing has changed yet.',
    blocked: { deal: 'This outcome is corrected on the deal.', corrected: 'This outcome was already corrected. Open the newer follow-up if it needs correcting.', retired: 'This client is retired. Bring them back first, then correct the outcome.' },
    complete: 'Fill in the required boxes', needTime: 'Choose a new time for the follow-up that comes back', needAppointment: 'Choose whether the appointment goes back', unknown: 'Unknown', none: 'None', nobody: 'Waiting for somebody to take it', anyone: 'An employee',
  },
} as const;

const HOW_TONE: Record<'back' | 'new' | 'kept', StatusTone> = { back: 'success', new: 'sand', kept: 'quiet' };

export interface CorrectOutcomeWindowProps {
  followupId: string;
  onClose: () => void;
  /** After a correction, a request or a decision. The client's records are already fresh in the store. */
  onDone?: (saved: CorrectionSaved) => void;
  api?: CorrectionApi;
}

export default function CorrectOutcomeWindow({ followupId, onClose, onDone, api = correctionApi }: CorrectOutcomeWindowProps) {
  const language = useStandardLanguage();
  const isAr = language === 'ar';
  const t = TEXT[language];
  const models = useAppStore((s) => s.models);
  const users = useAppStore((s) => s.users);
  const refreshRecordById = useAppStore((s) => s.refreshRecordById);
  const config = useLiveSalesProcess();

  const [start, setStart] = useState<CorrectionStart | null>(null);
  const [result, setResult] = useState('');
  const [fields, setFields] = useState<CorrectionValues>({});
  const [choices, setChoices] = useState<CorrectionChoices>({});
  const [note, setNote] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const [report, setReport] = useState<CorrectionReport | null>(null);
  const [calculating, setCalculating] = useState(false);
  const [busy, setBusy] = useState<'' | 'main' | 'other'>('');
  const [saved, setSaved] = useState(false);
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  const [reference] = useState(newOutcomeReference);
  const asked = useRef(0);

  const fail = useCallback((reason: unknown) => setFailure((old) => ({ message: correctionErrorText(reason instanceof Error ? reason.message : String(reason), isAr), attempt: (old?.attempt ?? 0) + 1 })), [isAr]);
  const load = useCallback(async () => {
    setFailure(null);
    try {
      const value = await api.open(followupId);
      setStart(value);
      if (value.request) { setResult(value.request.result); setFields(value.request.fields); setChoices(value.request.choices); }
    } catch (reason) {
      const known = reason instanceof Error && isKnownRefusal(reason.message);
      setFailure((old) => ({ message: known ? correctionErrorText((reason as Error).message, isAr) : isAr ? 'تعذّر فتح المتابعة. لم يتغير شيء.' : 'The follow-up couldn’t be opened. Nothing has changed.', attempt: (old?.attempt ?? 0) + 1 }));
    }
  }, [api, followupId, isAr]);
  useEffect(() => { void load(); }, [load]);

  const typeConfig = start ? getFollowUpTypeConfig(start.followup.type, config) : undefined;
  const typeName = (key: string | null) => { const c = getFollowUpTypeConfig(key, config); return c ? (isAr ? c.label_ar : c.label_en) : key ?? ''; };
  const outcomeName = (value: string | null) => { const o = getOutcome(value); return o ? (isAr ? o.label_ar : o.label_en) : value ?? t.unknown; };
  const stageName = (value: string | null) => { const s = config.stages.find((x) => x.value === value); return s ? (isAr ? s.label_ar : s.label_en) : value ?? t.unknown; };
  const person = (id: string | null) => { const u = id ? users.find((x) => x.id === id) : undefined; return u ? ((isAr ? u.name_ar : u.name_en) || u.name_en || u.name_ar || t.anyone) : id ? t.anyone : t.nobody; };
  const lostReasons = useMemo(() => models.find((m) => m.name === 'followups')?.schema.sections.flatMap((s) => s.fields).find((f) => f.name === 'lost_reason')?.options ?? [], [models]);
  const reasonName = (value: string | null) => {
    const o = lostReasons.find((x) => x.value === value);
    // A reason the company's list no longer has still reads as words (W5).
    return o ? (isAr ? o.label_ar : o.label_en) : value ? lostReasonWords(value, isAr ? 'ar' : 'en') : t.none;
  };
  const projects = useAppStore((s) => s.records);
  const projectName = (id: string | null) => {
    if (!id) return '';
    for (const name of ['our_projects', 'all_projects']) {
      const model = models.find((m) => m.name === name);
      const found = model && (projects[model.id] ?? []).find((r) => r.id === id);
      if (found) return String((isAr ? found.data.project_name : found.data.project_name_en || found.data.project_name) ?? '');
    }
    return '';
  };

  // The same outcome is offered only where its loss reason can be the mistake.
  const outcomes = (typeConfig?.allowed_outcomes ?? []).filter((o) => canFill(o.requires) && !isDealOutcome(o.value) && (o.value !== start?.followup.result || o.requires?.lost_reason));
  const bookable = Boolean(start?.appointments.length);
  const offered = outcomes.filter((o) => o.value !== 'appointment_booked' || bookable);
  const outcome = outcomes.find((o) => o.value === result);
  const needs = outcome?.requires ?? {};
  const choice = outcome?.choice;
  const needsAppointment = Boolean(needs.appointment_created || needs.appointment_id);
  const appointmentOptions = (start?.appointments ?? []).map((a) => ({ value: a.id, label: [fuWhen(a.at, language), projectName(a.project_id)].filter(Boolean).join(' · ') }));
  const set = (key: string, value: string) => setFields((old) => { const next = { ...old }; if (value) next[key] = value; else delete next[key]; return next; });
  const pick = (value: string) => {
    setResult(value); setReport(null); setFailure(null); setChoices({});
    setFields((old) => ({ ...(old.outcome_notes ? { outcome_notes: old.outcome_notes } : {}), ...(start?.appointments.length === 1 ? { appointment_id: start.appointments[0]!.id } : {}) }));
  };

  // What is sent: only what this outcome asks for.
  const values = useMemo<CorrectionValues>(() => {
    const keys = ['outcome_notes', ...(needs.lost_reason ? ['lost_reason'] : []), ...(needs.reschedule_contact_date ? ['reschedule_contact_date'] : []), ...(needs.new_appointment_datetime ? ['new_appointment_datetime'] : []), ...(needsAppointment ? ['appointment_id'] : []), ...(choice ? [choice.field] : [])];
    return Object.fromEntries(keys.flatMap((key) => (fields[key]?.trim() ? [[key, fields[key]!.trim()]] : [])));
  }, [choice, fields, needs.lost_reason, needs.new_appointment_datetime, needs.reschedule_contact_date, needsAppointment]);
  const sameReason = result === start?.followup.result && values.lost_reason === start?.followup.lost_reason;
  const filled = Boolean(outcome) && !sameReason && !(needs.lost_reason && !values.lost_reason) && !(needs.outcome_notes && !values.outcome_notes) && !(needs.reschedule_contact_date && !values.reschedule_contact_date)
    && !(needs.new_appointment_datetime && !values.new_appointment_datetime) && !(needsAppointment && !values.appointment_id) && !(choice?.required && !values[choice.field]);

  // The stage is proposed and shown; pressing the main button confirms it.
  const stage = start?.stage;
  const sent = useMemo<CorrectionChoices>(() => ({ ...choices, ...(stage?.confirm ? { stage: choices.stage ?? stage.stage ?? undefined } : {}) }), [choices, stage]);
  const pending = start?.request ?? null;
  const deciding = Boolean(pending && start?.gate.approver);
  const readOnly = Boolean(pending);
  const ready = filled && start?.gate.mode !== 'blocked' && (!pending || deciding);
  const question = ready ? JSON.stringify([result, values, sent]) : '';
  useEffect(() => {
    if (!question) { setReport(null); setCalculating(false); return; }
    const turn = (asked.current += 1);
    setCalculating(true);
    const timer = window.setTimeout(async () => {
      const [r, v, c] = JSON.parse(question) as [string, CorrectionValues, CorrectionChoices];
      try { const answer = await api.preview(followupId, r, v, c); if (asked.current === turn) { setReport(answer); setFailure(null); } }
      catch (reason) { if (asked.current === turn) { setReport(null); fail(reason); } }
      finally { if (asked.current === turn) setCalculating(false); }
    }, 350); // typing a note does not ask at every letter
    return () => window.clearTimeout(timer);
  }, [api, fail, followupId, question]);

  const finish = async (done: CorrectionSaved) => {
    const ids = new Set([start?.client.id, followupId, done.correction_id, ...(report?.open ?? []).map((x) => x.id), ...(done.open ?? []).map((x) => x.id), ...(done.stopped ?? []).map((x) => x.id), ...(done.appointments ?? []).map((x) => x.id)]);
    await Promise.all([...ids].filter((id): id is string => Boolean(id)).map((id) => Promise.resolve(refreshRecordById(id)).catch(() => undefined)));
    onDone?.(done);
    setSaved(true);
  };
  const run = async (which: 'main' | 'other', job: () => Promise<CorrectionSaved>) => {
    if (busy) return;
    setBusy(which); setFailure(null);
    try { await finish(await job()); } catch (reason) { fail(reason); } finally { setBusy(''); }
  };

  const blocked = start?.gate.mode === 'blocked' ? start.gate.blocked : null;
  const asksManager = start?.gate.mode === 'request';
  const reasonNotReady = calculating ? t.calculating : !outcome ? t.chooseRight : !filled ? t.complete : report?.needs.includes('appointment') ? t.needAppointment : report?.needs.includes('time') ? t.needTime : !report ? t.calculating : undefined;
  let primary: OverlayAction | undefined;
  let secondary: OverlayAction | undefined;
  if (start && !blocked) {
    if (pending && !deciding) {
      if (pending.mine) secondary = { label: t.withdraw, busy: busy === 'other', onClick: () => run('other', () => api.decide(pending.id, 'withdraw', null, null)) };
    } else if (deciding && rejecting) {
      primary = { label: t.reject, tone: 'danger', busy: busy === 'main', disabledReason: note.trim() ? undefined : t.rejectFirst, onClick: () => run('main', () => api.decide(pending!.id, 'reject', note.trim(), null)) };
    } else if (deciding) {
      primary = { label: t.approve, busy: busy === 'main', disabledReason: reasonNotReady, onClick: () => run('main', () => api.decide(pending!.id, 'approve', null, sent)) };
      secondary = { label: t.reject, onClick: () => setRejecting(true) };
    } else {
      primary = { label: asksManager ? t.send : t.save, busy: busy === 'main', disabledReason: reasonNotReady, onClick: () => run('main', () => api.correct(followupId, result, values, sent, reference, asksManager ? note.trim() || null : null)) };
    }
    if (primary && saved) primary = { ...primary, result: 'saved', onResultEnd: onClose, disabledReason: undefined };
  }
  // Withdrawn: there is no main button to show «تم الحفظ» on, so the window closes, once.
  const closed = useRef(false);
  useEffect(() => { if (saved && !primary && !closed.current) { closed.current = true; onClose(); } }, [onClose, primary, saved]);

  const picker = (label: string, value: string | undefined, onChange: (iso: string) => void, max?: string) => (
    <DateTimePicker label={label} value={riyadhInputValue(value)} onChange={(local) => onChange(fromRiyadhInput(local))} from="06:00" to="23:45" step={15} max={max} confirmLabel={t.useTime} disabled={readOnly && !deciding} />
  );

  return (
    <Overlay open onClose={onClose} title={t.title} size="wide" primary={primary} secondary={secondary} closeBlocked={Boolean(busy)}>
      <div className="correct-outcome__page">
      {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onClose={() => setFailure(null)} onRetry={start ? undefined : load} />}
      {!start ? (!failure && <LoadingShapes variant="form" label={t.loading} />) : (
        <div className="correct-outcome" data-correct-outcome={start.gate.mode}>
          <div className="correct-outcome__side">
            <p className="correct-outcome__old">
              <span className="correct-outcome__label">{t.recorded}</span>
              <span className="correct-outcome__old-line"><strong>{outcomeName(start.followup.result)}</strong>{start.followup.lost_reason && <span>{reasonName(start.followup.lost_reason)}</span>}</span>
              <span className="correct-outcome__meta">{typeName(start.followup.type)} · <Num>{fuWhen(start.followup.at, language)}</Num> · {person(start.followup.by)}</span>
            </p>
            {blocked ? <p className="correct-outcome__line" role="status">{t.blocked[blocked]}</p> : pending && !deciding ? <p className="correct-outcome__line" role="status">{pending.mine ? t.mine : t.theirs}</p> : null}
            {deciding && <p className="correct-outcome__line" role="status">{t.asked(person(pending!.requested_by))}{pending!.note && <><br /><bdi>{pending!.note}</bdi></>}</p>}
            {asksManager && !pending && <p className="correct-outcome__line" role="status">{start.gate.why.map((w) => t.request[w]).join(' ')} {t.needsManager}</p>}

            {!blocked && (pending ? (
              <p className="correct-outcome__old"><span className="correct-outcome__label">{t.right}</span><span className="correct-outcome__old-line"><strong>{outcomeName(pending.result)}</strong>{pending.fields.lost_reason && <span>{reasonName(pending.fields.lost_reason)}</span>}</span>
                {pending.fields.outcome_notes && <bdi className="correct-outcome__meta">{pending.fields.outcome_notes}</bdi>}</p>
            ) : <>
              {offered.length > 7
                ? <SelectField label={t.right} value={result} options={offered.map((o) => ({ value: o.value, label: outcomeName(o.value) }))} onChange={pick} />
                : <div className="correct-outcome__group"><span className="correct-outcome__label" aria-hidden="true">{t.right}</span><ChoiceButtons label={t.right} value={result} options={offered.map((o) => ({ value: o.value, label: outcomeName(o.value) }))} onChange={pick} /></div>}
              {!bookable && outcomes.some((o) => o.value === 'appointment_booked') && <p className="correct-outcome__meta">{t.bookFirst}</p>}
              {outcome && <div className="correct-outcome__fields">
                {needs.lost_reason && <SelectField label={`${t.reason} *`} value={fields.lost_reason ?? ''} options={lostReasons.map((o) => ({ value: o.value, label: isAr ? o.label_ar : o.label_en }))} onChange={(v) => set('lost_reason', v)} />}
                {needsAppointment && <SelectField label={`${t.whichAppointment} *`} value={fields.appointment_id ?? ''} options={appointmentOptions} onChange={(v) => set('appointment_id', v)} />}
                {needs.reschedule_contact_date && picker(`${t.recontact} *`, fields.reschedule_contact_date, (v) => set('reschedule_contact_date', v))}
                {needs.new_appointment_datetime && picker(`${t.newAppointment} *`, fields.new_appointment_datetime, (v) => set('new_appointment_datetime', v))}
                {choice && <div className="correct-outcome__wide"><ChoiceButtons label={outcomeName(result)} value={fields[choice.field] ?? ''} options={choice.options.filter((o) => o !== 'switch_to_cash').map((o) => ({ value: o, label: choiceLabel(o, isAr) }))} onChange={(v) => set(choice.field, v)} /></div>}
                <div className="correct-outcome__wide"><TextField label={needs.outcome_notes ? `${t.notes} *` : t.notes} textarea rows={2} value={fields.outcome_notes ?? ''} onChange={(v) => set('outcome_notes', v)} /></div>
              </div>}
            </>)}
            {stage?.confirm && stage.allowed && !blocked && (!pending || deciding) && <div className="correct-outcome__group"><span className="correct-outcome__label" aria-hidden="true">{t.stage}</span>
              <ChoiceButtons label={t.stage} value={choices.stage ?? stage.stage ?? ''} options={stage.allowed.map((s) => ({ value: s, label: stageName(s) }))} onChange={(v) => setChoices((old) => ({ ...old, stage: v }))} /></div>}
            {asksManager && !pending && outcome && <TextField label={t.note} value={note} onChange={setNote} />}
            {deciding && rejecting && <TextField label={`${t.rejectWhy} *`} textarea rows={2} value={note} onChange={setNote} />}
          </div>

          {!blocked && (!pending || deciding) && <section className="correct-outcome__changes" aria-labelledby="correct-outcome-changes" aria-busy={calculating}>
            <h3 id="correct-outcome-changes">{t.changes}</h3>
            {report ? <Changes report={report} choices={choices} onChoices={setChoices} text={t} names={{ typeName, stageName, reasonName, person, projectName, status: (v) => (v ? statusLabel(v, language) : t.none) }} when={(iso) => fuWhen(iso, language)}
              picker={picker} /> : <p className="correct-outcome__meta" role="status">{calculating ? t.calculating : outcome ? t.fill : t.first}</p>}
            <p className="correct-outcome__foot">{t.kept} {t.counting}</p>
          </section>}
        </div>
      )}
      </div>
    </Overlay>
  );
}

type Words = (typeof TEXT)['ar' | 'en'];

/** The database's answer, in the order a person asks: the client, the follow-ups, the appointment, the messages. */
function Changes({ report, choices, onChoices, text: t, names, when, picker }: {
  report: CorrectionReport;
  choices: CorrectionChoices;
  onChoices: (update: (old: CorrectionChoices) => CorrectionChoices) => void;
  text: Words;
  names: { typeName: (v: string | null) => string; stageName: (v: string | null) => string; reasonName: (v: string | null) => string; person: (v: string | null) => string; projectName: (v: string | null) => string; status: (v: string | null) => string };
  when: (iso: string | null) => string;
  picker: (label: string, value: string | undefined, onChange: (iso: string) => void, max?: string) => ReactNode;
}) {
  const rows: Array<[string, [string | null, string | null], (v: string | null) => string]> = [
    [t.stageRow, report.client.stage, names.stageName], [t.statusRow, report.client.status, names.status], [t.reasonRow, report.client.lost_reason, names.reasonName],
  ];
  const changed = rows.filter(([, [from, to]]) => (from ?? null) !== (to ?? null));
  const setTime = (id: string, iso: string) => onChoices((old) => { const times = { ...old.times }; if (iso) times[id] = iso; else delete times[id]; return { ...old, times }; });
  const { back, stopped, left } = report.messages;
  return (
    <div className="correct-outcome__list" data-correct-outcome-changes>
      {report.later_outcome && <p className="correct-outcome__line">{t.later}</p>}
      {changed.length === 0 ? <p className="correct-outcome__meta">{t.same}</p> : <dl className="correct-outcome__pairs">
        {changed.map(([label, [from, to], name]) => <div key={label}><dt>{label}</dt><dd><s>{name(from)}</s><span aria-hidden="true"> {t.arrow} </span><strong>{name(to)}</strong></dd></div>)}
      </dl>}
      <h4>{t.followups}</h4>
      {report.open.length === 0 && <p className="correct-outcome__meta">{t.noFollowups}</p>}
      <ul>
        {report.open.map((x) => <li key={x.id} data-how={x.how}>
          <span className="correct-outcome__task"><strong>{names.typeName(x.type)}</strong><StatusChip tone={HOW_TONE[x.how]}>{t.how[x.how]}</StatusChip></span>
          <span className="correct-outcome__meta">{x.needs_time ? t.passed : <Num>{when(x.due_at)}</Num>} · {names.person(x.person)}</span>
          {(x.needs_time || choices.times?.[x.id]) && picker(t.newTime, choices.times?.[x.id], (iso) => setTime(x.id, iso))}
        </li>)}
        {report.stopped.map((x) => <li key={x.id}><span className="correct-outcome__task"><strong>{names.typeName(x.type)}</strong><StatusChip tone="quiet">{t.stopped}</StatusChip></span><span className="correct-outcome__meta"><Num>{when(x.due_at)}</Num></span></li>)}
        {report.stays_cancelled.map((x) => <li key={x.id}><span className="correct-outcome__task"><strong>{names.typeName(x.type)}</strong><StatusChip tone="quiet">{t.notBack}</StatusChip></span><span className="correct-outcome__meta">{t.why[x.why]}</span></li>)}
      </ul>
      {report.appointments.map((a) => <div key={a.id} className="correct-outcome__appointment">
        <h4>{t.appointment}</h4>
        <p className="correct-outcome__meta">{a.back ? <>{t.appointmentBack} <Num>{when(a.at)}</Num></> : <><Num>{when(a.why === 'choose' ? a.at : a.now_at ?? a.at)}</Num>{names.projectName(a.project_id) && <> · <bdi>{names.projectName(a.project_id)}</bdi></>}</>}</p>
        {!a.back && a.why && a.why !== 'choose' && <p className="correct-outcome__meta">{t.appointmentWhy[a.why]}</p>}
        {a.issues.length > 0 && <>
          <p className="correct-outcome__line">{a.issues.map((i) => t.issue[i]).join(' ')}</p>
          <ChoiceButtons label={t.bringBack} value={choices.appointments?.[a.id] ?? ''} options={[{ value: 'back', label: t.yesBack }, { value: 'leave', label: t.noBack }]}
            onChange={(v) => onChoices((old) => ({ ...old, appointments: { ...old.appointments, [a.id]: v as 'back' | 'leave' } }))} />
        </>}
      </div>)}
      {(back + stopped + left > 0 || report.series.length > 0) && <p className="correct-outcome__meta">
        {[...report.series.map((s) => t.series[s.change]), ...(back ? [t.messagesBack(back)] : []), ...(stopped ? [t.messagesStopped(stopped)] : []), ...(left ? [t.messagesLeft(left)] : [])].join(' · ')}
      </p>}
    </div>
  );
}
