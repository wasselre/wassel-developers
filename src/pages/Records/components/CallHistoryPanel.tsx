import { useEffect, useMemo, useState } from 'react';
import {
  Phone,
  PhoneIncoming,
  PhoneOutgoing,
  PhoneMissed,
  PhoneOff,
  Play,
  ChevronDown,
  ChevronRight,
  Sparkles,
  Bot,
  User,
} from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import type { CallLog, CallStatus, CallSentiment } from '@/types';
import { listCallsPage, subscribeToCallsForPhone, type CallHistoryCursor } from '@/lib/hatif/client';
import MaqsamCallButton from '@/components/MaqsamCallButton';
import MaqsamRecording from '@/components/MaqsamRecording';
import CallRecordingPlayer from '@/pages/Sales/dashboard/CallRecordingPlayer';
import { maqsamEnabled, syncCalls } from '@/lib/maqsam/client';

interface CallHistoryPanelProps {
  phones: string[];                    // one or more phone values from the record
  /**
   * 'card' (default) — wraps the panel in a `<section className="card">` with a
   *   header. Used by the bottom-of-form fallback.
   * 'naked' — drops the card chrome; the surrounding section block already
   *   provides the title and frame. Used when this panel renders inside a
   *   client section via the `call_history` field type.
   */
  chrome?: 'card' | 'naked';
  api?: { listCallsPage: typeof listCallsPage; subscribeToCallsForPhone: typeof subscribeToCallsForPhone };
}
const callHistoryApi = { listCallsPage, subscribeToCallsForPhone };

/**
 * Shows authorized call evidence for any phone number on the record.
 * Realtime plus background refresh keeps newly synchronized calls visible.
 * Accepts multiple phones because a client record may have main +
 * alternate phones (we look each up, dedupe by call id).
 */
