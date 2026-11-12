// Compact client context for the Context step — an AI-written briefing (from the
// client's full history: preferences, follow-ups, calls + transcripts, WhatsApp)
// plus three buttons that open the heavy history in popups (previous follow-ups /
// previous calls with recordings / the client's WhatsApp conversations),
// instead of dumping the whole timeline inline.
//
// The briefing is the client's saved summary (app_client_summary): written in the
// background when a task is created and updated with only what happened since
// (api/client-summary-worker). The stage · status line is the fallback.
//
// The summary is its own feature: Sales `client_summary.view` (AI-10). Without it
// nothing is read or queued and no summary part is drawn; the history buttons stay,
// because they follow their own access, not the summary's. A refusal from the database
// (42501: the key was taken away since the page loaded, or not this client) hides the
// summary part the same way, quietly, with no error and no retry.

import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { History, PhoneCall, MessageCircle, Sparkles, RefreshCw, Loader2 } from 'lucide-react';
import Modal from '@/components/ui/Modal';
import { useAppStore } from '@/stores/appStore';
import TimelinePanel from './TimelinePanel';
import CallHistoryPanel from '@/pages/Records/components/CallHistoryPanel';
import RecordFormModal from '@/pages/Records/components/RecordFormModal';
import { loadSavedSummary, requestSummaryRewrite, summaryRefused, type SavedClientSummary } from '@/lib/clientSummary/client';
import { startClientSummaryPolling } from '@/lib/clientSummary/poll';
import { aiSupportContact, featurePlanText } from '@/lib/aiUsage/client';
import WalletBudgetNotice from '@/lib/aiUsage/WalletBudgetNotice';
import { useCan } from '@/lib/access/useAccess';
// The chat popup's code loads when it is first opened.
const WhatsAppHistoryPanel = lazy(() => import('@/pages/Records/components/WhatsAppHistoryPanel'));

export interface ClientSummaryApi {
  load: (clientId: string, check: boolean) => Promise<SavedClientSummary>;
  refresh: (clientId: string) => Promise<void>;
}

const defaultSummaryApi: ClientSummaryApi = { load: loadSavedSummary, refresh: requestSummaryRewrite };

interface ClientContextCardProps {
  clientId: string | null;
  client: Record<string, unknown> | null;
  currentFollowupId: string;
  phones: string[];
  summaryApi?: ClientSummaryApi;
}


