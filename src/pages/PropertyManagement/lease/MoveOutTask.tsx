/**
 * «تسليم الوحدة» / "Hand back the unit": the tenant's whole move-out as one task (owner standard, 6 Dec 2026: "in one
 * pop-up, you go through the full operation"; coordinator, 8 Dec 2026), opened from the lease page. Its steps are only
 * those still to do: end the lease, the keys back, the move-out inspection with an item sent to maintenance and a
 * deduction, the deposit proposal, then a review and one save (app_pm_move_out, migration 20261208660000). Steps already
 * done are named once as done and skipped. Each step keeps its own permission; a step this person may not do says who
 * must, and the task waits. Photos upload before the save. One request key per task opening, kept across retries, so a
 * retried save repeats nothing. Approval and payment of the deposit stay with a second person on Collections.
 *
 * P13.K4: the steps are TaskPage's compact step row, the main button in the save bar with «رجوع إلى: …» beside it,
 * fields side by side, and a compact review with one «تغيير» per section (as CreateLeaseTask).
 */
import { useContext, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { requestKey, type Row } from '@/lib/propertyManagement/api';
import { CATEGORY, CONDITIONS, LEASE_STATUS, word } from '@/lib/propertyManagement/labels';
import { money } from '@/components/ui/standard/format';
import { TaskPage } from '@/components/ui/standard/TaskPage';
import { Button } from '@/components/ui/standard/Button';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { StandardForm, TextField, Tick, useStandardForm } from '@/components/ui/standard/Field';
import { ScreenState } from '@/components/ui/standard/States';
import { RevealedFailureBanner } from '@/components/ui/standard/FailureBanner';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { usePmMemoryDraft } from '../designScope';
import { riyadhToday, useAct, usePmLoad } from '../parts';
import { PmCard, pmDay, usePmText } from '../standardPm';
import { PmMoneyField } from '../PmMoneyField';
import { PmFileBox } from '../PmFileBox';
import { pmLinks } from '../repairs/links';
import { LeasePagesApiContext } from './leasePagesApi';
import { pmNoAccess } from './TenantPage';
import { useFromState } from './returnTo';
import {
  CONDITION_KEYS, EARLY_END_DUES, END_REASON, OUTCOMES, OUTCOME_WORDS, blankEntry, canRepair, chosenOutcome, damagedItems, depositOffered, depositSums, endKind,
  itemLabel, itemPhotos, moveOutDeductions, moveOutDone, moveOutItems, moveOutPayload, moveOutPlan, moveOutRefusal, outcomeFixed, prefillEntries,
  remainingWords, repairTitle, riyals, stepBlocked, stepWaits, suggestedOutcome, inspectionGaps, gapText,
  type MoveOutDraft, type MoveOutEntry, type MoveOutRefusal, type MoveOutStep, type RunStep,
} from './moveOut';
import './lease.css';

const STEP_WORDS: Record<MoveOutStep, readonly [string, string]> = {
  end: ['إنهاء العقد', 'End the lease'],
  keys: ['المفاتيح', 'Keys'],
  inspection: ['الفحص', 'Inspection'],
  deposit: ['التأمين', 'Deposit'],
  review: ['المراجعة', 'Review'],
};
const SETTLEMENT_WORDS: Record<string, readonly [string, string]> = {
  proposed: ['بانتظار الاعتماد', 'waiting for approval'],
  approved: ['معتمدة', 'approved'],
  disputed: ['معترض عليها', 'disputed'],
  settled: ['مسوّاة', 'settled'],
};
const isDamaged = (condition: string) => condition === 'damaged' || condition === 'missing';

export function MoveOutTask({ leaseId, onClose, onDone }: { leaseId: string; onClose: () => void; /** Back to the lease page, which reads it again. */ onDone: () => void }) {
  const { t, isAr, language } = usePmText(),
    pages = useContext(LeasePagesApiContext),
    form = useStandardForm(),
    send = useAct(),
    once = useRef(false),
    navigate = useNavigate(),
    from = useFromState();
  const unavailable = t('تسليم الوحدة غير متاح هنا بعد.', 'Handing back the unit is not available here yet.');
  const read = usePmLoad(
    () => (pages.moveOutOptions ? pages.moveOutOptions(leaseId) : Promise.reject(new UserFacingError(unavailable))),
    [leaseId, !!pages.moveOutOptions],
  );
  const [f, set, clear] = usePmMemoryDraft<MoveOutDraft>('lease-move-out:' + leaseId, () => ({
    at: 'end', requestKey: requestKey(), endedOn: riyadhToday(), reason: '', keys: false, keysCount: '', entries: {}, notes: '',
    outcome: '', propose: true, extras: [], prefilled: false, receipt: null,
  }));
  const [uploads, setUploads] = useState<Record<string, boolean>>({}),
    [refusal, setRefusal] = useState<MoveOutRefusal | null>(null),
    [noteOpen, setNoteOpen] = useState<Set<string>>(() => new Set());
  const o = read.data;
  // An open move-out inspection's saved results, notes and key count are the starting point, once per task opening.
  useEffect(() => {
    if (!o || f.prefilled) return;
    const inspection = o.inspection as Row | null, lo = (o.lease ?? {}) as Row;
    set((old) => {
      if (old.prefilled) return old;
      // BW-MO-9: a lease ending on its last day gets the usual reason, still editable.
      const auto = !old.reason.trim() && moveOutPlan(o).steps.includes('end') && endKind(lo.status, old.endedOn, lo.ends_on) === 'end';
      return {
      ...old, prefilled: true, at: moveOutPlan(o).steps[0] ?? 'review', entries: { ...prefillEntries(o), ...old.entries },
      ...(auto ? { reason: t(...END_REASON), reasonAuto: true } : {}),
      notes: old.notes || String(inspection?.notes ?? ''),
      keysCount: old.keysCount || (inspection?.keys_count != null ? String(inspection.keys_count) : ''),
      };
    });
  }, [o, f.prefilled, set, t]);
  const change = (patch: Partial<MoveOutDraft>) => set((old) => ({ ...old, ...patch }));
  const entry = (key: string) => f.entries[key] ?? blankEntry();
  const changeEntry = (key: string, patch: Partial<MoveOutEntry>) =>
    set((old) => ({ ...old, entries: { ...old.entries, [key]: { ...(old.entries[key] ?? blankEntry()), ...patch } } }));
  const pending = (key: string) => (value: boolean) => setUploads((old) => (old[key] === value ? old : { ...old, [key]: value }));
  const uploading = Object.values(uploads).some(Boolean);
  const title = t('تسليم الوحدة', 'Hand back the unit');
  const finish = () => { clear(); onDone(); };
  // UI-MO-16: on a step change, focus moves to the new step's card title.
  const body = useRef<HTMLDivElement>(null), seenAt = useRef<string | null>(null);
  useEffect(() => {
    if (!o) return;
    if (seenAt.current === null) { seenAt.current = f.at; return; }
    if (seenAt.current === f.at) return;
    seenAt.current = f.at;
    const heading = body.current?.querySelector<HTMLElement>('.pm-standard__card h2');
    if (heading) { heading.tabIndex = -1; heading.focus(); }
  }, [f.at, o]);

  if (f.receipt) return <MoveOutOutcome receipt={f.receipt} options={o} title={title} onDone={finish} openRepair={(id) => navigate(pmLinks.repair(id), { state: from })} />;

  const plan = o ? moveOutPlan(o) : { steps: ['review'] as MoveOutStep[], blocked: null as RunStep | null },
    steps = plan.steps,
    at: MoveOutStep = steps.includes(f.at) ? f.at : steps[0] ?? 'review',
    index = steps.indexOf(at),
    // Partial (round 1, fix 3): the last step this person may do saves what is theirs; the rest waits for someone else.
    partial = !!plan.blocked,
    last = partial ? index === steps.length - 1 : at === 'review',
    l = (o?.lease ?? {}) as Row,
    items = o ? moveOutItems(o) : [],
    depositShown = !!o && depositOffered(o),
    deposit = (o?.deposit ?? {}) as Row,
    deductions = o ? moveOutDeductions(o, f, isAr) : [],
    sums = depositSums(deposit.held, deductions),
    kind = endKind(l.status, f.endedOn, l.ends_on),
    photos = o ? itemPhotos(o, f.entries) : {},
    today = riyadhToday(),
    inspectionDone = (o?.inspection as Row | null)?.status === 'completed',
    nothingLeft = !partial && steps.length === 1,
    nothingMine = partial && steps.length === 0,
    repairOk = !!o && canRepair(o),
    fixed = outcomeFixed(f) && repairOk,
    outcome = fixed ? 'repair' : repairOk ? chosenOutcome(f) : f.outcome || 'ready',
    damaged = o && inspectionDone ? damagedItems(o, f.entries) : [],
    remaining = o && plan.blocked ? remainingWords(o, plan.blocked) : undefined;
  const stepWait = !o ? undefined : nothingLeft ? t('كل خطوات التسليم تمت.', 'Every move-out step is already done.')
    : last ? stepWaits(o, f, 'review', isAr, today) : stepWaits(o, f, at, isAr, today);
  const goTo = (step: MoveOutStep) => change({ at: step });
  const stepName = (step: MoveOutStep | undefined) => (step ? t(...STEP_WORDS[step]) : '');
  const submit = async () => {
    if (once.current || f.receipt || !o || !pages.moveOut || stepWaits(o, f, 'review', isAr, riyadhToday())) return;
    once.current = true;
    setRefusal(null);
    const body = moveOutPayload(o, f, isAr);
    try {
      await send.act(
        async () => {
          try {
            return await pages.moveOut!(body);
          } catch (reason) {
            const known = moveOutRefusal(reason, o, isAr);
            if (known) { setRefusal(known); throw new UserFacingError(t(...known.message)); }
            throw reason;
          }
        },
        (value) => set((old) => ({ ...old, receipt: { ...(value as Row), sent: { end: body.end ?? null, keys: !!body.keys, inspection: !!body.inspection, deposit: !!body.deposit } } })),
      );
    } finally {
      once.current = false;
    }
  };
  const blockedLine = (step: MoveOutStep) => {
    const why = o ? stepBlocked(o, step) : undefined;
    return why ? <p className="pm-lease-create__line pm-lease-create__line--alert" role="alert">{t(...why)}</p> : null;
  };
  const doneWords = (step: 'end' | 'keys' | 'inspection' | 'deposit') => {
    if (step === 'end') return word(LEASE_STATUS, String(l.status), isAr) + (l.ended_on ? ' ' + pmDay(l.ended_on, language) : '');
    if (step === 'keys') return t('خرج المستأجر', 'Moved out') + (l.moved_out_at ? ' ' + pmDay(l.moved_out_at, language) : '');
    if (step === 'inspection') return t('فحص التسليم مكتمل', 'Move-out inspection completed');
    const s = deposit.settlement as Row | null;
    return t('تسوية التأمين', 'Deposit settlement') + ' ' + t(...(SETTLEMENT_WORDS[String(s?.status)] ?? ['قائمة', 'in progress']));
  };
  const done = o ? moveOutDone(o) : [];
  // P13.S2.1: the lease and unit named once, with what is already done, as one line at the top of each step.
  const context = (
    <p className="pm-lease-create__context">
      <bdi>{String(l.number ?? '')}</bdi> · <bdi>{String(l.unit ?? '')}</bdi>
      {done.length ? <> · {t('تم مسبقاً: ', 'Already done: ')}{done.map(doneWords).join(isAr ? '، ' : ', ')}</> : null}
    </p>
  );
  const gapsShown = new Set(refusal?.items ?? []);
  const itemGaps = (key: string) => (o && gapsShown.has(key) ? gapText(o, inspectionGaps(o, f.entries, depositShown && f.propose).filter((g) => g.item === key), isAr) : '');
  const amount = (value: bigint | null) => (value === null ? '—' : money(riyals(value), language));
  type Fact = [string, string];
  const reviewSections: { key: MoveOutStep; facts: Fact[] }[] = o
    ? steps.filter((s) => s !== 'review').map((s) => {
        if (s === 'end') return { key: s, facts: [[t('يوم الإنهاء', 'End day'), pmDay(f.endedOn, language)], [t('النوع', 'Kind'), kind === 'end' ? t('انتهاء العقد', 'Lease ends') : t('إنهاء مبكر', 'Early termination')], [t('السبب', 'Reason'), f.reason.trim() || '—']] as Fact[] };
        if (s === 'keys') return { key: s, facts: [[t('المفاتيح', 'Keys'), f.keys ? t('استُلمت', 'Back with the office') : '—'], [t('العدد', 'Count'), f.keysCount.trim() || '—']] as Fact[] };
        if (s === 'inspection') {
          const sent = items.filter((it) => repairOk && isDamaged(entry(it.key).condition) && entry(it.key).repair);
          return { key: s, facts: [
            [t('البنود', 'Items'), String(items.length)],
            [t('متضررة أو مفقودة', 'Damaged or missing'), String(items.filter((it) => isDamaged(entry(it.key).condition)).length)],
            [t('للصيانة', 'To maintenance'), sent.length ? sent.map((it) => itemLabel(it, isAr)).join(isAr ? '، ' : ', ') : '—'],
            [t('بعد الفحص', 'After the inspection'), t(...(OUTCOME_WORDS[outcome] ?? OUTCOME_WORDS.ready!))],
          ] as Fact[] };
        }
        return { key: s, facts: f.propose
          ? [[t('التأمين المحفوظ', 'Deposit held'), amount(sums.held)], [t('الخصم', 'Kept'), amount(sums.total)], [t('يُعاد للمستأجر', 'Refund'), amount(sums.refund)]] as Fact[]
          : [[t('اقتراح التسوية', 'Settlement proposal'), t('لاحقاً من التحصيل', 'Later, from Collections')]] as Fact[] };
      })
    : [];

  return (
    <TaskPage
      title={title}
      onClose={onClose}
      closeBlocked={send.busy}
      layout="form"
      steps={o && !nothingLeft && steps.length > 1 ? { label: t('خطوات التسليم', 'Move-out steps'), names: steps.map((s) => t(...STEP_WORDS[s])), current: Math.max(0, index) } : undefined}
      secondaryButton={o && index > 0 ? {
        label: t('رجوع إلى: ', 'Back to: ') + stepName(steps[index - 1]),
        disabledReason: send.busy ? t('انتظر اكتمال الحفظ.', 'Wait for saving to finish.') : undefined,
        onClick: () => goTo(steps[index - 1]!),
      } : undefined}
      primary={o && !nothingMine ? {
        label: last ? (partial ? t('حفظ ما يخصّك', 'Save your part') : title) : t('التالي', 'Next'),
        busy: send.busy,
        disabledReason: stepWait ?? (uploading ? t('انتظر رفع الصور.', 'Wait for the photos to upload.') : !pages.moveOut ? unavailable : undefined),
        onClick: async () => {
          if (!form.check()) return;
          if (last) await submit();
          else goTo(steps[index + 1] ?? 'review');
        },
      } : undefined}
    >
      <div ref={body} className="pm-standard pm-lease-create pm-move-out">
        <ScreenState
          status={o ? 'ready' : read.error ? (pmNoAccess(read.error) ? 'no-access' : 'failed') : 'loading'}
          loading={{ variant: 'record-body' }}
          noAccess={{ message: t('تحتاج صلاحية عرض التأجير لهذا العقد، ويمنحها مسؤول مساحة العمل من إعدادات الأدوار.', 'You need the leasing view permission for this lease; a workspace administrator grants it in Roles settings.') }}
          failed={{ message: read.error, onRetry: read.retry }}
        >
          {send.error && <RevealedFailureBanner message={send.error} attempt={send.attempt} onClose={send.clear} onRetry={submit} />}
          {nothingMine && plan.blocked && (
            <PmCard title={t('تسليم الوحدة', 'Hand back the unit')}>
              {context}
              {blockedLine(plan.blocked)}
            </PmCard>
          )}
          {refusal?.step && refusal.step !== at && steps.includes(refusal.step) && (
            <div className="pm-lease-create__more">
              <Button tone="secondary" onClick={() => goTo(refusal.step!)}>{t('الذهاب إلى: ', 'Go to: ') + stepName(refusal.step)}</Button>
            </div>
          )}
          <StandardForm form={form} className="pm-standard__form" onSubmit={() => undefined}>
            <fieldset className="pm-standard__form" disabled={send.busy}>
              {at === 'end' && (
                <PmCard title={t('إنهاء العقد', 'End the lease')}>
                  {context}
                  {blockedLine('end') ?? (
                    <>
                      <div className="pm-lease-create__grid">
                        <DatePicker label={t('يوم الإنهاء', 'End day')} value={f.endedOn} allowPast
                          min={String(l.starts_on ?? '').slice(0, 10) || undefined} max={today}
                          onChange={(endedOn) => set((old) => {
                            if (!old.reasonAuto && old.reason.trim()) return { ...old, endedOn };
                            const auto = endKind(l.status, endedOn, l.ends_on) === 'end';
                            return { ...old, endedOn, reason: auto ? t(...END_REASON) : old.reasonAuto ? '' : old.reason, reasonAuto: auto };
                          })} />
                        <TextField label={t('السبب', 'Reason')} value={f.reason} onChange={(reason) => change({ reason, reasonAuto: false })} required maxLength={500} />
                      </div>
                      {/* What decides the kind stays visible (P13.S7.4). */}
                      <p className="pm-lease-create__line" role="status">
                        {String(l.status) === 'approved'
                          ? t('لم يبدأ العقد بعد، فيُسجّل إنهاءً مبكراً.', 'The lease never started, so it is recorded as an early termination.')
                          : kind === 'end'
                            ? t('انتهاء العقد: يوم الإنهاء في آخر يوم من العقد أو بعده', 'Lease ends: the end day is on or after its last day') + (l.ends_on ? ` (${pmDay(l.ends_on, language)}).` : '.')
                            : t('إنهاء مبكر: يوم الإنهاء قبل آخر يوم في العقد', 'Early termination: the end day is before its last day') + (l.ends_on ? ` (${pmDay(l.ends_on, language)}).` : '.')}
                      </p>
                      {kind !== 'end' && <p className="pm-standard__note">{t(...EARLY_END_DUES)}</p>}
                    </>
                  )}
                </PmCard>
              )}
              {at === 'keys' && (
                <PmCard title={t('المفاتيح', 'Keys')}>
                  {context}
                  {blockedLine('keys') ?? (
                    <>
                      <div className="pm-lease-create__grid">
                        <Tick label={t('استلمنا المفاتيح', 'We have the keys back')} checked={f.keys} onChange={(keys) => change({ keys })} />
                        {steps.includes('inspection') && <TextField label={t('عدد المفاتيح', 'Number of keys')} optional value={f.keysCount} onChange={(keysCount) => change({ keysCount })} inputMode="numeric" maxLength={2}
                          validate={(value) => !value.trim() || /^\d{1,2}$/.test(value.trim()) ? undefined : t('اكتب رقماً صحيحاً من 0 إلى 99.', 'Write a whole number from 0 to 99.')} />}
                      </div>
                      <p className="pm-lease-create__line">{t('بعد الحفظ تصبح الوحدة شاغرة والمفاتيح لدى المكتب.', 'After saving, the unit is vacant and the keys are with the office.')}</p>
                    </>
                  )}
                </PmCard>
              )}
              {at === 'inspection' && (
                <PmCard title={t('فحص التسليم', 'Move-out inspection')}>
                  {context}
                  {blockedLine('inspection') ?? (
                    <>
                      <div className="pm-move-out__items">
                        {items.map((it) => {
                          const e = entry(it.key), label = itemLabel(it, isAr), onFile = (photos[it.key] ?? []).length - (e.photo ? 1 : 0), gaps = itemGaps(it.key);
                          const needsPhoto = !!it.photo_required && e.condition !== 'not_applicable';
                          return (
                            <section key={it.key} className={'pm-move-out__item' + (gaps ? ' pm-move-out__item--gap' : '')} aria-label={label}>
                              <h3 className="pm-move-out__item-name">
                                {label}
                                {/* UI-MO-13: a required photo is said in words, not only by the field. */}
                                {needsPhoto && <span className="pm-move-out__need">{t('صورة مطلوبة', 'Photo required')}</span>}
                              </h3>
                              <ChoiceButtons label={t('الحالة', 'Condition') + ' · ' + label} value={e.condition}
                                onChange={(condition) => changeEntry(it.key, isDamaged(condition) ? { condition } : { condition, repair: false, deduct: '' })}
                                options={CONDITION_KEYS.map((value) => ({ value, label: word(CONDITIONS, value, isAr) }))} />
                              <div className="pm-lease-create__grid pm-lease-create__grid--four">
                                {/* UI-MO-14: the note waits behind a quiet button until wanted. */}
                                {noteOpen.has(it.key) || e.note.trim()
                                  ? <TextField label={t('ملاحظة', 'Note') + ' · ' + label} optional value={e.note} maxLength={1000} onChange={(note) => changeEntry(it.key, { note })} />
                                  : <div className="pm-move-out__note"><Button tone="quiet" aria-label={t('إضافة ملاحظة: ', 'Add a note: ') + label} onClick={() => setNoteOpen((old) => new Set(old).add(it.key))}>{t('إضافة ملاحظة', 'Add a note')}</Button></div>}
                                {it.reading && <TextField label={t('القراءة', 'Reading') + ' · ' + label} required={e.condition !== 'not_applicable'} value={e.reading} maxLength={40} onChange={(reading) => changeEntry(it.key, { reading })} />}
                                {(needsPhoto || isDamaged(e.condition)) && (
                                  <div className="pm-move-out__photo">
                                    <PmFileBox draftKey={`move-out:${leaseId}:${it.key}`} accept="image/*" label={(needsPhoto ? t('صورة مطلوبة', 'Photo required') : t('صورة (اختياري)', 'Photo (optional)')) + ' · ' + label}
                                      hint={onFile > 0 ? t(`${onFile} صورة محفوظة من قبل.`, `${onFile} photo(s) already on file.`) : t('صورة واحدة لهذا البند.', 'One photo for this item.')}
                                      value={e.photo} onChange={(photo) => changeEntry(it.key, { photo })} onPending={pending('photo:' + it.key)} />
                                  </div>
                                )}
                              </div>
                              {isDamaged(e.condition) && (repairOk || (depositShown && f.propose)) && (
                                <div className="pm-lease-create__grid pm-lease-create__grid--four">
                                  {/* UI-MO-2: only someone who manages maintenance may open a repair from here. */}
                                  {repairOk && <Tick label={t('إرسال للصيانة', 'Send to maintenance')} checked={e.repair}
                                    onChange={(repair) => changeEntry(it.key, { repair, title: repair && !e.title.trim() ? repairTitle(it, e.condition, isAr) : e.title })} />}
                                  {repairOk && e.repair && <TextField label={t('عنوان طلب الصيانة', 'Repair title') + ' · ' + label} required value={e.title} maxLength={200} onChange={(value) => changeEntry(it.key, { title: value })} />}
                                  {repairOk && e.repair && <SearchPicker noRecent label={t('نوع الصيانة', 'Repair kind') + ' · ' + label} value={e.category} valueLabel={e.category ? word(CATEGORY, e.category, isAr) : ''}
                                    placeholder={t('اختياري', 'Optional')} options={Object.keys(CATEGORY).map((value) => ({ value, label: word(CATEGORY, value, isAr) }))} onChange={(category) => changeEntry(it.key, { category })} />}
                                  {depositShown && f.propose && <PmMoneyField label={t('خصم من التأمين', 'Kept from the deposit') + ' · ' + label} value={e.deduct} onChange={(deduct) => changeEntry(it.key, { deduct })} />}
                                </div>
                              )}
                              {gaps && <p className="pm-lease-create__line pm-lease-create__line--alert" role="alert">{t('ينقص: ', 'Missing: ') + gaps}</p>}
                            </section>
                          );
                        })}
                      </div>
                      <div className="pm-lease-create__grid">
                        <TextField label={t('ملاحظات الفحص', 'Inspection notes')} optional value={f.notes} onChange={(notes) => change({ notes })} textarea maxLength={4000} />
                        <div className="pm-lease-create__choice">
                          <ChoiceButtons label={t('ما تحتاجه الوحدة بعد الفحص', 'What the unit needs next')} value={outcome} onChange={(value) => change({ outcome: value })}
                            options={OUTCOMES.map((value) => ({ value, label: t(...OUTCOME_WORDS[value]!), disabled: fixed && value !== 'repair' }))} />
                          {/* BW-MO-4: the reason the other choices are shut stays visible. */}
                          <p className="pm-lease-create__line">
                            {fixed
                              ? t('تحتاج صيانة لأن بنداً يُرسل للصيانة؛ «جاهزة» و«تنظيف» تُتاح حين لا يُرسل شيء.', 'Needs repair because an item goes to maintenance; Ready and Cleaning open when nothing is sent.')
                              : t('المقترح: ', 'Suggested: ') + t(...OUTCOME_WORDS[suggestedOutcome(f.entries)]!) + '.'}
                          </p>
                        </div>
                      </div>
                    </>
                  )}
                </PmCard>
              )}
              {at === 'deposit' && (
                <PmCard title={t('التأمين', 'Deposit')}>
                  {context}
                  <Tick label={t('اقتراح التسوية الآن', 'Propose the settlement now')} checked={f.propose} onChange={(propose) => change({ propose })} />
                  {/* Four-eyes stays visible (P13.S7.4): proposing here neither approves nor pays. */}
                  <p className="pm-lease-create__line">{t('الاعتماد والدفع يبقيان لشخص آخر في التحصيل.', 'Approval and payment stay with a second person in Collections.')}</p>
                  {f.propose && (
                    <>
                      <dl className="pm-lease-create__facts pm-move-out__sums">
                        <div><dt>{t('التأمين المحفوظ', 'Deposit held')}</dt><dd><bdi>{amount(sums.held)}</bdi></dd></div>
                        <div><dt>{t('الخصم', 'Kept')}</dt><dd><bdi>{amount(sums.total)}</bdi></dd></div>
                        <div><dt>{t('يُعاد للمستأجر', 'Refund to the tenant')}</dt><dd><bdi>{amount(sums.refund)}</bdi></dd></div>
                      </dl>
                      {sums.over && <p className="pm-lease-create__line pm-lease-create__line--alert" role="alert">{t('مجموع الخصم أكبر من التأمين المحفوظ.', 'The deductions are more than the deposit held.')}</p>}
                      <ul className="pm-move-out__deductions" aria-label={t('الخصومات', 'Deductions')}>
                        {deductions.filter((x) => x.item_key).map((x) => (
                          <li key={x.item_key}>
                            <span><bdi>{x.reason}</bdi> · <bdi>{amount(depositSums(0, [x]).total)}</bdi></span>
                            <span className="pm-lease-create__line">{x.repair ? t('يستشهد بطلب الصيانة', 'Cites the repair') : t(`${x.evidence.length} صورة دليلاً`, `${x.evidence.length} photo(s) as evidence`)}</span>
                          </li>
                        ))}
                      </ul>
                      {/* BW-MO-11: with the inspection already completed, a deduction is written here against one of its damaged or missing items. */}
                      {inspectionDone && damaged.length > 0 && (
                        <div className="pm-lease-create__grid pm-lease-create__grid--four">
                          {damaged.map((it) => (
                            <PmMoneyField key={it.key} label={t('خصم من التأمين', 'Kept from the deposit') + ' · ' + itemLabel(it, isAr)} value={entry(it.key).deduct}
                              hint={t(`دليله صور الفحص (${(photos[it.key] ?? []).length}).`, `Its evidence is the inspection’s photos (${(photos[it.key] ?? []).length}).`)}
                              onChange={(deduct) => changeEntry(it.key, { deduct })} />
                          ))}
                        </div>
                      )}
                      {!deductions.some((x) => x.item_key) && (!inspectionDone || !damaged.length) && <p className="pm-lease-create__line">{inspectionDone
                        ? t('لا بند متضرراً أو مفقوداً في فحص التسليم.', 'No item is damaged or missing in the move-out inspection.')
                        : t('لا خصم من بنود الفحص. يُكتب خصم البند مع حالته في خطوة الفحص.', 'Nothing kept for inspection items. An item’s deduction is written with its condition in the inspection step.')}</p>}
                      {f.extras.map((x, n) => (
                        <div key={x.id} className="pm-lease-create__grid pm-lease-create__grid--four pm-move-out__extra">
                          <TextField label={t('سبب الخصم', 'Reason') + ` ${n + 1}`} required value={x.reason} maxLength={500} onChange={(reason) => change({ extras: f.extras.map((y) => (y.id === x.id ? { ...y, reason } : y)) })} />
                          <PmMoneyField label={t('المبلغ', 'Amount') + ` ${n + 1}`} required value={x.amount} onChange={(value) => change({ extras: f.extras.map((y) => (y.id === x.id ? { ...y, amount: value } : y)) })} />
                          {/* UI-MO-12: the file box has a visible label and says the file is required. */}
                          <div className="pm-move-out__file">
                            <span className="pm-move-out__label">{t('ملف يثبت الخصم', 'A file that proves it') + ` ${n + 1}`}</span>
                            <PmFileBox draftKey={`move-out:${leaseId}:extra:${x.id}`} label={t('ملف يثبت الخصم', 'A file that proves it') + ` ${n + 1}`} value={x.file}
                              hint={t('ملف مطلوب يثبت الخصم.', 'Required: a file that proves the deduction.')}
                              onChange={(file) => set((old) => ({ ...old, extras: old.extras.map((y) => (y.id === x.id ? { ...y, file } : y)) }))} onPending={pending('extra:' + x.id)} />
                          </div>
                          <div className="pm-move-out__remove"><Button tone="quiet" onClick={() => { pending('extra:' + x.id)(false); change({ extras: f.extras.filter((y) => y.id !== x.id) }); }}>{t('إزالة الخصم', 'Remove the deduction') + ` ${n + 1}`}</Button></div>
                        </div>
                      ))}
                      <div className="pm-lease-create__more">
                        <Button tone="secondary" onClick={() => change({ extras: [...f.extras, { id: requestKey(), reason: '', amount: '', file: null }] })}>{t('إضافة خصم', 'Add a deduction')}</Button>
                      </div>
                    </>
                  )}
                </PmCard>
              )}
              {at === 'review' && (
                <PmCard title={t('المراجعة', 'Review')}>
                  {context}
                  {stepWait && <p className="pm-lease-create__line pm-lease-create__line--alert" role="alert">{stepWait}</p>}
                  {/* What the one save does stays visible (P13.S7.4). */}
                  <p className="pm-lease-create__line">{t('حفظ واحد ينفّذ كل الخطوات أدناه معاً، أو لا ينفّذ شيئاً إن تعذّرت إحداها.', 'One save does every step below together, or nothing if one of them cannot be done.')}</p>
                  <div className="pm-lease-create__review">
                    {reviewSections.map((section) => (
                      <section key={section.key} className="pm-lease-create__section" aria-label={stepName(section.key)}>
                        <div className="pm-lease-create__section-head">
                          <h3>{stepName(section.key)}</h3>
                          <Button tone="quiet" aria-label={t('تغيير: ', 'Change: ') + stepName(section.key)} onClick={() => goTo(section.key)}>{t('تغيير', 'Change')}</Button>
                        </div>
                        <dl className="pm-lease-create__facts">
                          {section.facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd><bdi>{value}</bdi></dd></div>)}
                        </dl>
                      </section>
                    ))}
                  </div>
                </PmCard>
              )}
            </fieldset>
          </StandardForm>
          {/* Round 1, fix 3: who finishes the rest, said once beside the save. */}
          {partial && last && remaining && <p className="pm-lease-create__line pm-move-out__rest" role="status">{t(...remaining)}</p>}
        </ScreenState>
      </div>
    </TaskPage>
  );
}

