/**
 * "Next: WhatsApp follow-up Sun 4 Jan, 16:00, assigned to Yusuf" — what the
 * engine will create when this task is completed with the chosen outcome,
 * computed by the database from the live catalog (docs/level-zero.md, Phase 3).
 * The employee may change the type and time; a reason is then required, and
 * the engine creates the changed next action instead of the default.
 */
import { useEffect, useMemo, useState } from 'react';
import { ArrowRightLeft, CalendarClock, Loader2, Undo2 } from 'lucide-react';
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
  const types = useMemo(() => (catalog?.catalog.followup_types ?? []).filter((t) => catalog?.task_types.find((x) => x.key === t.type)?.active !== false), [catalog]);
  const typeName = (key: string | null | undefined) => {
    const t = catalog?.catalog.followup_types.find((x) => x.type === key);
    if (t) return isAr ? t.label_ar : t.label_en;
    if (key && key === result?.type) return (isAr ? result.type_label_ar : result.type_label_en) ?? key;
    return key ?? '';
  };

  if (failed && !result) return null; // the database still applies its default
  if (loading && !result) return <p className="flex items-center gap-2 text-xs text-charcoal/50"><Loader2 size={13} className="animate-spin" />{isAr ? 'جارٍ حساب الإجراء التالي…' : 'Working out the next action…'}</p>;
  if (!result) return null;

  const person = (isAr ? result.person_name_ar : result.person_name_en) || (isAr ? 'يُوزَّع تلقائياً' : 'assigned automatically');
  const startEdit = () => {
    setEditing(true);
    if (!override) patchDraft({ override_next_action: { type: result.type ?? types[0]?.type ?? '', due_at: result.due_at ?? new Date().toISOString() } });
  };
  const useDefault = () => { setEditing(false); patchDraft({ override_next_action: null, override_reason: null, override_note: null }); };
  const setOverride = (patch: Partial<Override>) => patchDraft({ override_next_action: { ...(override ?? { type: result.type ?? '', due_at: result.due_at ?? '' }), ...patch } });

  if (result.terminal) {
    return <p className="rounded-xl bg-cream px-3 py-2 text-xs text-charcoal">{isAr ? 'نتيجة إغلاق: تُغلق مهام العميل المفتوحة، ولا إجراء تالٍ.' : 'Closing outcome: the client’s open tasks are closed; there is no next action.'}</p>;
  }
  const waitingText: Record<string, [string, string]> = {
    appointment: ['No new task: the appointment is the next step.', 'لا مهمة جديدة: الموعد هو الخطوة التالية.'],
    existing_work: ['No new task: the client’s other open work continues.', 'لا مهمة جديدة: تستمر مهام العميل الأخرى المفتوحة.'],
    customer_reply: ['No new task: waiting for the customer’s reply.', 'لا مهمة جديدة: بانتظار رد العميل.'],
  };
  return (
    <div className="rounded-xl border border-copper/30 bg-cream p-3 text-sm text-charcoal" data-testid="next-action">
      <div className="flex flex-wrap items-center gap-2">
        <CalendarClock size={16} className="text-copper shrink-0" />
        {(result.kind === 'sequence' || result.kind === 'sequence_step' || result.kind === 'sequence_end') && !override ? (
          <span className="flex-1 min-w-0" data-testid="next-action-sequence">
            <strong>{isAr ? 'التالي: ' : 'Next: '}</strong>
            {result.kind === 'sequence' && (isAr
              ? `سلسلة «${result.sequence_label_ar ?? result.sequence}» — واتساب في الأيام ${(result.step_days ?? []).join('، ')}، ثم «${result.end_status ?? ''}» إن لم يرد`
              : `the “${result.sequence_label_en ?? result.sequence}” sequence — WhatsApp on days ${(result.step_days ?? []).join(', ')}, then “${result.end_status ?? ''}” without a reply`)}
            {result.kind === 'sequence_step' && (isAr
              ? `خطوة السلسلة ${result.step} من ${result.steps}`
              : `sequence step ${result.step} of ${result.steps}`)}
            {result.kind === 'sequence_end' && (isAr
              ? `تنتهي السلسلة ويصبح العميل «${result.end_status ?? ''}»؛ تتوقف المتابعة`
              : `the sequence ends and the client becomes “${result.end_status ?? ''}”; outreach stops`)}
            {result.due_at && result.kind !== 'sequence_end' && <> · {typeName(result.type)} · {formatDue(result.due_at, tz, isAr)}{isAr ? `، مسندة إلى ${person}` : `, assigned to ${person}`}</>}
          </span>
        ) : result.kind === 'followup' && !override ? (
          <span className="flex-1 min-w-0">
            <strong>{isAr ? 'التالي: ' : 'Next: '}</strong>{typeName(result.type)} · {formatDue(result.due_at, tz, isAr)}
            {isAr ? `، مسندة إلى ${person}` : `, assigned to ${person}`}
            {result.covering_for && <span className="text-xs text-charcoal/60">{isAr ? ' (بديلاً عن المالك الغائب)' : ' (covering the absent owner)'}</span>}
          </span>
        ) : override ? (
          <span className="flex-1 min-w-0">
            <strong>{isAr ? 'التالي (معدّل): ' : 'Next (changed): '}</strong>{typeName(override.type)} · {formatDue(override.due_at, tz, isAr)}
            <span className="block text-xs text-charcoal/55">{isAr ? 'الافتراضي: ' : 'Default: '}{result.kind === 'followup' ? `${typeName(result.type)} · ${formatDue(result.due_at, tz, isAr)}` : result.kind === 'none' ? (isAr ? 'لا مهمة' : 'no task') : (isAr ? 'سلسلة متابعة' : 'a follow-up sequence')}</span>
          </span>
        ) : (
          <span className="flex-1 min-w-0">{(result.waiting && waitingText[result.waiting]?.[isAr ? 1 : 0]) ?? (isAr ? 'لا مهمة تالية.' : 'No next task.')}</span>
        )}
        {!readOnly && (override || editing ? (
          <button type="button" onClick={useDefault} className="inline-flex items-center gap-1 text-xs font-semibold text-copper hover:underline"><Undo2 size={13} />{isAr ? 'استخدم الافتراضي' : 'Use the default'}</button>
        ) : (
          <button type="button" onClick={startEdit} className="inline-flex items-center gap-1 text-xs font-semibold text-copper hover:underline"><ArrowRightLeft size={13} />{isAr ? 'تغيير' : 'Change'}</button>
        ))}
      </div>
      {result.capped && !override && <p className="mt-1 text-xs text-charcoal/60">{isAr ? `بلغت المحاولات الحد (${result.max_attempts}).` : `Attempts reached the limit (${result.max_attempts}).`} {(isAr ? result.note_ar : result.note_en) ?? ''}</p>}
      {override && !readOnly && (
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <label className="block text-xs">
            <span className="mb-1 block font-semibold text-[#6B4226]">{isAr ? 'المهمة التالية' : 'Next task'}</span>
            <select className="form-input" value={override.type} onChange={(e) => setOverride({ type: e.target.value })}>
              {types.map((t) => <option key={t.type} value={t.type}>{isAr ? t.label_ar : t.label_en}</option>)}
            </select>
          </label>
          <label className="block text-xs">
            <span className="mb-1 block font-semibold text-[#6B4226]">{isAr ? 'الموعد' : 'When'} <span className="font-normal text-charcoal/50">({tz})</span></span>
            <input type="datetime-local" className="form-input" value={override.due_at ? zonedInput(override.due_at, tz) : ''}
              onChange={(e) => { const iso = fromZonedInput(e.target.value, tz); if (iso) setOverride({ due_at: iso }); }} />
          </label>
          <label className="block text-xs">
            <span className="mb-1 block font-semibold text-[#6B4226]">{isAr ? 'سبب التغيير' : 'Why change it'}</span>
            <select className="form-input" value={String(draft.override_reason ?? '')} onChange={(e) => patchDraft({ override_reason: e.target.value || null })}>
              <option value="">{isAr ? '— اختر —' : '— choose —'}</option>
              {OVERRIDE_REASONS.map((r) => <option key={r.value} value={r.value}>{isAr ? r.ar : r.en}</option>)}
            </select>
          </label>
          <label className="block text-xs">
            <span className="mb-1 block font-semibold text-[#6B4226]">{isAr ? 'ملاحظة' : 'Note'}{draft.override_reason === 'other' ? ' *' : ''}</span>
            <input className="form-input" maxLength={1000} value={String(draft.override_note ?? '')} onChange={(e) => patchDraft({ override_note: e.target.value || null })} />
          </label>
        </div>
      )}
    </div>
  );
}
