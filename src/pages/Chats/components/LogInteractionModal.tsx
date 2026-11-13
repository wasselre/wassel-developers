import { completeLoggedInteraction } from '../lib/logInteractionCompletion';
import { useMemo, useState } from 'react';
import { v4 as uuid } from 'uuid';
import { useAppStore } from '@/stores/appStore';
import type { AppRecord } from '@/types';
import { saveConflictText } from '@/lib/parties/errors';
import {
  getFollowUpTypeConfig, getOutcome, requiredFieldSlugs, buildFieldLabels,
} from '@/lib/salesProcess';
import { readFollowupType } from '@/pages/Followups/lib/followupContext';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { lateWords } from '@/components/ui/standard/dates';
import { DateTimePicker } from '@/components/ui/standard/DateTimePicker';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { StandardForm, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { Overlay } from '@/components/ui/standard/Overlay';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { connectionFailed } from './failureWords';
import './chats.css';

type Direction = 'outbound_call' | 'inbound_call' | 'whatsapp' | 'in_person';
type TaskAction = 'complete' | 'keep' | 'cancel';

/** Up to seven choices are buttons; more open a search picker (P4.1, P4.2). */
const MAX_BUTTONS = 7;

const TEXT = {
  ar: {
    title: (name: string) => `تسجيل تواصل — ${name}`,
    channel: 'نوع التواصل',
    directions: { outbound_call: 'اتصلنا به', inbound_call: 'اتصل بنا', whatsapp: 'واتساب', in_person: 'زيارة مكتب' },
    openTask: 'المهمة المفتوحة الحالية',
    whichTask: 'أي مهمة مفتوحة يخص هذا التواصل؟',
    taskActions: { complete: 'أكملها بهذه النتيجة (مستحسن)', keep: 'أبقها مفتوحة', cancel: 'ألغِها' },
    outcome: 'النتيجة',
    outcomeSearch: 'ابحث عن نتيجة',
    pickOutcome: 'اختر نتيجة التواصل',
    noOutcomes: 'لا توجد نتائج متاحة لهذا النوع.',
    required: (label: string) => `أدخل ${label}`,
    confirmTime: 'تأكيد الموعد',
    notes: 'ملاحظات',
    notesHint: 'ماذا قال العميل؟ (15 حرفًا على الأقل يحفظ الجودة)',
    save: 'تسجيل وتحريك العميل',
    cancel: 'إلغاء',
    pending: 'حفظ المهمة معلق؛ زامن ثم أعد تسجيل النتيجة.',
    stale: 'حدّث المهمة قبل تسجيل التواصل؛ لم تُحفظ النتيجة.',
    failed: 'لم تُسجَّل النتيجة: تعذّر الاتصال. ما كتبته ما زال هنا.',
    queued: 'حُفظت النتيجة محلياً؛ تقدم العميل ينتظر المزامنة.',
    recorded: 'تم تسجيل التواصل والنتيجة',
  },
  en: {
    title: (name: string) => `Log interaction — ${name}`,
    channel: 'Channel',
    directions: { outbound_call: 'We called', inbound_call: 'They called', whatsapp: 'WhatsApp', in_person: 'Walk-in' },
    openTask: 'Current open task',
    whichTask: 'Which open task is this about?',
    taskActions: { complete: 'Complete it with this result (recommended)', keep: 'Keep it open', cancel: 'Cancel it' },
    outcome: 'Outcome',
    outcomeSearch: 'Search an outcome',
    pickOutcome: 'Pick an outcome',
    noOutcomes: 'No outcomes available for this type.',
    required: (label: string) => `Enter ${label}`,
    confirmTime: 'Confirm time',
    notes: 'Notes',
    notesHint: 'What did the client say?',
    save: 'Log & move the client',
    cancel: 'Cancel',
    pending: 'Task save is pending; sync before recording the outcome.',
    stale: 'Refresh the task before logging this interaction; the outcome was not saved.',
    failed: 'The outcome was not recorded: could not connect. What you wrote is still here.',
    queued: 'Outcome saved locally; client progression awaits sync.',
    recorded: 'Interaction and outcome recorded',
  },
} as const;

const DIRECTIONS: Direction[] = ['outbound_call', 'inbound_call', 'whatsapp', 'in_person'];
const TASK_ACTIONS: TaskAction[] = ['complete', 'keep', 'cancel'];

/**
 * "Log an interaction" (2026-07-21 — sales-process improvement plan,
 * Workstream E, generalized per user decision). Calls happen with no task —
 * the rep calls the client, the client calls in, a walk-in — and the result
 * must still drive the pipeline. This modal:
 *
 *  - records direction + outcome + notes,
 *  - DEFAULTS to completing the client's current open task with that outcome
 *    (override: keep it open, or cancel it),
 *  - when there is no task (or it's kept/cancelled), creates a follow-up and
 *    completes it — create-then-update via saveRecord, so the existing
 *    outcome workflows fire and move the client exactly like the Workspace.
 *
 * Outcomes requiring record LINKAGE (an existing appointment/visit) are not
 * offered here — those flows need the full Follow-up Workspace.
 *
 * Drawn with the design standard (L5, P3): a bottom sheet on a phone, a centred card on a computer, one main button,
 * choices as buttons (P4.1), the outcome's own boxes with their error under them (P7.4), the date in the standard
 * picker in Riyadh time (P2), and a refusal in a banner inside the pop-up that keeps what was typed (P5.3).
 */
export default function LogInteractionModal({
  clientId,
  clientName,
  chatRecordId,
  defaultDirection = 'outbound_call',
  proposedTaskId = null,
  onClose,
  onRecorded,
}: {
  clientId: string;
  clientName: string;
  /** When opened from a chat — stamped as completion evidence. */
  chatRecordId: string | null;
  /** The channel it opens on: a WhatsApp conversation opens it on «واتساب» (BW-W3A-8). */
  defaultDirection?: Direction;
  /** The task to propose completing: from a chat, the task its bar shows (BW-FCL-3). */
  proposedTaskId?: string | null;
  onClose: () => void;
  /** Says the result where the person returns (the conversation shows it above the message box, not a toast). */
  onRecorded?: (text: string, tone: 'success' | 'info') => void;
}) {
  const language = useStandardLanguage();
  const isAr = language === 'ar';
  const t = TEXT[language];
  const models = useAppStore((s) => s.models);
  const records = useAppStore((s) => s.records);
  const saveRecord = useAppStore((s) => s.saveRecord);
  const addToast = useAppStore((s) => s.addToast);
  const currentUserId = useAppStore((s) => s.currentUserId);
  const form = useStandardForm();

  const followupsModel = models.find((m) => m.name === 'followups');
  const clientsModel = models.find((m) => m.name === 'clients');

  const interactionId = useMemo(() => uuid(), []);
  const [direction, setDirection] = useState<Direction>(defaultDirection);
  const [outcome, setOutcome] = useState('');
  const [outcomeError, setOutcomeError] = useState<string>();
  const [notes, setNotes] = useState('');
  const [extra, setExtra] = useState<Record<string, string>>({});
  const [extraErrors, setExtraErrors] = useState<Record<string, string>>({});
  const [taskAction, setTaskAction] = useState<TaskAction>('complete');
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  const fail = (message: string) => setFailure((current) => ({ message, attempt: (current?.attempt ?? 0) + 1 }));

  // The client's open tasks (earliest scheduled first). Opened from a chat the bar's task is proposed (BW-FCL-3);
  // otherwise the earliest, as before. With more than one the person chooses which one this completes.
  const openTasks: AppRecord[] = useMemo(() => {
    if (!followupsModel) return [];
    const rows = (records[followupsModel.id] ?? []).filter((r) => {
      const d = r.data as Record<string, unknown>;
      const cid = Array.isArray(d.client_id) ? d.client_id[0] : d.client_id;
      if (cid !== clientId) return false;
      const st = typeof d.followup_status === 'string' && d.followup_status ? d.followup_status : 'open';
      return st === 'open' || st === 'in_progress';
    });
    return rows.slice().sort((a, b) => {
      const av = typeof a.data.scheduled_datetime === 'string' ? Date.parse(a.data.scheduled_datetime) : Infinity;
      const bv = typeof b.data.scheduled_datetime === 'string' ? Date.parse(b.data.scheduled_datetime) : Infinity;
      return av - bv;
    });
  }, [followupsModel, records, clientId]);
  const [chosenTaskId, setChosenTaskId] = useState<string | null>(proposedTaskId);
  const openTask: AppRecord | null = openTasks.find((r) => r.id === chosenTaskId) ?? openTasks.find((r) => r.id === proposedTaskId) ?? openTasks[0] ?? null;
  const taskChoiceLabel = (task: AppRecord) => {
    const cfg = getFollowUpTypeConfig(readFollowupType(task.data) ?? '');
    const type = cfg ? (isAr ? cfg.label_ar : cfg.label_en) : (readFollowupType(task.data) ?? '');
    const due = typeof task.data.scheduled_datetime === 'string' ? Date.parse(task.data.scheduled_datetime) : NaN;
    const late = Number.isFinite(due) ? lateWords(Date.now() - due, language) : '';
    return late ? `${type} · ${late}` : type;
  };

  // Which follow-up TYPE the outcome vocabulary comes from: the open task's
  // type when completing it; else inferred from the interaction channel.
  const effectiveType = useMemo(() => {
    if (openTask && taskAction === 'complete') return readFollowupType(openTask.data) ?? 'appointment_booking_call';
    return direction === 'whatsapp' ? 'whatsapp_follow_up' : 'appointment_booking_call';
  }, [openTask, taskAction, direction]);

  const typeConfig = getFollowUpTypeConfig(effectiveType);
  // Outcomes needing an existing appointment/visit record are Workspace-only.
  const outcomes = useMemo(
    () => (typeConfig?.allowed_outcomes ?? []).filter((o) => {
      const r = o.requires ?? {};
      return !r.appointment_id && !r.appointment_created && !r.visit;
    }),
    [typeConfig],
  );
  const selected = outcomes.find((o) => o.value === outcome);
  const requiredExtras = useMemo(
    () => (selected ? requiredFieldSlugs(selected).filter((s) => !['actual_datetime', 'outcome_notes'].includes(s)) : []),
    [selected],
  );

  const fieldLabels = useMemo(
    () => (followupsModel ? buildFieldLabels(followupsModel.schema.sections.flatMap((s) => s.fields)) : {}),
    [followupsModel],
  );

  const extraLabel = (slug: string): string => {
    const lbl = fieldLabels[slug];
    return lbl ? (isAr ? lbl.label_ar : lbl.label_en) || slug : slug;
  };
  const isDateSlug = (slug: string) => slug.endsWith('_datetime') || slug.endsWith('_date');

  const save = async (): Promise<boolean> => {
    if (!followupsModel || saving) return false;
    const missingOutcome = !outcome;
    setOutcomeError(missingOutcome ? t.pickOutcome : undefined);
    // Every box shows its error at once; a date picker's missing value says so under it.
    const dateErrors: Record<string, string> = {};
    for (const slug of requiredExtras) if (isDateSlug(slug) && !(extra[slug] ?? '').trim()) dateErrors[slug] = t.required(extraLabel(slug));
    setExtraErrors(dateErrors);
    const boxesValid = form.check();
    if (missingOutcome || !boxesValid || Object.keys(dateErrors).length > 0) return false;

    const nowISO = new Date().toISOString();
    const clientData = clientsModel ? (records[clientsModel.id] ?? []).find((r) => r.id === clientId)?.data as Record<string, unknown> | undefined : undefined;

    // Permanent ownership is stored on the client separately from task cover.
    // Logging a chat/call must not steal that ownership, so any follow-up
    // created as interaction evidence inherits the client's existing owner.
    // Only when the client has no owner yet does the logger take it.
    const ownerRaw = clientData?.client_owner;
    const existingOwner =
      Array.isArray(ownerRaw)
        ? (typeof ownerRaw[0] === 'string' ? ownerRaw[0] : null)
        : (typeof ownerRaw === 'string' ? ownerRaw : null);
    const assignedRep = existingOwner || currentUserId;

    const extraValues: Record<string, string> = {};
    for (const [key, value] of Object.entries(extra)) {
      if (!value.trim()) continue;
      // The picker's value is Riyadh wall time; it is saved as that moment (unchanged from before).
      if (isDateSlug(key)) {
        const date = new Date(value + '+03:00');
        if (!Number.isFinite(date.getTime())) {
          setExtraErrors((current) => ({ ...current, [key]: t.required(extraLabel(key)) }));
          return false;
        }
        extraValues[key] = date.toISOString();
      } else extraValues[key] = value;
    }

    const completion: Record<string, unknown> = {
      call_result: outcome,
      outcome_notes: notes.trim() || null,
      actual_datetime: nowISO,
      followup_status: 'completed',
      completed_by_user: currentUserId,
      interaction_direction: direction,
      whatsapp_state: null,
      ...(chatRecordId && direction === 'whatsapp' ? { completed_by_chat_id: chatRecordId } : {}),
      ...extraValues,
      source_stage_snapshot: (clientData?.client_stage as string | undefined) ?? null,
      source_status_snapshot: (clientData?.client_status as string | undefined) ?? null,
    };

    setSaving(true);
    try {
      const result = await completeLoggedInteraction({ openTask, taskAction,
        newTask: { id: interactionId, model_id: followupsModel.id, created_at: nowISO, updated_at: nowISO,
          data: { client_id: clientId, sales_rep: assignedRep, followup_type: [effectiveType], followup_status: 'open', followup_number: 1, scheduled_datetime: nowISO, creation_source: 'logged_interaction' } },
        readTask: (id) => (useAppStore.getState().records[followupsModel.id] ?? []).find((r) => r.id === id),
        model: followupsModel, draft: completion, outcomeKey: outcome, typeKey: effectiveType,
        currentUserId, clientData, clientStage: typeof clientData?.client_stage === 'string' ? clientData.client_stage : null,
        clientStatus: typeof clientData?.client_status === 'string' ? clientData.client_status : null, saveRecord });
      if (!result.ok) {
        // A refusal says why in the person's words; only a lost connection says so (wave 2 lesson 3).
        fail(result.reason === 'validation' ? (isAr ? result.message_ar : result.message_en)
          : result.reason === 'pending' ? t.pending
            : result.reason === 'conflict' && result.conflict.kind !== 'version_mismatch' ? saveConflictText(result.conflict, isAr)
              : t.stale);
        return false;
      }
      setFailure(null);
      // The pop-up closes, so the result is said where the person returns.
      if (onRecorded) onRecorded(result.queued ? t.queued : t.recorded, result.queued ? 'info' : 'success');
      else addToast(result.queued ? t.queued : t.recorded, result.queued ? 'info' : 'success');
      onClose();
      return true;
    } catch (error) {
      fail(connectionFailed(error) ? t.failed : saveConflictText({ message: error instanceof Error ? error.message : String(error) }, isAr));
      return false;
    } finally {
      setSaving(false);
    }
  };

  const openTaskType = openTask ? getFollowUpTypeConfig(readFollowupType(openTask.data)) : null;
  const outcomeOptions = outcomes.map((o) => {
    const label = getOutcome(o.value);
    return { value: o.value, label: label ? (isAr ? label.label_ar : label.label_en) : o.value };
  });

  return (
    <Overlay
      open
      onClose={onClose}
      title={t.title(clientName)}
      primary={{ label: t.save, busy: saving, onClick: async () => { await save(); } }}
      secondary={{ label: t.cancel, onClick: () => { if (!saving) onClose(); } }}
      closeBlocked={saving}
    >
      <StandardForm form={form} className="chats-form" onSubmit={() => { void save(); }}>
        <div className="chats-form" dir={standardDirection(language)}>
          {failure && (
            <FailureBanner
              message={failure.message}
              attempt={failure.attempt}
              onRetry={async () => { if (!await save()) throw new Error(failure.message); }}
              onClose={() => setFailure(null)}
            />
          )}
          <div className="chats-form__group">
            <span className="chats-form__label">{t.channel}</span>
            <ChoiceButtons
              label={t.channel}
              options={DIRECTIONS.map((value) => ({ value, label: t.directions[value] }))}
              value={direction}
              onChange={(value) => setDirection(value as Direction)}
            />
          </div>

          {openTasks.length > 1 && openTask && (
            <div className="chats-form__group">
              <span className="chats-form__label">{t.whichTask}</span>
              <ChoiceButtons
                label={t.whichTask}
                options={openTasks.map((task) => ({ value: task.id, label: taskChoiceLabel(task) }))}
                value={openTask.id}
                onChange={(value) => { setChosenTaskId(value); setOutcome(''); setExtra({}); setExtraErrors({}); }}
              />
            </div>
          )}
          {openTask && (
            <div className="chats-form__group">
              <span className="chats-form__label">
                {t.openTask}{openTaskType ? `: ${isAr ? openTaskType.label_ar : openTaskType.label_en}` : ''}
              </span>
              <ChoiceButtons
                label={t.openTask}
                options={TASK_ACTIONS.map((value) => ({ value, label: t.taskActions[value] }))}
                value={taskAction}
                onChange={(value) => setTaskAction(value as TaskAction)}
              />
            </div>
          )}

          <div className="chats-form__group">
            {outcomeOptions.length > MAX_BUTTONS ? (
              <SearchPicker
                label={t.outcome}
                options={outcomeOptions}
                value={outcome}
                onChange={(value) => { setOutcome(value); setOutcomeError(undefined); }}
                recentKey={`log-interaction-outcome-${effectiveType}`}
                searchPlaceholder={t.outcomeSearch}
              />
            ) : (
              <>
                <span className="chats-form__label">{t.outcome}</span>
                {outcomeOptions.length > 0 ? (
                  <ChoiceButtons
                    label={t.outcome}
                    options={outcomeOptions}
                    value={outcome}
                    onChange={(value) => { setOutcome(value); setOutcomeError(undefined); }}
                  />
                ) : (
                  <p className="chats-form__note">{t.noOutcomes}</p>
                )}
              </>
            )}
            {outcomeError && <p className="standard-field__error" role="alert">{outcomeError}</p>}
          </div>

          {/* Outcome-required extras (e.g. new appointment time, lost reason) */}
          {requiredExtras.map((slug) => (isDateSlug(slug) ? (
            <div key={slug} className="chats-form__group">
              <DateTimePicker
                label={extraLabel(slug)}
                value={extra[slug] ?? ''}
                onChange={(value) => { setExtra((x) => ({ ...x, [slug]: value })); setExtraErrors((x) => ({ ...x, [slug]: '' })); }}
                // Any day, as the old box allowed; the outcome's own rules check it on save.
                allowPast
                from="07:00"
                to="23:30"
                step={15}
                confirmLabel={t.confirmTime}
              />
              {extraErrors[slug] && <p className="standard-field__error" role="alert">{extraErrors[slug]}</p>}
            </div>
          ) : (
            <TextField
              key={slug}
              label={extraLabel(slug)}
              value={extra[slug] ?? ''}
              onChange={(value) => setExtra((x) => ({ ...x, [slug]: value }))}
              validate={(value) => (value.trim() ? undefined : t.required(extraLabel(slug)))}
              required
            />
          )))}

          <TextField label={t.notes} value={notes} onChange={setNotes} textarea rows={3} hint={t.notesHint} />
        </div>
      </StandardForm>
    </Overlay>
  );
}