/** After the save: what happened, in the past tense (W3), with the repairs opened; then back to the lease. */
function MoveOutOutcome({ receipt, options, title, onDone, openRepair }: { receipt: Row; options: Row | null; title: string; onDone: () => void; openRepair: (id: string) => void }) {
  const { t, isAr, language } = usePmText(),
    sent = (receipt.sent ?? {}) as Row,
    end = sent.end as Row | null,
    repairs = Object.entries((receipt.repairs ?? {}) as Record<string, string>),
    items = options ? moveOutItems(options) : [],
    next = (['end', 'keys', 'inspection'] as const).find((s) => s === receipt.next);
  const amount = (v: unknown) => money(Number(v ?? 0), language);
  return (
    <TaskPage title={title} onClose={onDone} primary={{ label: t('العودة إلى العقد', 'Back to the lease'), onClick: onDone }}>
      <div className="pm-standard pm-lease-create pm-move-out">
        <PmCard title={next ? t('حُفظ ما يخصّك', 'Your part is saved') : t('سُلّمت الوحدة', 'The unit is handed back')}>
          <ul className="pm-move-out__outcome" role="status">
            {!!receipt.repeated && <li>{t('كان هذا التسليم محفوظاً من قبل؛ لم يتكرر شيء.', 'This move-out was already saved; nothing was repeated.')}</li>}
            {end && <li>{end.kind === 'end' ? t('انتهى العقد في ', 'The lease ended on ') : t('أُنهي العقد مبكراً في ', 'The lease was terminated early on ')}{pmDay(end.ended_on, language)}.</li>}
            {!!sent.keys && <li>{t('استلمنا المفاتيح؛ الوحدة شاغرة والمفاتيح لدى المكتب.', 'We took the keys back; the unit is vacant and the keys are with the office.')}</li>}
            {!!sent.inspection && <li>{t('اكتمل فحص التسليم.', 'The move-out inspection is completed.')}</li>}
            {repairs.length > 0 && (
              <li>
                {t(`فُتح ${repairs.length} طلب صيانة:`, `${repairs.length} repair request(s) opened:`)}
                <span className="pm-move-out__repairs">
                  {repairs.map(([key, id]) => (
                    <Button key={key} tone="quiet" onClick={() => openRepair(id)}>{t('فتح طلب الصيانة: ', 'Open the repair: ') + itemLabel(items.find((it) => it.key === key), isAr, key)}</Button>
                  ))}
                </span>
              </li>
            )}
            {receipt.deposit_id ? (
              <li>{t('اقترحنا تسوية التأمين: يُعاد ', 'We proposed the deposit settlement: ')}<bdi>{amount(receipt.refund)}</bdi>{t(' من ', ' of ')}<bdi>{amount(receipt.held)}</bdi>{t('، وتنتظر اعتماد شخص آخر في التحصيل.', ' is refunded, waiting for a second person’s approval in Collections.')}</li>
            ) : sent.deposit === false && options && depositOffered(options) ? (
              <li>{t('لم تُقترح تسوية التأمين؛ تُقترح لاحقاً من التحصيل.', 'No deposit settlement was proposed; propose it later from Collections.')}</li>
            ) : null}
            {next && <li>{t(...remainingWords(options, next))}</li>}
          </ul>
        </PmCard>
      </div>
    </TaskPage>
  );
}
