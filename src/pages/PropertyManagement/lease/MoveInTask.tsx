/**
 * «استلام الوحدة» / "Receive the unit": the tenant's whole move-in as one task (owner standard, 6 Dec 2026: "in one pop-up,
 * you go through the full operation"; coordinator, 8 Dec 2026, after move-out), opened from the lease page. Its steps are
 * only those still to do: start the lease (while it is approved), the move-in inspection (each item's condition, required
 * photos, meter readings, notes) and the keys to the tenant, then a review and one save (app_pm_move_in, migration
 * 20261208680000). Steps already done are named once and skipped. Each step keeps its own permission: a person saves the
 * steps they hold with «حفظ ما يخصّك», and the task says who finishes the rest (as move-out, UI-MO-1 and BW-MO-3). A
 * missing Ejar number, a start more than 30 days away, another tenant still in the unit or no move-in checklist stop
 * their step in plain words. What is still unpaid is shown, read only, with a way to Collections; it never blocks the
 * move-in. One request key per task opening, kept across retries, so a retried save repeats nothing.
 *
 * P13.K4: the steps are TaskPage's compact step row, the main button in the save bar with «رجوع إلى: …» beside it,
 * fields side by side, and a compact review with one «تغيير» per section (as MoveOutTask).
 */
import { useContext, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { requestKey, type Row } from '@/lib/propertyManagement/api';
import { CONDITIONS, LEASE_STATUS, word } from '@/lib/propertyManagement/labels';
import { useHas } from '@/lib/access/useAccess';
import { useCanAccessPage } from '@/hooks/usePermission';
import { money } from '@/components/ui/standard/format';
import { TaskPage } from '@/components/ui/standard/TaskPage';
import { Button } from '@/components/ui/standard/Button';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { StandardForm, TextField, Tick, useStandardForm } from '@/components/ui/standard/Field';
import { ScreenState } from '@/components/ui/standard/States';
import { RevealedFailureBanner } from '@/components/ui/standard/FailureBanner';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { usePmMemoryDraft } from '../designScope';
import { useAct, usePmLoad } from '../parts';
import { PmCard, pmDay, usePmText } from '../standardPm';
import { PmFileBox } from '../PmFileBox';
import { LeasePagesApiContext } from './leasePagesApi';
import { pmNoAccess } from './TenantPage';
import { useFromState } from './returnTo';
import { leaseHref, rentLeaseHref } from './links';
import { CONDITION_KEYS, itemLabel } from './moveOut';
import {
  blankMoveInEntry, moveInBlocked, moveInContinues, moveInDone, moveInGapText, moveInGaps, moveInItems, moveInMoney, moveInNeedsEjar, moveInOccupiedBy,
  moveInPayload, moveInPhotos, moveInPlan, moveInRefusal, moveInRemainingWords, moveInWaits, prefillMoveIn,
  type MoveInDraft, type MoveInEntry, type MoveInRefusal, type MoveInRunStep, type MoveInStep,
} from './moveIn';
import './lease.css';

const STEP_WORDS: Record<MoveInStep, readonly [string, string]> = {
  start: ['بدء العقد', 'Start the lease'],
  inspection: ['فحص الاستلام', 'Move-in inspection'],
  keys: ['المفاتيح', 'Keys'],
  review: ['المراجعة', 'Review'],
};

export function MoveInTask({ leaseId, onClose, onDone, onTypeEjar }: {
  leaseId: string;
  onClose: () => void;
  /** Back to the lease page, which reads it again. */
  onDone: () => void;
  /** Closes the task and opens «إدخال رقم إيجار» on the lease page (only offered to a holder of pm.ejar.record). */
  onTypeEjar?: () => void;
}) {
  const { t, isAr, language } = usePmText(),
    pages = useContext(LeasePagesApiContext),
    form = useStandardForm(),
    send = useAct(),
    once = useRef(false),
    navigate = useNavigate(),
    from = useFromState(),
    holdsEjar = useHas('property', 'pm.ejar.record'),
    opensCollections = useCanAccessPage('pm_rent');
  const unavailable = t('استلام الوحدة غير متاح هنا بعد.', 'Receiving the unit is not available here yet.');
  const read = usePmLoad(
    () => (pages.moveInOptions ? pages.moveInOptions(leaseId) : Promise.reject(new UserFacingError(unavailable))),
    [leaseId, !!pages.moveInOptions],
  );
  // What was typed is kept in memory if the task is closed and opened again; the request key is fresh per opening and
  // kept across this opening's retries, so a retried save repeats nothing.
  const [opening] = useState(requestKey);
  const [f, set, clear] = usePmMemoryDraft<MoveInDraft>('lease-move-in:' + leaseId, () => ({
    at: 'start', entries: {}, notes: '', keys: false, keysCount: '', prefilled: false, receipt: null,
  }));
  const [uploads, setUploads] = useState<Record<string, boolean>>({}),
    [refusal, setRefusal] = useState<MoveInRefusal | null>(null),
    [noteOpen, setNoteOpen] = useState<Set<string>>(() => new Set());
  const o = read.data;
  // An open move-in inspection's saved results, notes and key count are the starting point, once per task opening.
  useEffect(() => {
    if (!o || f.prefilled) return;
    const inspection = o.inspection as Row | null;
    set((old) => old.prefilled ? old : {
      // With no step of this person's yet (an Ejar number to type first), it starts at the start, so it opens there again.
      ...old, prefilled: true, at: moveInPlan(o, holdsEjar).steps[0] ?? 'start', entries: { ...prefillMoveIn(o), ...old.entries },
      notes: old.notes || String(inspection?.notes ?? ''),
      keysCount: old.keysCount || (inspection?.keys_count != null ? String(inspection.keys_count) : ''),
    });
  }, [o, f.prefilled, set, holdsEjar]);
  const change = (patch: Partial<MoveInDraft>) => set((old) => ({ ...old, ...patch }));
  const entry = (key: string) => f.entries[key] ?? blankMoveInEntry();
  const changeEntry = (key: string, patch: Partial<MoveInEntry>) =>
    set((old) => ({ ...old, entries: { ...old.entries, [key]: { ...(old.entries[key] ?? blankMoveInEntry()), ...patch } } }));
  const pending = (key: string) => (value: boolean) => setUploads((old) => (old[key] === value ? old : { ...old, [key]: value }));
  const uploading = Object.values(uploads).some(Boolean);
  const title = t('استلام الوحدة', 'Receive the unit');
  const finish = () => { clear(); onDone(); };
  // On a step change, focus moves to the new step's card title (as move-out, UI-MO-16).
  const body = useRef<HTMLDivElement>(null), seenAt = useRef<string | null>(null);
  useEffect(() => {
    if (!o) return;
    if (seenAt.current === null) { seenAt.current = f.at; return; }
    if (seenAt.current === f.at) return;
    seenAt.current = f.at;
    const heading = body.current?.querySelector<HTMLElement>('.pm-standard__card h2');
    if (heading) { heading.tabIndex = -1; heading.focus(); }
  }, [f.at, o]);

  if (f.receipt) return <MoveInOutcome receipt={f.receipt} options={o} title={title} onDone={finish} />;

  const plan = o ? moveInPlan(o, holdsEjar) : { steps: ['review'] as MoveInStep[], blocked: null as MoveInRunStep | null },
    steps = plan.steps,
    at: MoveInStep = steps.includes(f.at) ? f.at : steps[0] ?? 'review',
    index = steps.indexOf(at),
    // A step left to someone else: the last step this person may do saves what is theirs.
    partial = !!plan.blocked,
    last = partial ? index === steps.length - 1 : at === 'review',
    nothingMine = partial && steps.length === 0,
    l = (o?.lease ?? {}) as Row,
    items = o ? moveInItems(o) : [],
    photos = o ? moveInPhotos(o, f.entries) : {},
    remaining = o && plan.blocked ? moveInRemainingWords(o, plan.blocked) : undefined,
    due = o ? moveInMoney(o) : null,
    typeEjar = !!o && !!onTypeEjar && moveInNeedsEjar(o, holdsEjar),
    continues = o ? moveInContinues(o) : null,
    holdsBlocked = (o?.can ?? {}) as Record<string, boolean>,
    occupiedStop = !!l.unit_occupied && ((plan.blocked === 'inspection' && holdsBlocked.inspect) || (plan.blocked === 'keys' && holdsBlocked.keys));
  const stepWait = !o ? undefined : last ? moveInWaits(o, f, 'review', isAr, holdsEjar) : moveInWaits(o, f, at, isAr, holdsEjar);
  const goTo = (step: MoveInStep) => change({ at: step });
  const stepName = (step: MoveInStep | undefined) => (step ? t(...STEP_WORDS[step]) : '');
  const submit = async () => {
    if (once.current || f.receipt || !o || !pages.moveIn || moveInWaits(o, f, 'review', isAr, holdsEjar)) return;
    once.current = true;
    setRefusal(null);
    const payload = moveInPayload(o, f, opening, holdsEjar);
    try {
      await send.act(
        async () => {
          try {
            return await pages.moveIn!(payload);
          } catch (reason) {
            const known = moveInRefusal(reason, o, isAr);
            if (known) { setRefusal(known); throw new UserFacingError(t(...known.message)); }
            throw reason;
          }
        },
        (value) => set((old) => ({ ...old, receipt: { ...(value as Row), sent: { start: !!payload.start, inspection: !!payload.inspection, keys: !!payload.keys } } })),
      );
    } finally {
      once.current = false;
    }
  };
  // The lease whose tenant is still in, one tap away for someone who may open it (BW-MI-3).
  const occupiedBy = o ? moveInOccupiedBy(o) : null;
  const openOccupied = occupiedBy?.id ? (
    <div className="pm-lease-create__more">
      <Button tone="secondary" aria-label={t('فتح العقد', 'Open the lease') + ' ' + occupiedBy.number} onClick={() => navigate(leaseHref(occupiedBy.id!), { state: from })}>{t('فتح العقد', 'Open the lease')}</Button>
    </div>
  ) : null;
  const blockedLine = (step: MoveInStep) => {
    const why = o && step !== 'review' ? moveInBlocked(o, step, holdsEjar) : undefined;
    if (!why) return null;
    // The permission is said first; holding it, an occupied unit is what stops the inspection or the keys.
    const holds = (o?.can ?? {}) as Record<string, boolean>;
    const occupiedHere = !!l.unit_occupied && ((step === 'inspection' && holds.inspect) || (step === 'keys' && holds.keys));
    return <>
      <p className="pm-lease-create__line pm-lease-create__line--alert" role="alert">{t(...why)}</p>
      {occupiedHere && openOccupied}
    </>;
  };
  const doneWords = (step: MoveInRunStep) =>
    step === 'start' ? word(LEASE_STATUS, String(l.status), isAr) : t('فحص الاستلام مكتمل', 'Move-in inspection completed');
  const done = o ? moveInDone(o) : [];
  // The lease and unit named once, with what is already done, as one line at the top of each step (P13.S2.1).
  const context = (
    <p className="pm-lease-create__context">
      <bdi>{String(l.number ?? '')}</bdi> · <bdi>{String(l.unit ?? '')}</bdi>
      {done.length ? <> · {t('تم مسبقاً: ', 'Already done: ')}{done.map(doneWords).join(isAr ? '، ' : ', ')}</> : null}
    </p>
  );
  // Read only: what is still unpaid, with a way to Collections for someone who may open it. It never blocks the move-in.
  // Said once, on the first step and on the review, not on every step.
  const moneyNote = due && (nothingMine || at === steps[0] || at === 'review') && (
    <section className="pm-move-in__money" aria-label={t('مبالغ غير مدفوعة', 'Unpaid amounts')}>
      <h3 className="pm-move-out__item-name">{t('مبالغ غير مدفوعة', 'Unpaid amounts')}</h3>
      <p className="pm-lease-create__line" role="note">
        {t('على هذا العقد مبالغ لم تُدفع بعد. الاستلام لا ينتظرها، ويُحصّلها فريق التحصيل.', 'This lease has amounts still unpaid. The move-in does not wait for them; Collections collects them.')}
      </p>
      <dl className="pm-lease-create__facts">
        {due.dueNow > 0 && <div><dt>{t('مستحق الآن', 'Due now')}</dt><dd><bdi>{money(due.dueNow, language)}</bdi></dd></div>}
        {due.deposit > 0 && <div><dt>{t('التأمين غير المدفوع', 'Deposit unpaid')}</dt><dd><bdi>{money(due.deposit, language)}</bdi></dd></div>}
      </dl>
      {opensCollections && (
        <div className="pm-lease-create__more">
          <Button tone="quiet" onClick={() => navigate(rentLeaseHref(leaseId), { state: from })}>{t('فتح التحصيل لهذا العقد', 'Open Collections for this lease')}</Button>
        </div>
      )}
    </section>
  );
  const gapsShown = new Set(refusal?.items ?? []);
  const itemGaps = (key: string) => (o && gapsShown.has(key) ? moveInGapText(o, moveInGaps(o, f.entries).filter((g) => g.item === key), isAr) : '');
  type Fact = [string, string];
  const reviewSections: { key: MoveInStep; facts: Fact[] }[] = o
    ? steps.filter((s) => s !== 'review').map((s) => {
        if (s === 'start') return { key: s, facts: [[t('يبدأ', 'Starts'), l.starts_on ? pmDay(l.starts_on, language) : '—'], [t('رقم إيجار', 'Ejar number'), String(l.ejar_number ?? '—')]] as Fact[] };
        if (s === 'inspection') {
          const marked = items.filter((it) => ['damaged', 'missing'].includes(entry(it.key).condition));
          // Each meter reading (item: value) and the notes, when present (UI-MI-5).
          const readings = items.filter((it) => it.reading && entry(it.key).reading.trim()).map((it): Fact => [itemLabel(it, isAr), entry(it.key).reading.trim()]);
          return { key: s, facts: [
            [t('البنود', 'Items'), String(items.length)],
            [t('متضررة أو مفقودة', 'Damaged or missing'), marked.length ? marked.map((it) => itemLabel(it, isAr)).join(isAr ? '، ' : ', ') : '—'],
            [t('الصور', 'Photos'), String(Object.values(photos).reduce((n, list) => n + list.length, 0))],
            ...readings,
            [t('عدد المفاتيح', 'Number of keys'), f.keysCount.trim() || '—'],
            ...(f.notes.trim() ? [[t('ملاحظات الفحص', 'Inspection notes'), f.notes.trim()] as Fact] : []),
          ] as Fact[] };
        }
        return { key: s, facts: [[t('المفاتيح', 'Keys'), f.keys ? t('سُلّمت للمستأجر', 'Handed to the tenant') : '—']] as Fact[] };
      })
    : [];

  return (
    <TaskPage
      title={title}
      onClose={onClose}
      closeBlocked={send.busy}
      layout="form"
      steps={o && steps.length > 1 ? { label: t('خطوات الاستلام', 'Move-in steps'), names: steps.map((s) => t(...STEP_WORDS[s])), current: Math.max(0, index) } : undefined}
      secondaryButton={o && index > 0 ? {
        label: t('رجوع إلى: ', 'Back to: ') + stepName(steps[index - 1]),
        disabledReason: send.busy ? t('انتظر اكتمال الحفظ.', 'Wait for saving to finish.') : undefined,
        onClick: () => goTo(steps[index - 1]!),
      } : undefined}
      primary={o && !nothingMine ? {
        label: last ? (partial ? t('حفظ ما يخصّك', 'Save your part') : title) : t('التالي', 'Next'),
        busy: send.busy,
        disabledReason: stepWait ?? (uploading ? t('انتظر رفع الصور.', 'Wait for the photos to upload.') : !pages.moveIn ? unavailable : undefined),
        onClick: async () => {
          if (!form.check()) return;
          if (last) await submit();
          else goTo(steps[index + 1] ?? 'review');
        },
      } : undefined}
    >
      <div ref={body} className="pm-standard pm-lease-create pm-move-out pm-move-in">
        <ScreenState
          status={o ? 'ready' : read.error ? (pmNoAccess(read.error) ? 'no-access' : 'failed') : 'loading'}
          loading={{ variant: 'record-body' }}
          noAccess={{ message: t('تحتاج صلاحية عرض التأجير لهذا العقد، ويمنحها مسؤول مساحة العمل من إعدادات الأدوار.', 'You need the leasing view permission for this lease; a workspace administrator grants it in Roles settings.') }}
          failed={{ message: read.error, onRetry: read.retry }}
        >
          {send.error && <RevealedFailureBanner message={send.error} attempt={send.attempt} onClose={send.clear} onRetry={submit} />}
          {/* Titled by the step that waits; the task's own name is the page title already (UI-MI-2, P13.S2.1). */}
          {nothingMine && plan.blocked && (
            <PmCard title={stepName(plan.blocked)}>
              {context}
              {blockedLine(plan.blocked)}
              {/* A missing Ejar number is this person's to type: one tap to it, on the lease page. */}
              {typeEjar && plan.blocked === 'start' && (
                <div className="pm-lease-create__more">
                  <Button tone="secondary" onClick={onTypeEjar}>{t('إدخال رقم إيجار', 'Type the Ejar number')}</Button>
                </div>
              )}
            </PmCard>
          )}
          {refusal?.step && refusal.step !== at && steps.includes(refusal.step) && (
            <div className="pm-lease-create__more">
              <Button tone="secondary" onClick={() => goTo(refusal.step!)}>{t('الذهاب إلى: ', 'Go to: ') + stepName(refusal.step)}</Button>
            </div>
          )}
          {!nothingMine && o && (
            <StandardForm form={form} className="pm-standard__form" onSubmit={() => undefined}>
              <fieldset className="pm-standard__form" disabled={send.busy}>
                {at === 'start' && (
                  <PmCard title={t('بدء العقد', 'Start the lease')}>
                    {context}
                    {blockedLine('start') ?? (
                      <dl className="pm-lease-create__facts">
                        <div><dt>{t('يبدأ', 'Starts')}</dt><dd>{l.starts_on ? pmDay(l.starts_on, language) : '—'}</dd></div>
                        <div><dt>{t('ينتهي', 'Ends')}</dt><dd>{l.ends_on ? pmDay(l.ends_on, language) : '—'}</dd></div>
                        <div><dt>{t('رقم إيجار', 'Ejar number')}</dt><dd><bdi>{String(l.ejar_number ?? '—')}</bdi></dd></div>
                      </dl>
                    )}
                    <p className="pm-lease-create__line">{t('بعد الحفظ يصبح العقد سارياً.', 'After saving, the lease is active.')}</p>
                  </PmCard>
                )}
                {at === 'inspection' && (
                  <PmCard title={t('فحص الاستلام', 'Move-in inspection')}>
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
                                  {needsPhoto && <span className="pm-move-out__need">{t('صورة مطلوبة', 'Photo required')}</span>}
                                </h3>
                                <ChoiceButtons label={t('الحالة', 'Condition') + ' · ' + label} value={e.condition} onChange={(condition) => changeEntry(it.key, { condition })}
                                  options={CONDITION_KEYS.map((value) => ({ value, label: word(CONDITIONS, value, isAr) }))} />
                                <div className="pm-lease-create__grid pm-lease-create__grid--four">
                                  {noteOpen.has(it.key) || e.note.trim()
                                    ? <TextField label={t('ملاحظة', 'Note') + ' · ' + label} optional value={e.note} maxLength={1000} onChange={(note) => changeEntry(it.key, { note })} />
                                    : <div className="pm-move-out__note"><Button tone="quiet" aria-label={t('إضافة ملاحظة: ', 'Add a note: ') + label} onClick={() => setNoteOpen((old) => new Set(old).add(it.key))}>{t('إضافة ملاحظة', 'Add a note')}</Button></div>}
                                  {it.reading && <TextField label={t('القراءة', 'Reading') + ' · ' + label} required={e.condition !== 'not_applicable'} value={e.reading} maxLength={40} onChange={(reading) => changeEntry(it.key, { reading })} />}
                                  {(needsPhoto || ['damaged', 'missing'].includes(e.condition)) && (
                                    <div className="pm-move-out__photo">
                                      <PmFileBox draftKey={`move-in:${leaseId}:${it.key}`} accept="image/*" label={(needsPhoto ? t('صورة مطلوبة', 'Photo required') : t('صورة (اختياري)', 'Photo (optional)')) + ' · ' + label}
                                        hint={onFile > 0 ? t(`${onFile} صورة محفوظة من قبل.`, `${onFile} photo(s) already on file.`) : t('صورة واحدة لهذا البند.', 'One photo for this item.')}
                                        value={e.photo} onChange={(photo) => changeEntry(it.key, { photo })} onPending={pending('photo:' + it.key)} />
                                    </div>
                                  )}
                                </div>
                                {gaps && <p className="pm-lease-create__line pm-lease-create__line--alert" role="alert">{t('ينقص: ', 'Missing: ') + gaps}</p>}
                              </section>
                            );
                          })}
                        </div>
                        {/* The inspector records how many keys the tenant receives (BW-MI-5). */}
                        <div className="pm-lease-create__grid">
                          <TextField label={t('عدد المفاتيح', 'Number of keys')} optional value={f.keysCount} onChange={(keysCount) => change({ keysCount })} inputMode="numeric" maxLength={2}
                            validate={(value) => !value.trim() || /^\d{1,2}$/.test(value.trim()) ? undefined : t('اكتب رقماً صحيحاً من 0 إلى 99.', 'Write a whole number from 0 to 99.')} />
                        </div>
                        <TextField label={t('ملاحظات الفحص', 'Inspection notes')} optional value={f.notes} onChange={(notes) => change({ notes })} textarea maxLength={4000} />
                      </>
                    )}
                  </PmCard>
                )}
                {at === 'keys' && (
                  <PmCard title={t('المفاتيح', 'Keys')}>
                    {context}
                    {blockedLine('keys') ?? (
                      <>
                        <Tick label={t('سُلّمت المفاتيح', 'The keys are handed over')} checked={f.keys} onChange={(keys) => change({ keys })} />
                        {/* A renewal: the same tenant stays, nothing to hand back (it blocks nothing). */}
                        {continues && <p className="pm-lease-create__line" role="note">{t(`المستأجر نفسه مستمر من عقد ${continues}؛ لا يلزم تسليم ولا فحص خروج.`, `The same tenant continues from lease ${continues}; no hand-back or move-out inspection is needed.`)}</p>}
                        <p className="pm-lease-create__line">{t('بعد الحفظ تصبح الوحدة مشغولة والمفاتيح لدى المستأجر.', 'After saving, the unit is occupied and the keys are with the tenant.')}</p>
                      </>
                    )}
                  </PmCard>
                )}
                {at === 'review' && (
                  <PmCard title={t('المراجعة', 'Review')}>
                    {context}
                    {stepWait && <p className="pm-lease-create__line pm-lease-create__line--alert" role="alert">{stepWait}</p>}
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
          )}
          {/* Who finishes the rest, said once beside the save (as move-out, round 1 fix 3). */}
          {partial && !nothingMine && last && remaining && <p className="pm-lease-create__line pm-move-out__rest" role="status">{t(...remaining)}</p>}
          {/* Another tenant still in stops the rest: named once here, with their lease one tap away (BW-MI-3, BW-MI-4). */}
          {partial && !nothingMine && last && occupiedStop && (
            <>
              <p className="pm-lease-create__line pm-lease-create__line--alert" role="alert">{t(...moveInBlocked(o!, plan.blocked!, holdsEjar)!)}</p>
              {openOccupied}
            </>
          )}
          {moneyNote}
        </ScreenState>
      </div>
    </TaskPage>
  );
}