export default function CallHistoryPanel({ phones, chrome = 'card', api = callHistoryApi }: CallHistoryPanelProps) {
  const language = useAppStore(s => s.language);
  const isAr = language === 'ar';

  const [calls, setCalls] = useState<CallLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [page, setPage] = useState(0);
  const [cursors, setCursors] = useState<CallHistoryCursor[]>([]);

  // Dedupe phone list so two fields with the same number don't double-fetch.
  //
  // The dependency key is the JOINED string, NOT the `phones` array — callers
  // (notably the inline render path in SectionBlock for the `call_history`
  // field type) construct a fresh array on every render with identical
  // contents. Depending on `[phones]` would re-run this memo + the subscribe
  // effect on every parent render, causing an infinite refetch / re-subscribe
  // loop. A content-derived string is reference-stable when the actual phones
  // haven't changed. We use a NUL separator (\x00) so digits never collide.
  const phonesKey = phones.map((p) => (p ?? '').trim()).filter(Boolean).join('\x00');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const uniquePhones = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const p of phones) {
      const trimmed = (p ?? '').trim();
      if (trimmed && !seen.has(trimmed)) { seen.add(trimmed); out.push(trimmed); }
    }
    return out;
  }, [phonesKey]);

  useEffect(() => { setPage(0); setCursors([]); }, [phonesKey]);
  const before = page > 0 ? cursors[page - 1] : undefined;

  useEffect(() => {
    let cancelled = false;
    let inFlight = false;
    let pending = false;
    let debounce: ReturnType<typeof setTimeout> | undefined;
    setLoading(true);

    async function load() {
      if (cancelled) return;
      if (inFlight) { pending = true; return; }
      inFlight = true;
      try {
        const result = await api.listCallsPage(uniquePhones, before);
        if (!cancelled) { setError(''); setCalls(result.calls); setHasMore(result.hasMore); }
      } catch {
        if (!cancelled) setError(isAr ? 'تعذر تحميل سجل المكالمات.' : 'Call history could not be loaded.');
      } finally {
        inFlight = false;
        if (!cancelled) setLoading(false);
        if (pending && !cancelled) { pending = false; schedule(); }
      }
    }

    function schedule() {
      if (debounce) return;
      debounce = setTimeout(() => { debounce = undefined; void load(); }, 250);
    }

    void load();

    const unsubs = uniquePhones.map((p) =>
      api.subscribeToCallsForPhone(p, schedule),
    );
    const timer = setInterval(() => { if (document.visibilityState === 'visible') void load(); }, 30_000);
    return () => {
      cancelled = true;
      if (debounce) clearTimeout(debounce);
      clearInterval(timer);
      for (const u of unsubs) u();
    };
  }, [uniquePhones, refresh, before, isAr, api]);

  if (uniquePhones.length === 0) return null;

  const body = (
    <>
      <div className="flex flex-wrap gap-2 mb-3">
        {uniquePhones.map(phone => <MaqsamCallButton key={phone} phone={phone} isAr={isAr} className="app-secondary"/>)}
        <button type="button" className="maqsam-secondary" disabled={syncing} onClick={() => {
          setSyncing(true); setError('');
          void (async () => { try { if (maqsamEnabled()) for (const phone of uniquePhones) { const r = await syncCalls(phone); if (r.errors.length) throw new Error(); } setRefresh(v => v+1); } catch { setError(isAr ? 'تعذرت مزامنة المكالمات. أعد المحاولة.' : 'Calls could not sync. Retry.'); } finally { setSyncing(false); } })();
        }}>{isAr ? 'تحديث المكالمات' : 'Refresh calls'}</button>
      </div>
      {error && <p role="alert" className="text-sm text-terracotta mb-2">{error}</p>}
      {loading ? (
        <p className="text-sm text-charcoal/60">
          {isAr ? 'جارٍ التحميل…' : 'Loading…'}
        </p>
      ) : calls.length === 0 ? (
        <p className="text-sm text-charcoal/60">
          {isAr ? 'لا توجد مكالمات مسجلة لهذا العميل.' : 'No calls logged for this client yet.'}
        </p>
      ) : (
        <ul className="space-y-2">
          {calls.map((c) => <CallRow key={c.id} call={c} isAr={isAr} />)}
        </ul>
      )}
      <nav aria-label={isAr ? 'صفحات المكالمات' : 'Call history pages'} className="flex items-center gap-3 mt-3">
        <button type="button" className="maqsam-secondary" disabled={loading || page === 0} onClick={() => setPage(p => p - 1)}>{isAr ? 'الأحدث' : 'Newer'}</button>
        <span className="text-xs text-charcoal/60">{isAr ? 'الصفحة' : 'Page'} {page + 1} · {calls.length} {isAr ? 'مكالمة في الصفحة' : 'calls on page'}</span>
        <button type="button" className="maqsam-secondary" disabled={loading || !hasMore || !!error} onClick={() => {
          const last = calls[calls.length - 1];
          if (!last) return;
          setCursors(previous => [...previous.slice(0, page), { time: last.creation_time, id: last.id }]);
          setPage(p => p + 1);
        }}>{isAr ? 'الأقدم' : 'Older'}</button>
      </nav>
    </>
  );

  if (chrome === 'naked') {
    // Inside a section block — the section header already supplies the title.
    // Surface only the count so the user knows how much data is below.
    return (
      <div>
        {!loading && calls.length > 0 && (
          <p className="text-xs text-charcoal/60 mb-3" dir="ltr">
            {calls.length} {isAr ? 'مكالمة' : calls.length === 1 ? 'call' : 'calls'}
          </p>
        )}
        {body}
      </div>
    );
  }

  return (
    <section className="card">
      <header className="flex items-center gap-2 mb-4">
        <Phone size={18} className="text-copper" />
        <h3 className="text-lg font-semibold text-charcoal">
          {isAr ? 'سجل المكالمات' : 'Call History'}
        </h3>
        {!loading && (
          <span className="text-sm text-charcoal/60">
            ({calls.length})
          </span>
        )}
      </header>
      {body}
    </section>
  );
}

