/**
 * The task's calls, at the top of the task page (owner, 2026-10-13): when the
 * call was, how long, who answered, a button to play the recording, the
 * summary and the transcript. Read through app_task_calls under the task's own
 * access; the recording is signed under the viewer's access like any private
 * file (docs/call-result.md).
 */
import { useEffect, useState } from 'react';
import { ChevronDown, FileText, Pause, Play, PhoneIncoming, PhoneMissed, PhoneOutgoing, RefreshCw, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { LoadingShapes } from '@/components/ui/standard/States';
import { Num } from '@/components/ui/standard/Num';
import { FuCard, FuNotice, fuWhen } from '../standard';
import { salesRpc } from '@/lib/appSales/client';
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

/** The call ids a task points at (as app_private.task_call_ids). */
export function taskCallIds(d: Record<string, unknown>): string[] {
  const ids = Array.isArray(d.call_log_ids) ? d.call_log_ids : [];
  return [...new Set([...ids, d.call_log_id, d.answered_call_id, d.missed_call_id, d.client_called_call_id]
    .filter((x): x is string => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x)))];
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
    void salesRpc<TaskCall[]>('app_task_calls', { p_task: taskId })
      .then((rows) => { if (live) setCalls(rows ?? []); })
      .catch(() => { if (live) setError(true); });
    return () => { live = false; };
  }, [taskId, key]);

  if (error) return <FuNotice tone="danger" role="alert">{isAr ? 'تعذّر تحميل تفاصيل المكالمة. أعد تحميل الصفحة لاحقاً؛ المهمة نفسها لم تتغير.' : 'The call details could not be loaded. Reload the page later; the task itself is unchanged.'}</FuNotice>;
  if (!calls) return <LoadingShapes variant="cards" rows={1} label={isAr ? 'جارٍ تحميل المكالمة…' : 'Loading the call…'} />;
  if (!calls.length) return null;
  return (
    <FuCard label={isAr ? 'المكالمة' : 'The call'}>
      {calls.map((c) => <CallItem key={c.id} call={c} isAr={isAr} />)}
    </FuCard>
  );
}

function CallItem({ call, isAr }: { call: TaskCall; isAr: boolean }) {
  const Icon = !answered(call) ? PhoneMissed : call.direction === 'inbound' ? PhoneIncoming : PhoneOutgoing;
  const duration = fmtDuration(call.duration_seconds);
  const [showTranscript, setShowTranscript] = useState(false);
  return (
    <article className="fu-stack fu-call">
      <header className="fu-row fu-row--between">
        <div className="fu-chips">
          <h3 className="fu-row">
            <span className={`fu-icon${answered(call) ? '' : ' fu-icon--danger'}`} aria-hidden="true"><Icon /></span>
            {answered(call)
              ? (call.direction === 'inbound' ? (isAr ? 'مكالمة واردة' : 'Incoming call') : (isAr ? 'مكالمة صادرة' : 'Outgoing call'))
              : (isAr ? 'مكالمة فائتة' : 'Missed call')}
          </h3>
          {!answered(call) && <StatusChip tone="danger">{isAr ? 'فائتة' : 'Missed'}</StatusChip>}
          <span className="fu-text"><Num>{fuWhen(call.at, isAr ? 'ar' : 'en')}</Num></span>
          {duration && answered(call) && <span className="fu-meta"><Num>{duration}</Num></span>}
          {call.agent_name && answered(call) && <span className="fu-meta">{isAr ? 'رد: ' : 'Answered by '}{call.agent_name}</span>}
        </div>
        {answered(call) && <RecordingButton call={call} isAr={isAr} />}
      </header>
      {call.summary && (
        <div className="fu-stack">
          <p className="fu-row fu-strong"><span className="fu-icon" aria-hidden="true"><Sparkles /></span>{isAr ? 'ملخص المكالمة' : 'Call summary'}</p>
          <p dir="auto" className="fu-paragraph">{call.summary}</p>
        </div>
      )}
      {call.transcript && (
        <div className="fu-stack">
          <div>
            <Button tone="quiet" icon={<FileText aria-hidden="true" />} aria-expanded={showTranscript} onClick={() => setShowTranscript((v) => !v)}>
              {isAr ? 'نص المكالمة' : 'Transcript'} <ChevronDown aria-hidden="true" className={showTranscript ? 'fu-rotate' : undefined} />
            </Button>
          </div>
          {showTranscript && (
            <div dir={isAr ? 'rtl' : 'ltr'} className="fu-transcript">
              {transcriptLines(call.transcript).map((l, i) => (
                <p key={i} dir="auto">{l.who && <b>{SPEAKERS[l.who] ? (isAr ? SPEAKERS[l.who]!.ar : SPEAKERS[l.who]!.en) : l.who}: </b>}{l.text}</p>
              ))}
            </div>
          )}
        </div>
      )}
      {answered(call) && !call.summary && !call.transcript && (
        <p className="fu-hint">{isAr ? 'لم يصل ملخص المكالمة ونصها من مقسم بعد.' : 'Maqsam has not sent the summary and transcript yet.'}</p>
      )}
    </article>
  );
}

/** Play the recording: signed on the first press, played in place. */
function RecordingButton({ call, isAr }: { call: TaskCall; isAr: boolean }) {
  const [url, setUrl] = useState<string | null>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'error'>('idle');
  if (!call.recording_file_id) {
    return <span className="fu-meta">{call.recording_status === 'unavailable'
      ? (isAr ? 'لا يوجد تسجيل لهذه المكالمة' : 'No recording for this call')
      : (isAr ? 'التسجيل لم يصل من مقسم بعد' : 'The recording has not arrived yet')}</span>;
  }
  if (url) {
    return <audio controls autoPlay preload="auto" src={url} className="fu-audio" aria-label={isAr ? 'تسجيل المكالمة' : 'Call recording'}
      onError={() => { setUrl(null); setState('error'); }} />;
  }
  const play = async () => {
    setState('loading');
    try { setUrl((await signViewUrl(call.recording_file_id!)).url); setState('idle'); }
    catch { setState('error'); }
  };
  return (
    <Button tone="secondary" busy={state === 'loading'} onClick={() => void play()}
      icon={state === 'loading' ? <Pause aria-hidden="true" /> : state === 'error' ? <RefreshCw aria-hidden="true" /> : <Play aria-hidden="true" />}>
      {state === 'loading' ? (isAr ? 'جارٍ التجهيز…' : 'Preparing…')
        : state === 'error' ? (isAr ? 'تعذّر التشغيل — أعد المحاولة' : 'Could not play — retry')
        : (isAr ? 'تشغيل التسجيل' : 'Play the recording')}
    </Button>
  );
}
