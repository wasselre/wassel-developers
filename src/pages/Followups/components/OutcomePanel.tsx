import { useMemo, useState } from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, CalendarPlus, Check, MessageCircle, Clock, FileSignature } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import type { AppModel } from '@/types';
import {
  buildFieldLabels,
  getFollowUpTypeConfig,
  getOutcome,
  getOutcomeConfig,
  revealedFieldSlugs,
  validateFollowUpCompletion,
} from '@/lib/salesProcess';
import { choiceLabel } from '@/lib/salesProcess/outcomes';
import { statusLabel } from '@/lib/salesProcess/statusLabel';
import { stageForReason, stageWords } from '@/lib/salesProcess/lostReasons';
import CallEvidence from './CallEvidence';
import { useLiveSalesProcess } from '@/lib/levelZero/liveCatalog';
import NextActionChoice from './NextActionChoice';
import { fromRiyadhInput, riyadhInputValue } from '@/lib/time/riyadhInput';
import { Button } from '@/components/ui/standard/Button';
import { DateTimePicker } from '@/components/ui/standard/DateTimePicker';
import { TextField } from '@/components/ui/standard/Field';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { Num } from '@/components/ui/standard/Num';
import { FuCard, FuChoice, FuFailure, FuNotice, FuNoticeInView, fuWhen } from '../standard';

interface OutcomePanelProps {
  /** Equal-size, brand-colored choices for the simplified booking call. */
  uniformButtons?: boolean;
  followupModel: AppModel;
  typeKey: string | null;
  draft: Record<string, unknown>;
  patchDraft: (patch: Record<string, unknown>) => void;
  readOnly: boolean;
  clientId: string | null;
  phones: string[];
  onBookAppointment: () => void;
  /** Open the WhatsApp composer (used by the send→waiting→response flow). */
  onSendWhatsApp?: () => void;
  /** Park the task into the waiting state WITHOUT opening the composer — for
   *  "I already messaged from the chat, now waiting for the reply". */
  onMarkWaiting?: () => void;
  onComplete: (outcomeKey: string) => void;
  saving: boolean;
  /**
   * An AI-proposed outcome. When set it is PRE-SELECTED and promoted to the
   * primary button, so the rep confirms a decision instead of making one —
   * that is the entire point of the call-result assistant. Without it the
   * panel opened with nothing chosen and the first CONFIGURED outcome
   * («تم حجز موعد») sitting there as a big green button, which reads as a
   * recommendation the assistant never made.
   */
  suggestedOutcome?: string | null;
  /** The follow-up being completed: shows the engine's next action (and lets
   *  the employee change it with a reason). Without it the database still
   *  applies its default. */
  taskId?: string;
  /** "Requested reservation": open the reservation tool for this client and
   *  task. The draft reservation is the request and completes the task. */
  onRequestReservation?: () => void;
  /** C3: the completion failed — shown right above «إكمال وحفظ», brought into view, with «إعادة المحاولة». */
  failure?: { message: string; attempt: number } | null;
  onRetryFailure?: () => void | Promise<void>;
  onCloseFailure?: () => void;
  /** What the last action on this task did (moved to waiting, appointment linked…), said in the panel and brought
   *  into view (BW-1 / RV-FU-2). */
  notice?: { text: string; tone: 'plain' | 'success' | 'danger'; id: number } | null;
}

// The picker's value <-> ISO in Riyadh time, not the browser's timezone (2026-10-18).
const toLocalInput = riyadhInputValue;
const fromLocalInput = fromRiyadhInput;

/**
 * The task's result (SPEC L2.2, P4, P1.2): the outcome choices as large buttons, the boxes the chosen outcome needs,
 * what the system will do next, and the one main button «إكمال وحفظ», visible with its reason until it can be used
 * (P1.5). In the WhatsApp send phase the main button is «إرسال رسالة تفقّد» instead.
 */