export default function ClientContextCard({ clientId, client, currentFollowupId, phones, summaryApi = defaultSummaryApi }: ClientContextCardProps) {
  const isAr = useAppStore((s) => s.language === 'ar');
  const models = useAppStore((s) => s.models);
  const allowed = useCan('sales', 'client_summary.view') !== 'none';
  const [refused, setRefused] = useState(false);
  const canSummary = allowed && !refused;
  const [modal, setModal] = useState<'followups' | 'calls' | 'whatsapp' | null>(null);
  // A past record picked from the timeline — opened in a read/edit modal on top
  // of the popup so the rep sees its full details without leaving the workspace.
  const [detail, setDetail] = useState<{ modelId: string; recordId: string } | null>(null);

  const openEntry = (modelName: string, recordId: string) => {
    const m = models.find((mm) => mm.name === modelName);
    if (m) setDetail({ modelId: m.id, recordId });
  };

  // Deterministic fallback line (stage · status), shown when there is no summary yet.
  const stage = typeof client?.client_stage === 'string' ? client.client_stage : null;
  const status = typeof client?.client_status === 'string' ? client.client_status : null;
  const fallback = [stage, status].filter(Boolean).join(' · ');

  // The saved summary (owner, 2026-10-18): shown at once; the database then
  // checks for activity after its watermark and queues an update, and the card
  // follows the worker until the update lands.
  const [saved, setSaved] = useState<SavedClientSummary | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const pollStopRef = useRef<(() => void) | null>(null);
  const generationRef = useRef(0);

  const stopPolling = useCallback(() => {
    pollStopRef.current?.();
    pollStopRef.current = null;
  }, []);
  const follow = useCallback((id: string, generation: number, initialDelayMs = 8_000) => {
    stopPolling();
    pollStopRef.current = startClientSummaryPolling({
      initialDelayMs,
      load: () => summaryApi.load(id, false),
      onSummary: (summary) => {
        if (generationRef.current !== generation) return;
        setLoadError(null);
        setSaved(summary);
      },
      onError: (error) => {
        if (generationRef.current !== generation) return;
        if (summaryRefused(error)) { stopPolling(); setRefused(true); return; }
        console.error('Client summary polling failed; a slow retry is scheduled:', error);
        setLoadError(error instanceof Error ? error.message : String(error));
      },
    });
  }, [summaryApi, stopPolling]);

  // A refusal belongs to one client; the next client asks again.
  useEffect(() => { setRefused(false); }, [clientId]);

  useEffect(() => {
    const generation = ++generationRef.current;
    stopPolling();
    setSaved(null); setLoadError(null);
    if (!clientId || !canSummary) return;
    void (async () => {
      try {
        const first = await summaryApi.load(clientId, false);
        if (generationRef.current !== generation) return;
        setSaved(first);
        const checked = await summaryApi.load(clientId, true);
        if (generationRef.current !== generation) return;
        setSaved(checked);
        if (checked.pending && !checked.not_in_plan) follow(clientId, generation);
      } catch (error) {
        if (generationRef.current !== generation) return;
        if (summaryRefused(error)) { setRefused(true); return; }
        console.error('Client summary loading failed:', error);
        setLoadError(error instanceof Error ? error.message : String(error));
        follow(clientId, generation, 60_000);
      }
    })();
    return () => {
      generationRef.current += 1;
      stopPolling();
    };
  }, [clientId, canSummary, follow, stopPolling]);

  const refresh = () => {
    if (!clientId || !canSummary || saved?.not_in_plan) return;
    const generation = ++generationRef.current;
    stopPolling();
    setLoadError(null);
    void summaryApi.refresh(clientId)
      .then(() => {
        if (generationRef.current !== generation) return;
        setSaved((s) => (s ? { ...s, pending: true } : s));
        follow(clientId, generation);
      })
      .catch((error: unknown) => {
        if (generationRef.current !== generation) return;
        if (summaryRefused(error)) { setRefused(true); return; }
        console.error('Client summary rewrite could not be queued:', error);
        setLoadError(error instanceof Error ? error.message : String(error));
        follow(clientId, generation, 60_000);
      });
  };
  const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(isAr ? 'ar-SA' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Riyadh' }) : '');
  const waiting = saved?.waiting_for ?? null;
  const notInPlan = saved?.not_in_plan === true;
  const support = aiSupportContact(saved?.support);
  const planMessage = featurePlanText(notInPlan ? false : undefined, isAr, saved?.can_manage_ai === true, support);
  const updating = !!saved?.pending && !waiting && !notInPlan;
  const adminNames = (saved?.ask_admins ?? [])
    .map((a) => (isAr ? a.name_ar || a.name_en : a.name_en || a.name_ar))
    .filter(Boolean).join(isAr ? '، ' : ', ')
    || (isAr ? 'مدير النظام في شركتك' : "your company's admin");
  const budgetWait = waiting === 'budget_reached' || waiting === 'budget_tight';
  const billingMode = saved?.billing_mode;
  const waitingMessage = !waiting ? '' : budgetWait && billingMode === 'wallet'
    ? <WalletBudgetNotice isAr={isAr} low={waiting === 'budget_tight'} />
    : budgetWait && billingMode && billingMode !== 'ai_postpaid'
    ? (isAr
      ? 'ينتظر هذا الملخص الفوترة، ويُحدَّث تلقائيًا عندما تسمح بذلك.'
      : 'This summary is waiting for billing and updates by itself once billing allows it.')
    : budgetWait
    ? (isAr
      ? `الذكاء الاصطناعي متوقف لبلوغ سقف هذا الشهر، فينتظر هذا الملخص. اطلب من ${adminNames} رفع السقف في استخدام الذكاء الاصطناعي، وسيُحدَّث الملخص تلقائيًا بعدها.`
      : `AI is paused for this month's ceiling, so this summary waits. Ask ${adminNames} to raise the ceiling in AI use; the summary updates by itself afterwards.`)
    : waiting === 'hourly_cap' ? (isAr
      ? 'الملخص غير متاح الآن لبلوغ الحد المسموح في الساعة. يستأنف التحديث تلقائيًا خلال الساعة.'
      : 'This summary is not available right now: the hourly AI limit is reached. It resumes by itself within the hour.')
    : (isAr
      ? `الذكاء الاصطناعي لهذه الميزة غير متاح الآن. اطلب من ${adminNames} التحقق من هذه الميزة في استخدام الذكاء الاصطناعي. تتحقق هذه البطاقة من التحديثات تلقائيًا.`
      : `AI for this feature is not available right now. Ask ${adminNames} to check this feature in AI use. This card checks for updates automatically.`);

  const btn = 'inline-flex items-center gap-2 rounded-lg border border-sand px-3 py-2 text-sm font-semibold text-charcoal transition hover:bg-cream disabled:cursor-not-allowed disabled:opacity-40';

  return (
    <section className="card p-5">
      {canSummary && <>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-1.5 text-sm font-bold text-chocolate">
          <Sparkles size={14} className="text-copper" /> {isAr ? 'ملخص العميل' : 'Client summary'}
        </h2>
        {!notInPlan && <button
          type="button"
          onClick={refresh}
          disabled={updating || !!waiting || !clientId}
          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-charcoal/50 transition hover:bg-cream hover:text-copper disabled:opacity-50"
          title={isAr ? 'إعادة توليد الملخص' : 'Regenerate summary'}
        >
          {updating ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
          {isAr ? 'تحديث' : 'Refresh'}
        </button>}
      </div>

      {notInPlan && <p role="status" className="mb-2 inline-flex min-h-7 items-center rounded-full px-3 py-1 text-sm font-bold" style={{ color: '#302820', backgroundColor: '#E8D9C0' }}>
        {planMessage}
      </p>}
      {notInPlan && !saved?.summary && fallback && <p className="mb-2 text-sm" style={{ color: '#6B4226' }}>{fallback}</p>}

      {notInPlan && !saved?.summary ? null : saved?.summary ? (
        <>
          <Briefing text={saved.summary} />
          <p role="status" className={`mt-2 flex flex-wrap items-center gap-1.5 text-[11px] ${waiting ? 'text-charcoal/70' : 'text-charcoal/50'}`}>
            {updating && <Loader2 size={11} className="animate-spin" />}
            {waiting ? <>{waitingMessage} <span>{isAr ? `· محدّث حتى ${when(saved.covered_until ?? saved.generated_at)}` : `· Up to date as of ${when(saved.covered_until ?? saved.generated_at)}`}</span></> : updating
              ? (isAr ? 'يُحدَّث الملخص بآخر ما حدث…' : 'Updating with the latest activity…')
              : (isAr ? `محدّث حتى ${when(saved.covered_until ?? saved.generated_at)}` : `Up to date as of ${when(saved.covered_until ?? saved.generated_at)}`)}
          </p>
          {loadError && <p role="alert" className="mt-2 text-xs text-terracotta">
            {isAr ? 'تعذّر تحديث الملخص الآن. ستُعاد القراءة تلقائيًا بعد قليل.' : 'The summary could not be refreshed just now. It will retry automatically shortly.'}
          </p>}
        </>
      ) : !saved && !loadError ? (
        <p className="flex items-center gap-2 text-sm text-charcoal/60"><Loader2 size={14} className="animate-spin" />{isAr ? 'جارٍ تحميل الملخص…' : 'Loading the summary…'}</p>
      ) : waiting ? (
        <p role="status" className="text-sm text-charcoal/70">
          {waitingMessage}
          {fallback ? <span className="text-charcoal/50"> · {fallback}</span> : null}
        </p>
      ) : updating ? (
        <p className="flex items-center gap-2 text-sm text-charcoal/60">
          <Loader2 size={14} className="animate-spin" />
          {isAr ? 'يُحضَّر ملخص هذا العميل من سجله الكامل — قد يستغرق دقيقة.' : 'Preparing this client’s summary from the full history — this can take a minute.'}
          {fallback ? <span className="text-charcoal/50"> · {fallback}</span> : null}
        </p>
      ) : loadError || saved?.last_error ? (
        <div className="text-sm">
          <p className="text-terracotta">{isAr ? 'تعذّر تحميل الملخص.' : 'Could not load the summary.'}{fallback ? <span className="text-charcoal/70"> — {fallback}</span> : null}</p>
          <button type="button" onClick={refresh} className="mt-1 text-xs font-semibold text-copper hover:underline">{isAr ? 'إعادة المحاولة' : 'Try again'}</button>
        </div>
      ) : (
        <p className="text-sm text-charcoal/70">{isAr ? 'لا يوجد سجل كافٍ للتلخيص بعد.' : 'Not enough history to summarize yet.'} {fallback}</p>
      )}
      </>}

      <div className={`${canSummary ? 'mt-3 ' : ''}flex flex-wrap gap-2`}>
        <button type="button" className={btn} onClick={() => setModal('followups')}>
          <History size={16} /> {isAr ? 'المتابعات السابقة' : 'Previous follow-ups'}
        </button>
        <button type="button" className={btn} onClick={() => setModal('calls')}>
          <PhoneCall size={16} /> {isAr ? 'المكالمات السابقة' : 'Previous calls'}
        </button>
        <button type="button" className={btn} onClick={() => setModal('whatsapp')} disabled={!clientId}>
          <MessageCircle size={16} /> {isAr ? 'محادثة الواتساب' : 'WhatsApp chat'}
        </button>
      </div>

      {modal === 'followups' ? (
        <Modal open onClose={() => setModal(null)} title={isAr ? 'المتابعات السابقة' : 'Previous follow-ups'} maxWidth="max-w-2xl">
          <TimelinePanel clientId={clientId} currentFollowupId={currentFollowupId} phones={phones} showCalls={false} heading={null} onSelectEntry={openEntry} />
        </Modal>
      ) : null}
      {modal === 'calls' ? (
        <Modal open onClose={() => setModal(null)} title={isAr ? 'المكالمات السابقة' : 'Previous calls'} maxWidth="max-w-2xl">
          <CallHistoryPanel phones={phones} chrome="naked" />
        </Modal>
      ) : null}

      {modal === 'whatsapp' && clientId ? (
        <Modal open onClose={() => setModal(null)} title={isAr ? 'محادثة الواتساب' : 'WhatsApp chat'} maxWidth="max-w-2xl">
          <Suspense fallback={null}><WhatsAppHistoryPanel clientId={clientId} chrome="naked" /></Suspense>
        </Modal>
      ) : null}

      {detail ? (
        <RecordFormModal modelId={detail.modelId} recordId={detail.recordId} onClose={() => setDetail(null)} />
      ) : null}
    </section>
  );
}

/** Split a line into React nodes, turning **bold** spans into <strong>. */
function renderInline(text: string) {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) => {
    const m = /^\*\*([^*]+)\*\*$/.exec(part);
    return m ? <strong key={i} className="font-semibold text-chocolate">{m[1] ?? ''}</strong> : <span key={i}>{part}</span>;
  });
}

