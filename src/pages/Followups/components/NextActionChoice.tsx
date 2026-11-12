/**
 * "Next: WhatsApp follow-up Sun 4 Jan, 16:00, assigned to Yusuf" — what the
 * engine will create when this task is completed with the chosen outcome,
 * computed by the database from the live catalog (docs/level-zero.md, Phase 3).
 * The employee may change the type and time; a reason is then required, and
 * the engine creates the changed next action instead of the default.
 */
import { useEffect, useMemo, useState } from 'react';
import { ArrowRightLeft, CalendarClock, Undo2 } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { DateTimePicker } from '@/components/ui/standard/DateTimePicker';
import { TextField } from '@/components/ui/standard/Field';
import { Num } from '@/components/ui/standard/Num';
import { FuChoice, fuWhen } from '../standard';
import {
  OVERRIDE_REASONS, formatDue, fromZonedInput, loadSalesCatalog, previewNextAction, zonedInput,
  type NextActionResult, type SalesCatalogState,
} from '@/lib/levelZero/nextAction';

interface Props {
  taskId: string;
  outcomeKey: string;
  draft: Record<string, unknown>;
  patchDraft: (patch: Record<string, unknown>) => void;
  readOnly: boolean;
  isAr: boolean;
  /** Outcome choices the engine reads (e.g. the reason for interest). */
  extraFields?: Record<string, unknown>;
}

type Override = { type: string; due_at: string };