/** After the save: what happened, in the past tense (W3), and who finishes the rest; then back to the lease. */
function MoveInOutcome({ receipt, options, title, onDone }: { receipt: Row; options: Row | null; title: string; onDone: () => void }) {
  const { t } = usePmText(),
    sent = (receipt.sent ?? {}) as Row,
    next = (['start', 'inspection', 'keys'] as const).find((s) => s === receipt.next);
  return (
    <TaskPage title={title} onClose={onDone} primary={{ label: t('العودة إلى العقد', 'Back to the lease'), onClick: onDone }}>
      <div className="pm-standard pm-lease-create pm-move-out pm-move-in">
        <PmCard title={next ? t('حُفظ ما يخصّك', 'Your part is saved') : t('استُلمت الوحدة', 'The unit is received')}>
          <ul className="pm-move-out__outcome" role="status">
            {!!receipt.repeated && <li>{t('كان هذا الاستلام محفوظاً من قبل؛ لم يتكرر شيء.', 'This move-in was already saved; nothing was repeated.')}</li>}
            {!!sent.start && <li>{t('بدأ العقد؛ أصبح سارياً.', 'The lease started; it is now active.')}</li>}
            {!!sent.inspection && <li>{t('اكتمل فحص الاستلام.', 'The move-in inspection is completed.')}</li>}
            {!!sent.keys && !next && <li>{t('سلّمنا المفاتيح؛ الوحدة مشغولة والمفاتيح لدى المستأجر.', 'We handed over the keys; the unit is occupied and the keys are with the tenant.')}</li>}
            {next && <li>{t(...moveInRemainingWords(options, next))}</li>}
          </ul>
        </PmCard>
      </div>
    </TaskPage>
  );
}
