/**
 * The task's calls, at the top of the task page (owner, 2026-10-13): when the
 * call was, how long, who answered, a button to play the recording, the
 * summary and the transcript. Read through alk_task_calls under the task's own
 * access; the recording is signed under the viewer's access like any private
 * file (docs/call-result.md).
 */
import { useEffect, useState } from 'react';
import { FileText, Pause, Play, PhoneIncoming, PhoneMissed, PhoneOutgoing, RefreshCw, Sparkles } from 'lucide-react';
import { salesRpc } from '@/lib/alkhoyoolSales/client';
import { signViewUrl } from '@/lib/files/client';

export interface TaskCall {
  id: string;
  direction: 'inbound' | 'outbound';
  status: string;
  at: string;
  duration_seconds: number | null;
  agent_name: string | null;
  summary: string | null;
  transcript: string | null;
  recording_status: string | null;
  recording_file_id: string | null;
}

/** The call ids a task points at (as alkhoyool_private.task_call_ids). */
export function taskCallIds(d: Record<string, unknown>): string[] {
  const ids = Array.isArray(d.call_log_ids) ? d.call_log_ids : [];
  return [...new Set([...ids, d.call_log_id, d.answered_call_id, d.missed_call_id, d.client_called_call_id]
    .filter((x): x is string => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x)))];
}

