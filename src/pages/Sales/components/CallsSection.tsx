/**
 * «المكالمات» — the top of My Work (owner, 2026-10-13; docs/call-result.md):
 * incoming calls whose result is not recorded yet, missed calls to return, and
 * open tasks a client just called about. Each card opens its task, where the
 * person says who called and records the result.
 */
import { AlertTriangle, PhoneIncoming } from 'lucide-react';
import type { AppRecord } from '@/types';
import FollowupTaskCard from './FollowupTaskCard';
import { priorityTier, type FollowupTask } from '../lib/myWork';

interface Props {
  tasks: FollowupTask[];
  rawTasks: ReadonlyMap<string, AppRecord>;
  now: number;
  isAr: boolean;
  hotLeadMinutes: number;
  returnTo: string;
  navigate: (to: string) => void;
  onWhatsApp: (clientId: string | null, phone: string | null) => void;
}

export default function CallsSection({ tasks, rawTasks, now, isAr, hotLeadMinutes, returnTo, navigate, onWhatsApp }: Props) {
  const late = tasks.filter((t) => t.bucket === 'late').length;
  return (
    <section aria-label={isAr ? 'المكالمات' : 'Calls'} className="mb-6">
      <h3 className="mb-3 flex flex-wrap items-center gap-2 font-bold text-chocolate">
        <PhoneIncoming size={18} /> {isAr ? 'المكالمات' : 'Calls'}
        <span className="alk-chip">{tasks.length}</span>
        {late > 0 && <span className="inline-flex items-center gap-1 rounded-full bg-[#DC2626] px-2 py-0.5 text-xs font-bold text-white"><AlertTriangle size={11} />{isAr ? `${late} متأخرة` : `${late} late`}</span>}
      </h3>
      {!tasks.length ? <p className="text-sm text-charcoal/60">{isAr ? 'لا توجد مكالمات تنتظر نتيجة أو معاودة اتصال.' : 'No calls are waiting for a result or a callback.'}</p> : (
        <ul className="alk-task-list">
          {tasks.map((t) => (
            <FollowupTaskCard key={t.followupId} task={t} tier={priorityTier(t, now)} isAr={isAr} hotLeadMinutes={hotLeadMinutes}
              callback={!!rawTasks.get(t.followupId)?.data.missed_call_id} contactSatisfied={rawTasks.get(t.followupId)?.data.initial_contact_satisfied === true}
              returnTo={returnTo} navigate={navigate} onWhatsApp={onWhatsApp} />
          ))}
        </ul>
      )}
    </section>
  );
}