export default function OutcomePanel(props: OutcomePanelProps) {
  const { followupModel, typeKey, draft, patchDraft, readOnly, clientId, phones, onBookAppointment, onSendWhatsApp, onMarkWaiting, onComplete, saving, suggestedOutcome, uniformButtons = false, taskId, onRequestReservation, failure, onRetryFailure, onCloseFailure, notice } = props;
  const lang = useStandardLanguage();
  const isAr = lang === 'ar';
  // Outcomes, required fields and validation follow the live catalog (seed fallback).
  const salesProcess = useLiveSalesProcess();
  const [outcomeKey, setOutcomeKey] = useState<string | null>(
    typeof draft.call_result === 'string' && draft.followup_status === 'completed'
      ? draft.call_result
      : suggestedOutcome ?? null,
  );
  // Secondary outcomes (e.g. wants rent, invalid number) sit behind "More".
  const [showMore, setShowMore] = useState(false);
  // FOLLOWUP_3 correction: in the open phase the rep chooses between SENDING a
  // WhatsApp (→ waiting state) or RECORDING a reply the client already sent.
  // An AI-suggested outcome came from reading the client's reply, so the panel
  // opens straight in record mode with the answer pre-selected.
  const [recordMode, setRecordMode] = useState(Boolean(suggestedOutcome));

  // Hoisted ABOVE the early `!typeConfig` return below: hooks must run on every
  // render (a deep-link load seeds the draft after first paint — React #310).
  const fieldLabels = useMemo(
    () => buildFieldLabels(followupModel.schema.sections.flatMap((s) => s.fields)),
    [followupModel],
  );
  // «طلب غير مجاب» needs the client's saved preferences (the request is built
  // from them) — read live, so saving them in the Preferences card unblocks it.
  const clientData = useAppStore((s) => {
    if (!clientId) return null;
    const m = s.models.find((x) => x.name === 'clients');
    return m ? (s.records[m.id] ?? []).find((r) => r.id === clientId)?.data ?? null : null;
  });

  const typeConfig = getFollowUpTypeConfig(typeKey, salesProcess);
  if (!typeConfig) {
    return (
      <FuCard title={isAr ? 'النتيجة' : 'Outcome'}>
        <p className="fu-warning"><AlertTriangle aria-hidden="true" />{isAr ? 'لا تتوفر نتائج موجهة لهذا النوع — استخدم الحقول المتقدمة.' : 'No guided outcomes for this type — use Advanced Fields.'}</p>
      </FuCard>
    );
  }

  const lostReasonOptions =
    followupModel.schema.sections.flatMap((s) => s.fields).find((f) => f.name === 'lost_reason')?.options ?? [];

  const selectOutcome = (value: string) => {
    if (readOnly) return;
    setOutcomeKey(value);
    const patch: Record<string, unknown> = { call_result: value };
    if (!draft.actual_datetime) patch.actual_datetime = new Date().toISOString();
    patchDraft(patch);
  };

  const revealed = outcomeKey ? revealedFieldSlugs(typeKey ?? '', outcomeKey, salesProcess) : [];
  const baseOutcome = outcomeKey ? getOutcomeConfig(typeKey, outcomeKey, salesProcess) : undefined;
  // The attempt cap now lives on the outcome (catalog max_attempts); the live
  // next action itself comes from the database (NextActionChoice).
  const reachedCap = !!baseOutcome?.max_attempts && Number(draft[baseOutcome.attempt_field ?? 'followup_number'] ?? 1) >= baseOutcome.max_attempts;
  const outcomeCfg = reachedCap && baseOutcome ? { ...baseOutcome, client_update_preview: { ...baseOutcome.client_update_preview, status: baseOutcome.on_max_attempts?.status ?? baseOutcome.client_update_preview?.status },
    next_action_preview: { ...(baseOutcome.on_max_attempts?.next_action ?? { kind: 'none' as const }), note_ar: baseOutcome.on_max_attempts?.note_ar, note_en: baseOutcome.on_max_attempts?.note_en } } : baseOutcome;
  // «غير مهتم»: the loss reason decides the stage, so it is named once the reason is chosen.
  const effect = outcomeCfg?.client_update_preview;
  const stageText = stageWords(salesProcess, effect && draft.lost_reason ? { stage: stageForReason(effect, draft.lost_reason) } : effect, isAr ? 'ar' : 'en');
  const validation = outcomeKey
    ? validateFollowUpCompletion({ followupType: typeKey ?? '', selectedOutcome: outcomeKey, draft, fieldLabels, clientData, config: salesProcess })
    : null;

  // FOLLOWUP_3: WhatsApp is a two-phase flow — SEND (an action) then RECORD the
  // reply (the outcome). The send → wait → reply flow belongs to the WhatsApp
  // follow-up itself; other WhatsApp-channel tasks record their outcome directly.
  const isWhatsapp = typeConfig.primary_channel === 'whatsapp' && typeConfig.type === 'whatsapp_follow_up';
  const choice = outcomeCfg?.choice;
  const sequenceStep = typeof draft.sequence_step === 'number' ? draft.sequence_step : null;
  const isCompleted = draft.followup_status === 'completed';
  const waState = typeof draft.whatsapp_state === 'string' ? draft.whatsapp_state : undefined;
  //   sendPhase    — no state yet: check the reply; if silent, send a CHECK-IN.
  //   repliedPhase — the client replied (set by the inbound webhook reconciler).
  //   waitingPhase — the rep sent a check-in and is now awaiting a reply.
  const sendPhase = isWhatsapp && !isCompleted && !waState;
  const repliedPhase = isWhatsapp && !isCompleted && waState === 'replied';
  const waitingPhase = isWhatsapp && !isCompleted && waState === 'message_sent_waiting_response';
  const sentAtLabel = fuWhen(draft.sent_at, lang);
  // Early-message indicator (webhook stamp): check the conversation before sending a check-in.
  const clientMessagedLabel = fuWhen(draft.client_messaged_at, lang);
  const readOnlyReason = isAr ? 'هذه المتابعة للعرض فقط.' : 'This follow-up is read-only.';

  const dt = (slug: string, label: string, { allowPast = false, optional = false } = {}) => (
    <DateTimePicker
      key={slug}
      label={label}
      value={toLocalInput(draft[slug])}
      onChange={(value) => patchDraft({ [slug]: fromLocalInput(value) })}
      disabled={readOnly}
      allowPast={allowPast}
      clearable={optional}
      from="06:00"
      to="23:45"
      step={15}
    />
  );

  const failureNode = failure && onCloseFailure ? <FuFailure failure={failure} onRetry={onRetryFailure} onClose={onCloseFailure} /> : null;
  const sendPhaseView = (
    <div className="fu-stack" data-whatsapp-phase="send">
      {clientMessagedLabel && (
        <div className="fu-notice-row fu-notice-row--sand">
          <p><span className="fu-icon" aria-hidden="true"><MessageCircle /></span> {isAr ? 'العميل أرسل رسالة — تحقق من المحادثة قبل التواصل' : 'The client sent a message — check the conversation first'} · <Num>{clientMessagedLabel}</Num></p>
          <Button tone="secondary" onClick={() => setRecordMode(true)}>{isAr ? 'سجّل النتيجة' : 'Record outcome'}</Button>
        </div>
      )}
      <p className="fu-text fu-strong">{isAr ? 'المشروع أُرسل بعد المكالمة — هل ردّ العميل؟' : 'The project was sent after the call — did the client reply?'}</p>
      <Button fullWidth icon={<MessageCircle aria-hidden="true" />} disabledReason={readOnly ? readOnlyReason : undefined} onClick={() => onSendWhatsApp?.()}>
        {isAr ? 'إرسال رسالة تفقّد' : 'Send a check-in'}
      </Button>
      <div className="fu-option-grid">
        {/* I already sent a message (e.g. from the chat) — just park as waiting */}
        <button type="button" className="fu-option fu-option--stack" disabled={readOnly} onClick={() => onMarkWaiting?.()}>
          <Clock aria-hidden="true" /> {isAr ? 'بانتظار رد العميل' : 'Waiting for reply'}
          <span className="fu-option__sub">{isAr ? 'أرسلت الرسالة مسبقاً' : 'already sent'}</span>
        </button>
        {/* Deliberately not messaging now — requires a reason + next date */}
        <button type="button" className="fu-option fu-option--stack" disabled={readOnly} onClick={() => selectOutcome('no_message_sent')}>
          <AlertCircle aria-hidden="true" /> {isAr ? 'لم تُرسل رسالة' : 'No message sent'}
          <span className="fu-option__sub">{isAr ? 'سبب (التاريخ اختياري)' : 'reason, date optional'}</span>
        </button>
        {/* The client already replied — record the response outcome */}
        <button type="button" className="fu-option fu-option--stack" disabled={readOnly} onClick={() => setRecordMode(true)}>
          <CheckCircle2 aria-hidden="true" /> {isAr ? 'العميل ردّ' : 'Client replied'}
          <span className="fu-option__sub">{isAr ? 'سجّل النتيجة' : 'record outcome'}</span>
        </button>
      </div>
      <p className="fu-hint">
        {isAr
          ? 'إن لم يردّ العميل، أرسل رسالة تفقّد ثم اختر «بانتظار رد العميل». إن قررت عدم الإرسال، اختر «لم تُرسل رسالة» واكتب السبب. سجّل النتيجة فقط بعد أن يردّ العميل.'
          : "If the client hasn't replied, send a check-in, then choose “Waiting for reply”. If you chose not to message, pick “No message sent” and write why. Record an outcome only after the client has replied."}
      </p>
      {failureNode}
    </div>
  );

  // The first config outcome is the primary success path; no_message_sent is a PRE-reply action, never a response.
  const selectable = typeConfig.allowed_outcomes.filter((o) => !(isWhatsapp && o.value === 'no_message_sent'));
  // Main outcomes first; secondary ones (catalog `secondary`) behind "More outcomes" unless chosen or suggested.
  const extra = selectable.filter((o) => o.secondary);
  const moreOpen = showMore || extra.some((o) => o.value === outcomeKey || o.value === suggestedOutcome);
  const visible = selectable.filter((o) => !o.secondary || moreOpen);
  // With a suggestion in play the AI's answer comes first; the configured success path is still offered.
  const ordered = suggestedOutcome && visible.some((o) => o.value === suggestedOutcome)
    ? [...visible.filter((o) => o.value === suggestedOutcome), ...visible.filter((o) => o.value !== suggestedOutcome)]
    : visible;
  const outcomeLabel = (value: string) => { const meta = getOutcome(value); return isAr ? meta?.label_ar ?? value : meta?.label_en ?? value; };

  const outcomeChoices = outcomeKey === 'no_message_sent' && isWhatsapp ? (
    <div className="fu-notice-row fu-notice-row--sand">
      <p>
        {sequenceStep
          ? (isAr ? 'لم تُرسل رسالة — اكتب السبب؛ تستمر السلسلة بخطوتها التالية' : 'No message sent — write the reason; the sequence continues with its next step')
          : (isAr ? 'لم تُرسل رسالة — اكتب السبب؛ اختر موعد المتابعة القادم أو اتركه للفترة التالية' : 'No message sent — write the reason; pick the next date or leave it for the next shift period')}
      </p>
      <Button tone="secondary" onClick={() => { setOutcomeKey(null); patchDraft({ call_result: null }); }}>{isAr ? 'رجوع' : 'Back'}</Button>
    </div>
  ) : (
    <div className="fu-stack">
      <div className={`fu-option-grid${uniformButtons ? '' : ' fu-option-grid--lead'}`} role="group" aria-label={isAr ? 'نتيجة المكالمة' : 'Call result'}>
        {ordered.map((o) => {
          const on = outcomeKey === o.value;
          return (
            <button key={o.value} type="button" className="fu-option" aria-pressed={on} disabled={readOnly} onClick={() => selectOutcome(o.value)}>
              {on && <CheckCircle2 aria-hidden="true" />}
              {outcomeLabel(o.value)}
            </button>
          );
        })}
      </div>
      {extra.length > 0 && (
        <div>
          <Button tone="quiet" aria-expanded={moreOpen} onClick={() => setShowMore((v) => !v)}>
            {moreOpen ? (isAr ? 'إخفاء النتائج الأخرى' : 'Fewer outcomes') : (isAr ? <>نتائج أخرى (<Num>{extra.length}</Num>)</> : <>More outcomes (<Num>{extra.length}</Num>)</>)}
          </Button>
        </div>
      )}
    </div>
  );

  const choiceOptions = choice ? [
    ...(choice.required ? [] : [{ value: '', label: isAr ? 'بدون سبب محدد' : 'No specific reason' }]),
    ...choice.options.map((o) => ({ value: o, label: choiceLabel(o, isAr) })),
  ] : [];
  const firstHardError = validation?.hardErrors[0];
  const completeReason = readOnly ? undefined
    : !outcomeKey ? (isAr ? 'اختر نتيجة المكالمة أولاً.' : 'Choose the call result first.')
      : !(validation?.ok ?? false) ? (firstHardError ? (isAr ? firstHardError.message_ar : firstHardError.message_en) : (isAr ? 'أكمل الحقول المطلوبة أولاً.' : 'Complete the required fields first.'))
        : undefined;

  return (
    <FuCard title={isAr ? 'النتيجة' : 'Outcome'} className="fu-outcome" id="followup-outcome">
      {notice && <FuNoticeInView key={notice.id} notice={notice} />}
      {sendPhase && !recordMode && outcomeKey !== 'no_message_sent' ? sendPhaseView : (
        <>
          {repliedPhase && (
            <div className="fu-stack">
              <div className="fu-notice-row fu-notice-row--sand">
                <p><span className="fu-icon" aria-hidden="true"><MessageCircle /></span> {isAr ? 'ردّ العميل — أكمل المحادثة ثم سجّل النتيجة' : 'Client replied — continue the conversation, then record the outcome'}</p>
                <Button tone="secondary" onClick={() => onSendWhatsApp?.()}>{isAr ? 'فتح المحادثة' : 'Open the conversation'}</Button>
              </div>
              {/* Escape hatch: the marked reply was not the answer awaited — re-park and re-arm the reminder. */}
              {onMarkWaiting && !readOnly && (
                <Button tone="secondary" fullWidth busy={saving} icon={<Clock aria-hidden="true" />} onClick={() => onMarkWaiting()}>
                  {isAr ? 'ما زلت بانتظار رد العميل — أرسلت رسالة جديدة وأعد التذكير التلقائي' : 'Still waiting for a reply — sent a new message, re-arm the auto-reminder'}
                </Button>
              )}
            </div>
          )}
          {waitingPhase && (
            <div className="fu-stack">
              <div className="fu-notice-row fu-notice-row--sand">
                <p>
                  <span className="fu-icon" aria-hidden="true"><Clock /></span> {isAr ? 'تم إرسال الرسالة — بانتظار رد العميل' : 'Message sent — awaiting the customer reply'}
                  {sentAtLabel && <> · <Num>{sentAtLabel}</Num></>}
                </p>
                <Button tone="secondary" onClick={() => onSendWhatsApp?.()}>{isAr ? 'إرسال رسالة أخرى' : 'Send another'}</Button>
              </div>
              <p className="fu-text fu-strong">{isAr ? 'سجّل رد العميل:' : "Record the customer's reply:"}</p>
            </div>
          )}
          {sendPhase && recordMode && (
            <div className="fu-row fu-row--between">
              <p className="fu-text fu-strong">{isAr ? 'سجّل رد العميل (ردّ مسبق):' : "Record the customer's reply (already received):"}</p>
              <Button tone="quiet" onClick={() => onSendWhatsApp?.()}>{isAr ? 'إرسال رسالة بدلاً من ذلك' : 'Send a message instead'}</Button>
            </div>
          )}
          {outcomeChoices}

          {outcomeKey && (
            <div className="fu-stack">
              {revealed.includes('appointment_id') && outcomeCfg?.requires?.appointment_created && (
                draft.appointment_id
                  ? <FuNotice tone="success"><CheckCircle2 aria-hidden="true" /> {isAr ? 'تم إنشاء الموعد وربطه' : 'Appointment created & linked'}</FuNotice>
                  : <div><Button tone="secondary" icon={<CalendarPlus aria-hidden="true" />} disabledReason={readOnly ? readOnlyReason : undefined} onClick={onBookAppointment}>{isAr ? 'حجز موعد' : 'Book Appointment'}</Button></div>
              )}
              {revealed.includes('appointment_id') && !outcomeCfg?.requires?.appointment_created && (
                <p className="fu-text">
                  {draft.appointment_id
                    ? <span className="fu-row"><span className="fu-icon fu-icon--success" aria-hidden="true"><Check /></span>{isAr ? 'الموعد مرتبط' : 'Appointment linked'}</span>
                    : (isAr ? 'لا يوجد موعد مرتبط' : 'No appointment linked')}
                </p>
              )}
              {choice && (
                <FuChoice
                  label={`${choice.field === 'financing_next_step' ? (isAr ? 'الخطوة التالية' : 'Next step') : (isAr ? 'السبب (يحدد الإجراء التالي)' : 'Reason (picks the next action)')}${choice.required ? ' *' : ''}`}
                  options={choiceOptions}
                  value={(draft[choice.field] as string) ?? ''}
                  onChange={(value) => patchDraft({ [choice.field]: value || null })}
                  disabled={readOnly}
                  recentKey={`followup-outcome-${choice.field}`}
                />
              )}
              {(outcomeKey === 'reservation_requested' || !!outcomeCfg?.requires?.reservation_id) && (
                draft.reservation_id
                  ? <FuNotice tone="success"><CheckCircle2 aria-hidden="true" /> {isAr ? 'طلب الحجز مرتبط' : 'Reservation request linked'}</FuNotice>
                  : (
                    <div className="fu-quote fu-stack">
                      <p className="fu-text">{isAr
                        ? 'مسودة الحجز هي طلب الحجز: أنشئها من أداة الحجز، وستُكمَل هذه المهمة تلقائياً وتبدأ متابعة مستندات الحجز.'
                        : 'The draft reservation is the request: create it in the reservation tool and this task is completed automatically, with document follow-ups.'}</p>
                      <div>
                        <Button tone="secondary" icon={<FileSignature aria-hidden="true" />}
                          disabledReason={readOnly ? readOnlyReason : !onRequestReservation ? (isAr ? 'تحتاج المتابعة عميلاً لفتح أداة الحجز.' : 'The follow-up needs a client to open the reservation tool.') : undefined}
                          onClick={() => onRequestReservation?.()}>
                          {isAr ? 'فتح أداة الحجز' : 'Open the reservation tool'}
                        </Button>
                      </div>
                    </div>
                  )
              )}
              {revealed.includes('reschedule_contact_date') && dt('reschedule_contact_date', outcomeCfg?.requires?.reschedule_contact_date
                ? (isAr ? 'موعد إعادة التواصل' : 'Recontact date')
                : (isAr ? 'موعد المتابعة القادم (اختياري)' : 'Next follow-up date (optional)'), { optional: !outcomeCfg?.requires?.reschedule_contact_date })}
              {revealed.includes('new_appointment_datetime') && dt('new_appointment_datetime', isAr ? 'موعد الزيارة الجديد' : 'New appointment time')}
              {revealed.includes('lost_reason') && (
                <FuChoice
                  label={isAr ? 'سبب الخسارة' : 'Lost reason'}
                  options={lostReasonOptions.map((o) => ({ value: o.value, label: isAr ? o.label_ar : o.label_en }))}
                  value={(draft.lost_reason as string) ?? ''}
                  onChange={(value) => patchDraft({ lost_reason: value })}
                  disabled={readOnly}
                  recentKey="followup-outcome-lost_reason"
                />
              )}
              {dt('actual_datetime', isAr ? 'وقت الإكمال' : 'Completed at', { allowPast: true })}
              {revealed.includes('outcome_notes') && (
                <TextField
                  label={isAr ? 'ملاحظات' : 'Notes'}
                  textarea
                  rows={2}
                  value={(draft.outcome_notes as string) ?? ''}
                  onChange={(value) => patchDraft({ outcome_notes: value })}
                  disabled={readOnly}
                />
              )}
              {revealed.includes('completed_by_call_id') && (
                <CallEvidence
                  clientId={clientId}
                  phones={phones}
                  value={(draft.completed_by_call_id as string) ?? null}
                  anchor={(draft.actual_datetime as string) ?? null}
                  onAttach={(id) => patchDraft({ completed_by_call_id: id })}
                />
              )}

              {/* What will happen (preview — the workflow executes it) */}
              {(outcomeCfg?.client_update_preview || outcomeCfg?.next_action_preview) && (
                <p className="fu-quote fu-text">
                  <span className="fu-strong">{isAr ? 'سيقوم النظام بـ: ' : 'The system will: '}</span>
                  {stageText && <span>{isAr ? `نقل العميل إلى مرحلة «${stageText}». ` : `move the client to "${stageText}". `}</span>}
                  {outcomeCfg?.client_update_preview?.status && (
                    <span>{isAr ? `تحديث الحالة إلى «${outcomeCfg.client_update_preview.status}». ` : `Set the status to "${statusLabel(outcomeCfg.client_update_preview.status, 'en')}". `}</span>
                  )}
                  {!taskId && outcomeCfg?.next_action_preview && (outcomeCfg.next_action_preview.kind !== 'none' || reachedCap) && (
                    <span>{isAr ? (outcomeCfg.next_action_preview.note_ar ?? 'إنشاء الإجراء التالي.') : (outcomeCfg.next_action_preview.note_en ?? 'create the next action.')}</span>
                  )}
                </p>
              )}

              {taskId && outcomeKey && !isCompleted && (
                <NextActionChoice taskId={taskId} outcomeKey={outcomeKey} draft={draft} patchDraft={patchDraft} readOnly={readOnly} isAr={isAr}
                  extraFields={choice ? { [choice.field]: draft[choice.field] ?? null } : undefined} />
              )}

              {validation?.hardErrors.map((e, i) => (
                <p key={`h${i}`} className="fu-error"><AlertCircle aria-hidden="true" /> {isAr ? e.message_ar : e.message_en}</p>
              ))}
              {validation?.warnings.map((w, i) => (
                <p key={`w${i}`} className="fu-warning"><AlertTriangle aria-hidden="true" /> {isAr ? w.message_ar : w.message_en}</p>
              ))}
            </div>
          )}

          {failureNode}
          {!readOnly && (
            <Button
              fullWidth
              busy={saving}
              icon={<CheckCircle2 aria-hidden="true" />}
              disabledReason={completeReason}
              onClick={() => { if (outcomeKey) onComplete(outcomeKey); }}
            >
              {isAr ? 'إكمال وحفظ' : 'Complete & Save'}
            </Button>
          )}
        </>
      )}
    </FuCard>
  );
}