/** Minimal markdown renderer for the AI briefing: **bold**, `- ` bullets, a
 *  whole-line **heading**, and plain paragraphs. No external dependency — the
 *  model output is trusted-shape prose, not arbitrary HTML. */
function Briefing({ text }: { text: string }) {
  const blocks: JSX.Element[] = [];
  let bullets: string[] = [];
  const flushBullets = () => {
    if (!bullets.length) return;
    const items = bullets;
    bullets = [];
    blocks.push(
      <ul key={`ul-${blocks.length}`} className="list-disc space-y-1 ps-5 marker:text-copper">
        {items.map((b, i) => <li key={i}>{renderInline(b)}</li>)}
      </ul>,
    );
  };

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) { flushBullets(); continue; }
    const bullet = /^[-*•]\s+(.*)$/.exec(line);
    if (bullet) { bullets.push(bullet[1] ?? ''); continue; }
    flushBullets();
    const heading = /^\*\*([^*]+)\*\*:?$/.exec(line);
    if (heading) {
      blocks.push(<p key={`h-${blocks.length}`} className="font-bold text-chocolate">{heading[1] ?? ''}</p>);
    } else {
      blocks.push(<p key={`p-${blocks.length}`}>{renderInline(line)}</p>);
    }
  }
  flushBullets();

  return <div className="space-y-2 text-sm leading-relaxed text-charcoal/90">{blocks}</div>;
}