function fmtTime(iso: string, isAr: boolean) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(isAr ? 'ar-SA' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Riyadh' });
}
function fmtDuration(s: number | null) {
  if (s == null) return null;
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.round(s % 60)).padStart(2, '0')}`;
}
const answered = (c: TaskCall) => c.status === 'completed';

/** Maqsam transcripts are "agent: …" / "customer: …" lines. */
const SPEAKERS: Record<string, { ar: string; en: string }> = { agent: { ar: 'الموظف', en: 'Agent' }, customer: { ar: 'العميل', en: 'Customer' } };
export function transcriptLines(text: string): { who: string | null; text: string }[] {
  return text.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
    const m = /^(agent|customer)\s*:\s*(.*)$/i.exec(l);
    return m ? { who: m[1]!.toLowerCase(), text: m[2]! } : { who: null, text: l };
  });
}

export default function TaskCallsCard({ taskId, callIds, isAr }: { taskId: string; callIds: string[]; isAr: boolean }) {
  const [calls, setCalls] = useState<TaskCall[] | null>(null);
  const [error, setError] = useState(false);
  const key = callIds.join(',');
  useEffect(() => {
    let live = true;
    setError(false);
    void salesRpc<TaskCall[]>('alk_task_calls', { p_task: taskId })
      .then((rows) => { if (live) setCalls(rows ?? []); })
      .catch(() => { if (live) setError(true); });
    return () => { live = false; };
  }, [taskId, key]);

  if (error) return <p className="alk-notice">{isAr ? 'تعذّر تحميل تفاصيل المكالمة.' : 'The call details could not be loaded.'}</p>;
  if (!calls) return <p className="text-sm text-charcoal/50" role="status">{isAr ? 'جارٍ تحميل المكالمة…' : 'Loading the call…'}</p>;
  if (!calls.length) return null;
  return (
    <section className="card space-y-4 p-5" aria-label={isAr ? 'المكالمة' : 'The call'}>
      {calls.map((c) => <CallItem key={c.id} call={c} isAr={isAr} />)}
    </section>
  );
}

function CallItem({ call, isAr }: { call: TaskCall; isAr: boolean }) {
  const Icon = !answered(call) ? PhoneMissed : call.direction === 'inbound' ? PhoneIncoming : PhoneOutgoing;
  const duration = fmtDuration(call.duration_seconds);
  return (
    <article className="space-y-3 border-b border-sand/50 pb-4 last:border-0 last:pb-0">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          <span className={`inline-flex items-center gap-1.5 font-bold ${answered(call) ? 'text-chocolate' : 'text-[#DC2626]'}`}>
            <Icon size={16} />
            {answered(call)
              ? (call.direction === 'inbound' ? (isAr ? 'مكالمة واردة' : 'Incoming call') : (isAr ? 'مكالمة صادرة' : 'Outgoing call'))
              : (isAr ? 'مكالمة فائتة' : 'Missed call')}
          </span>
          <span className="text-charcoal/70">{fmtTime(call.at, isAr)}</span>
          {duration && answered(call) && <span dir="ltr" className="text-charcoal/70">{duration}</span>}
          {call.agent_name && answered(call) && <span className="text-charcoal/60">{isAr ? 'رد: ' : 'Answered by '}{call.agent_name}</span>}
        </div>
        {answered(call) && <RecordingButton call={call} isAr={isAr} />}
      </header>
      {call.summary && (
        <div>
          <h4 className="mb-1 inline-flex items-center gap-1 text-xs font-semibold text-charcoal/70"><Sparkles size={12} className="text-gold" />{isAr ? 'ملخص المكالمة' : 'Call summary'}</h4>
          <p dir="auto" className="whitespace-pre-wrap text-sm leading-relaxed text-charcoal">{call.summary}</p>
        </div>
      )}
      {call.transcript && (
        <details>
          <summary className="inline-flex cursor-pointer items-center gap-1 text-sm font-semibold text-copper"><FileText size={14} />{isAr ? 'نص المكالمة' : 'Transcript'}</summary>
          <div dir={isAr ? 'rtl' : 'ltr'} className="mt-2 max-h-72 space-y-1 overflow-auto rounded-lg bg-cream/50 p-3 text-sm leading-relaxed text-charcoal/80">
            {transcriptLines(call.transcript).map((l, i) => (
              <p key={i} dir="auto">{l.who && <b className="text-chocolate">{SPEAKERS[l.who] ? (isAr ? SPEAKERS[l.who]!.ar : SPEAKERS[l.who]!.en) : l.who}: </b>}{l.text}</p>
            ))}
          </div>
        </details>
      )}
      {answered(call) && !call.summary && !call.transcript && (
        <p className="text-xs text-charcoal/50">{isAr ? 'لم يصل ملخص المكالمة ونصها من مقسم بعد.' : 'Maqsam has not sent the summary and transcript yet.'}</p>
      )}
    </article>
  );
}

/** Play the recording: signed on the first press, played in place. */
function RecordingButton({ call, isAr }: { call: TaskCall; isAr: boolean }) {
  const [url, setUrl] = useState<string | null>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'error'>('idle');
  if (!call.recording_file_id) {
    return <span className="text-xs text-charcoal/50">{call.recording_status === 'unavailable'
      ? (isAr ? 'لا يوجد تسجيل لهذه المكالمة' : 'No recording for this call')
      : (isAr ? 'التسجيل لم يصل من مقسم بعد' : 'The recording has not arrived yet')}</span>;
  }
  if (url) {
    return <audio controls autoPlay preload="auto" src={url} className="w-full max-w-md" aria-label={isAr ? 'تسجيل المكالمة' : 'Call recording'}
      onError={() => { setUrl(null); setState('error'); }} />;
  }
  const play = async () => {
    setState('loading');
    try { setUrl((await signViewUrl(call.recording_file_id!)).url); setState('idle'); }
    catch { setState('error'); }
  };
  return (
    <button type="button" onClick={() => void play()} disabled={state === 'loading'}
      className="inline-flex items-center gap-2 rounded-lg bg-chocolate px-4 py-2.5 text-sm font-bold text-white transition hover:opacity-90 disabled:opacity-50">
      {state === 'loading' ? <Pause size={16} /> : state === 'error' ? <RefreshCw size={16} /> : <Play size={16} />}
      {state === 'loading' ? (isAr ? 'جارٍ التجهيز…' : 'Preparing…')
        : state === 'error' ? (isAr ? 'تعذّر التشغيل — أعد المحاولة' : 'Could not play — retry')
        : (isAr ? 'تشغيل التسجيل' : 'Play the recording')}
    </button>
  );
}