export default function NextActionChoice({ taskId, outcomeKey, draft, patchDraft, readOnly, isAr, extraFields }: Props) {
  const [result, setResult] = useState<NextActionResult | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [catalog, setCatalog] = useState<SalesCatalogState | null>(null);
  const [editing, setEditing] = useState(false);
  const reschedule = draft.reschedule_contact_date ?? null;
  const newAppointment = draft.new_appointment_datetime ?? null;
  const override = (draft.override_next_action && typeof draft.override_next_action === 'object' ? draft.override_next_action : null) as Override | null;
  const extraKey = JSON.stringify(extraFields ?? {});

  useEffect(() => {
    let live = true;
    setLoading(true); setFailed(false);
    previewNextAction(taskId, outcomeKey, { reschedule_contact_date: reschedule, new_appointment_datetime: newAppointment, ...(JSON.parse(extraKey) as Record<string, unknown>) })
      .then((r) => { if (live) setResult(r); })
      .catch(() => { if (live) { setResult(null); setFailed(true); } })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [taskId, outcomeKey, reschedule, newAppointment, extraKey]);
  useEffect(() => { void loadSalesCatalog().then(setCatalog).catch(() => setCatalog(null)); }, []);
  // A different outcome means a different default: drop an earlier change.
  useEffect(() => {
    if (override || draft.override_reason) patchDraft({ override_next_action: null, override_reason: null, override_note: null });
    setEditing(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outcomeKey]);

  const tz = result?.timezone ?? catalog?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  // B6.3: Riyadh times read «الاثنين 16 نوفمبر · 4:30 م» like every other time on the page; another zone keeps its own.
  const due = (iso: string | null | undefined) => (tz === 'Asia/Riyadh' && iso ? fuWhen(iso, isAr ? 'ar' : 'en') : formatDue(iso ?? null, tz, isAr));
  const types = useMemo(() => (catalog?.catalog.followup_types ?? []).filter((t) => catalog?.task_types.find((x) => x.key === t.type)?.active !== false), [catalog]);
  const typeName = (key: string | null | undefined) => {
    const t = catalog?.catalog.followup_types.find((x) => x.type === key);
    if (t) return isAr ? t.label_ar : t.label_en;
    if (key && key === result?.type) return (isAr ? result.type_label_ar : result.type_label_en) ?? key;
    return key ?? '';
  };

  if (failed && !result) return null; // the database still applies its default
  if (loading && !result) return <p className="fu-hint" role="status">{isAr ? 'جارٍ حساب الإجراء التالي…' : 'Working out the next action…'}</p>;
  if (!result) return null;

  const person = (isAr ? result.person_name_ar : result.person_name_en) || (isAr ? 'يُوزَّع تلقائياً' : 'assigned automatically');
  const startEdit = () => {
    setEditing(true);
    if (!override) patchDraft({ override_next_action: { type: result.type ?? types[0]?.type ?? '', due_at: result.due_at ?? new Date().toISOString() } });
  };
  const useDefault = () => { setEditing(false); patchDraft({ override_next_action: null, override_reason: null, override_note: null }); };
  const setOverride = (patch: Partial<Override>) => patchDraft({ override_next_action: { ...(override ?? { type: result.type ?? '', due_at: result.due_at ?? '' }), ...patch } });

  if (result.terminal) {
    return <p className="fu-quote fu-text">{isAr ? 'نتيجة إغلاق: تُغلق مهام العميل المفتوحة، ولا إجراء تالٍ.' : 'Closing outcome: the client’s open tasks are closed; there is no next action.'}</p>;
  }
  const waitingText: Record<string, [string, string]> = {
    appointment: ['No new task: the appointment is the next step.', 'لا مهمة جديدة: الموعد هو الخطوة التالية.'],
    existing_work: ['No new task: the client’s other open work continues.', 'لا مهمة جديدة: تستمر مهام العميل الأخرى المفتوحة.'],
    customer_reply: ['No new task: waiting for the customer’s reply.', 'لا مهمة جديدة: بانتظار رد العميل.'],
  };
  return (
    <div className="fu-quote fu-stack" data-testid="next-action">
      <div className="fu-row">
        <span className="fu-icon" aria-hidden="true"><CalendarClock /></span>
        {(result.kind === 'sequence' || result.kind === 'sequence_step' || result.kind === 'sequence_end') && !override ? (
          <span className="fu-text fu-next" data-testid="next-action-sequence">
            <strong>{isAr ? 'التالي: ' : 'Next: '}</strong>
            {result.kind === 'sequence' && (isAr
              ? `سلسلة «${result.sequence_label_ar ?? result.sequence}» — واتساب في الأيام ${(result.step_days ?? []).join('، ')}، ثم «${result.end_status ?? ''}» إن لم يرد`
              : `the “${result.sequence_label_en ?? result.sequence}” sequence — WhatsApp on days ${(result.step_days ?? []).join(', ')}, then “${result.end_status ?? ''}” without a reply`)}
            {result.kind === 'sequence_step' && (isAr
              ? <>خطوة السلسلة <Num>{result.step}</Num> من <Num>{result.steps}</Num></>
              : <>sequence step <Num>{result.step}</Num> of <Num>{result.steps}</Num></>)}
            {result.kind === 'sequence_end' && (isAr
              ? `تنتهي السلسلة ويصبح العميل «${result.end_status ?? ''}»؛ تتوقف المتابعة`
              : `the sequence ends and the client becomes “${result.end_status ?? ''}”; outreach stops`)}
            {result.due_at && result.kind !== 'sequence_end' && <> · {typeName(result.type)} · <Num>{due(result.due_at)}</Num>{isAr ? `، مسندة إلى ${person}` : `, assigned to ${person}`}</>}
          </span>
        ) : result.kind === 'followup' && !override ? (
          <span className="fu-text fu-next">
            <strong>{isAr ? 'التالي: ' : 'Next: '}</strong>{typeName(result.type)} · <Num>{due(result.due_at)}</Num>
            {isAr ? `، مسندة إلى ${person}` : `, assigned to ${person}`}
            {result.covering_for && <span className="fu-meta">{isAr ? ' (بديلاً عن المالك الغائب)' : ' (covering the absent owner)'}</span>}
          </span>
        ) : override ? (
          <span className="fu-text fu-next">
            <strong>{isAr ? 'التالي (معدّل): ' : 'Next (changed): '}</strong>{typeName(override.type)} · <Num>{due(override.due_at)}</Num>
            <span className="fu-meta fu-block">{isAr ? 'الافتراضي: ' : 'Default: '}{result.kind === 'followup' ? <>{typeName(result.type)} · <Num>{due(result.due_at)}</Num></> : result.kind === 'none' ? (isAr ? 'لا مهمة' : 'no task') : (isAr ? 'سلسلة متابعة' : 'a follow-up sequence')}</span>
          </span>
        ) : (
          <span className="fu-text fu-next">{(result.waiting && waitingText[result.waiting]?.[isAr ? 1 : 0]) ?? (isAr ? 'لا مهمة تالية.' : 'No next task.')}</span>
        )}
        {!readOnly && (override || editing ? (
          <Button tone="quiet" icon={<Undo2 aria-hidden="true" />} onClick={useDefault}>{isAr ? 'استخدم الافتراضي' : 'Use the default'}</Button>
        ) : (
          <Button tone="quiet" icon={<ArrowRightLeft aria-hidden="true" />} onClick={startEdit}>{isAr ? 'تغيير' : 'Change'}</Button>
        ))}
      </div>
      {result.capped && !override && <p className="fu-hint">{isAr ? <>بلغت المحاولات الحد (<Num>{result.max_attempts}</Num>).</> : <>Attempts reached the limit (<Num>{result.max_attempts}</Num>).</>} {(isAr ? result.note_ar : result.note_en) ?? ''}</p>}
      {override && !readOnly && (
        <div className="fu-fields">
          <FuChoice
            label={isAr ? 'المهمة التالية' : 'Next task'}
            options={types.map((t) => ({ value: t.type, label: isAr ? t.label_ar : t.label_en }))}
            value={override.type}
            onChange={(value) => setOverride({ type: value })}
            recentKey="followup-next-task-type"
          />
          <DateTimePicker
            label={`${isAr ? 'الموعد' : 'When'} (${tz})`}
            value={override.due_at ? zonedInput(override.due_at, tz) : ''}
            onChange={(value) => { const iso = fromZonedInput(value, tz); if (iso) setOverride({ due_at: iso }); }}
            from="06:00"
            to="23:45"
            step={15}
          />
          <FuChoice
            label={isAr ? 'سبب التغيير' : 'Why change it'}
            options={OVERRIDE_REASONS.map((r) => ({ value: r.value, label: isAr ? r.ar : r.en }))}
            value={String(draft.override_reason ?? '')}
            onChange={(value) => patchDraft({ override_reason: value || null })}
          />
          <TextField
            label={`${isAr ? 'ملاحظة' : 'Note'}${draft.override_reason === 'other' ? ' *' : ''}`}
            maxLength={1000}
            value={String(draft.override_note ?? '')}
            onChange={(value) => patchDraft({ override_note: value || null })}
          />
        </div>
      )}
    </div>
  );
}
