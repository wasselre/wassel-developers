/**
 * Everything a rep needs before writing a WhatsApp follow-up (owner,
 * 2026-10-18): why the task exists and what to write, the step that led to it
 * (its result and notes, and the call with its recording and summary when the
 * call was recorded), and the client's whole timeline — WhatsApp on both
 * numbers, calls, tasks and their results, appointments and visits.
 */
import { useState } from 'react';
import { ChevronDown, Info, History } from 'lucide-react';
import type { AppRecord } from '@/types';
import { useAppStore } from '@/stores/appStore';
import { useLiveSalesProcess } from '@/lib/levelZero/liveCatalog';
import { followupReason } from '@/lib/salesProcess/followupReason';
import { describeFollowup } from '@/pages/Clients/lib/followupTimeline';
import TaskCallsCard, { taskCallIds } from '@/pages/Followups/components/TaskCallsCard';
import { ClientTimeline } from '@/pages/Sales/dashboards/DashboardsSection';
import { dashboardsApi } from '@/lib/dashboards/client';
import ClientContextCard from '@/pages/Followups/components/ClientContextCard';

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

function fmt(iso: string | null, isAr: boolean) {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(isAr ? 'ar-SA' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Riyadh' });
}

export default function FollowupContextPanel({ task, clientId, clientName, isAr, lineHint }: {
  task: AppRecord; clientId: string; clientName: string | null; isAr: boolean;
  /** Which number to answer on, and why (from the popup's routing). */
  lineHint?: string | null;
}) {
  const salesProcess = useLiveSalesProcess();
  const me = useAppStore((s) => s.users.find((u) => u.id === s.currentUserId)?.name_ar ?? null);
  const previous = useAppStore((s) => {
    const prevId = str((task.data as Record<string, unknown>).previous_followup_id);
    if (!prevId) return null;
    const m = s.models.find((x) => x.name === 'followups');
    return m ? (s.records[m.id] ?? []).find((r) => r.id === prevId) ?? null : null;
  });
  const client = useAppStore((s) => {
    const m = s.models.find((x) => x.name === 'clients');
    return m ? (s.records[m.id] ?? []).find((r) => r.id === clientId) ?? null : null;
  });
  const [timelineOpen, setTimelineOpen] = useState(false);

  const d = task.data as Record<string, unknown>;
  const reason = followupReason(d, salesProcess.sequences, me);
  const suggestion = reason ? (isAr ? reason.suggestion_ar : reason.suggestion_en ?? reason.suggestion_ar) : undefined;
  const prev = previous ? describeFollowup(previous.data as Record<string, unknown>, isAr, previous.updated_at) : null;
  const prevCalls = previous ? taskCallIds(previous.data as Record<string, unknown>) : [];
  const ownCalls = taskCallIds(d);

  return (
    <div className="space-y-3 text-sm" dir={isAr ? 'rtl' : 'ltr'}>
      {/* The AI summary of everything with this client, first (owner, 2026-10-18). */}
      <ClientContextCard clientId={clientId} client={(client?.data ?? null) as Record<string, unknown> | null} currentFollowupId={task.id}
        phones={[...new Set([str((client?.data as Record<string, unknown> | undefined)?.phone_number), str(d.client_phone)].filter((p): p is string => !!p))]} />
      <section className="rounded-xl border border-[#C09B5F]/40 bg-[#C09B5F]/10 p-3" aria-label={isAr ? 'سبب المتابعة' : 'Why this follow-up'}>
        <p className="flex items-center gap-1.5 text-xs font-bold text-[#8E4E3A]"><Info size={13} />{isAr ? 'سبب المتابعة' : 'Why this follow-up'}</p>
        <p className="mt-1 font-semibold text-chocolate">{reason ? (isAr ? reason.ar : reason.en) : (isAr ? 'متابعة واتساب' : 'WhatsApp follow-up')}</p>
        {lineHint && <p className="mt-1 text-xs font-semibold text-copper">{lineHint}</p>}
        {suggestion && <p className="mt-1.5 text-xs text-charcoal/65">{isAr ? 'رسالة مقترحة: ' : 'Suggested message: '}<span className="italic">{suggestion}</span></p>}
        <p className="mt-1.5 text-[11px] text-charcoal/50">{isAr ? 'مستحقة: ' : 'Due: '}{fmt(str(d.scheduled_datetime), isAr)}</p>
      </section>

      {prev && (
        <section className="rounded-xl border border-sand/50 bg-white p-3" aria-label={isAr ? 'الخطوة السابقة' : 'Previous step'}>
          <p className="text-xs font-bold text-charcoal/60">{isAr ? 'الخطوة السابقة' : 'Previous step'}</p>
          <p className="mt-1 font-semibold text-chocolate">{prev.title}{prev.result ? ` · ${prev.result}` : ''}</p>
          {prev.dateISO && <p className="text-[11px] text-charcoal/50">{prev.datePrefix}{fmt(prev.dateISO, isAr)}</p>}
          {prev.lines.length > 0 && <ul className="mt-1.5 space-y-0.5 text-xs text-charcoal/75">{prev.lines.map((l, i) => <li key={i} className="whitespace-pre-wrap break-words">{l}</li>)}</ul>}
        </section>
      )}
      {previous && prevCalls.length > 0 && <TaskCallsCard taskId={previous.id} callIds={prevCalls} isAr={isAr} />}
      {ownCalls.length > 0 && <TaskCallsCard taskId={task.id} callIds={ownCalls} isAr={isAr} />}

      <section aria-label={isAr ? 'سجل العميل' : 'Client timeline'}>
        <button type="button" onClick={() => setTimelineOpen((v) => !v)} className="flex w-full items-center justify-between rounded-lg px-1 py-1 text-xs font-bold text-charcoal/60 hover:bg-cream">
          <span className="inline-flex items-center gap-1.5"><History size={13} />{isAr ? 'سجل العميل: رسائل الرقم الموحد، المكالمات، المهام والمواعيد' : 'Client timeline: unified-number messages, calls, tasks, appointments'}</span>
          <ChevronDown size={14} className={timelineOpen ? 'rotate-180' : ''} />
        </button>
        {timelineOpen && <ClientTimeline clientId={clientId} name={clientName} api={dashboardsApi} onClose={() => setTimelineOpen(false)} />}
      </section>
    </div>
  );
}