function CallRow({ call, isAr }: { call: CallLog; isAr: boolean }) {
  const [expanded, setExpanded] = useState(false);

  const DirectionIcon = directionIcon(call);
  const statusLabel = statusLabelOf(call.status, isAr);
  const sentimentTone = sentimentClass(call.sentiment);

  const isMaqsam = (call as CallLog & { provider?: string }).provider === 'maqsam';
  const isHatif = (call as CallLog & { provider?: string }).provider === 'hatif';
  const hasDetail = isMaqsam || isHatif || !!(call.summary || call.transcription?.text || call.recording_url);

  return (
    <li className="border border-sand/40 rounded-xl overflow-hidden">
      <button
        type="button"
        onClick={() => hasDetail && setExpanded((v) => !v)}
        disabled={!hasDetail}
        className={`w-full flex items-center gap-3 px-4 py-3 text-start ${hasDetail ? 'hover:bg-cream/50' : 'cursor-default'}`}
      >
        <DirectionIcon size={18} className="text-copper shrink-0" />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-medium text-sm text-charcoal">
              {isAr ? directionLabelAr(call) : directionLabelEn(call)}
            </span>
            <span className="text-xs text-charcoal/60" dir="ltr">
              {formatDateTime(call.creation_time, isAr)}
            </span>
            {call.duration_seconds != null && (
              <span className="text-xs text-charcoal/60" dir="ltr">
                · {formatDuration(call.duration_seconds)}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 flex-wrap mt-1">
            <span className={`badge ${statusBadgeClass(call.status)}`}>{statusLabel}</span>
            {isMaqsam && <span className="badge bg-copper/10 text-copper">{isAr ? 'مقسم' : 'Maqsam'}</span>}
            {call.sentiment && call.sentiment !== 'unknown' && (
              <span className={`badge ${sentimentTone}`}>
                {sentimentLabelOf(call.sentiment, isAr)}
              </span>
            )}
            {call.dtmf_digit && (
              <span className="badge bg-copper/15 text-copper inline-flex items-center gap-1" dir="ltr">
                <span className="font-bold">{call.dtmf_digit}</span>
                {call.dtmf_label && <span>· {call.dtmf_label}</span>}
              </span>
            )}
            {call.agent_name && (
              <span className="text-xs text-charcoal/60 inline-flex items-center gap-1">
                {call.ai_agent_id ? <Bot size={12} /> : <User size={12} />}
                {call.agent_name}
              </span>
            )}
          </div>
        </div>
        {hasDetail && (
          expanded
            ? <ChevronDown size={16} className="text-charcoal/60 shrink-0" />
            : <ChevronRight size={16} className={`text-charcoal/60 shrink-0 ${isAr ? 'rotate-180' : ''}`} />
        )}
      </button>

      {expanded && hasDetail && (
        <div className="border-t border-sand/40 p-4 bg-cream/30 space-y-3">
          {call.summary && (
            <div>
              <h4 className="text-xs font-semibold text-charcoal/70 mb-1 inline-flex items-center gap-1">
                <Sparkles size={12} className="text-gold" />
                {isAr ? 'ملخص الذكاء الاصطناعي' : 'AI Summary'}
              </h4>
              <p className="text-sm text-charcoal whitespace-pre-wrap">{call.summary}</p>
            </div>
          )}

          {isMaqsam ? <MaqsamRecording id={call.id} isAr={isAr}/> : isHatif ? <CallRecordingPlayer recordId={call.id} isAr={isAr}/> : call.recording_url && (
            <div>
              <h4 className="text-xs font-semibold text-charcoal/70 mb-1 inline-flex items-center gap-1">
                <Play size={12} />
                {isAr ? 'التسجيل' : 'Recording'}
              </h4>
              <audio controls src={call.recording_url} className="w-full" />
            </div>
          )}

          {call.transcription?.text && (
            <div>
              <h4 className="text-xs font-semibold text-charcoal/70 mb-1">
                {isAr ? 'النص الكامل' : 'Transcript'}
              </h4>
              <p className="text-sm text-charcoal/90 whitespace-pre-wrap leading-relaxed max-h-60 overflow-auto">
                {call.transcription.text}
              </p>
            </div>
          )}
        </div>
      )}
    </li>
  );
}

// ─── helpers ──────────────────────────────────────────────────────

function directionIcon(c: CallLog): typeof Phone {
  if (c.status === 'missed' || c.status === 'no_answer') return PhoneMissed;
  if (c.status === 'rejected_by_callee' || c.status === 'rejected_by_caller' || c.status === 'cancelled' || c.status === 'failed') return PhoneOff;
  return c.direction === 'inbound' ? PhoneIncoming : PhoneOutgoing;
}

function directionLabelEn(c: CallLog): string {
  return c.direction === 'inbound' ? 'Incoming call' : 'Outgoing call';
}
function directionLabelAr(c: CallLog): string {
  return c.direction === 'inbound' ? 'مكالمة واردة' : 'مكالمة صادرة';
}

function statusLabelOf(s: CallStatus, isAr: boolean): string {
  const ar: Record<CallStatus, string> = {
    active: 'نشطة',
    completed: 'مكتملة',
    missed: 'فائتة',
    rejected_by_caller: 'ملغاة',
    rejected_by_callee: 'مرفوضة',
    no_answer: 'بدون رد',
    cancelled: 'ملغاة',
    failed: 'فشلت',
    ringing: 'يرن',
    unknown: 'غير معروفة',
  };
  const en: Record<CallStatus, string> = {
    active: 'Active',
    completed: 'Completed',
    missed: 'Missed',
    rejected_by_caller: 'Rejected',
    rejected_by_callee: 'Rejected',
    no_answer: 'No answer',
    cancelled: 'Cancelled',
    failed: 'Failed',
    ringing: 'Ringing',
    unknown: 'Unknown',
  };
  return (isAr ? ar : en)[s];
}

function statusBadgeClass(s: CallStatus): string {
  switch (s) {
    case 'completed': return 'bg-green-100 text-green-700';
    case 'missed':
    case 'no_answer': return 'bg-red-100 text-red-700';
    case 'rejected_by_caller':
    case 'rejected_by_callee':
    case 'cancelled':
    case 'failed': return 'bg-charcoal/10 text-charcoal/70';
    case 'ringing':
    case 'active': return 'bg-gold/30 text-chocolate';
    case 'unknown': return 'bg-charcoal/10 text-charcoal/70';
  }
}

function sentimentLabelOf(s: CallSentiment, isAr: boolean): string {
  const ar: Record<CallSentiment, string> = {
    positive: 'إيجابية',
    neutral: 'محايدة',
    negative: 'سلبية',
    mixed: 'متباينة',
    unknown: 'غير معروفة',
  };
  const en: Record<CallSentiment, string> = {
    positive: 'Positive',
    neutral: 'Neutral',
    negative: 'Negative',
    mixed: 'Mixed',
    unknown: 'Unknown',
  };
  return (isAr ? ar : en)[s];
}

function sentimentClass(s: CallSentiment | null): string {
  switch (s) {
    case 'positive': return 'bg-green-100 text-green-700';
    case 'negative': return 'bg-red-100 text-red-700';
    case 'mixed': return 'bg-gold/30 text-chocolate';
    case 'neutral':
    case 'unknown':
    case null:
    default: return 'bg-sand/30 text-charcoal/70';
  }
}

function formatDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatDateTime(iso: string, isAr: boolean): string {
  return new Date(iso).toLocaleString(isAr ? 'ar-SA' : 'en-US', {
    month: 'short', day: 'numeric', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });
}
