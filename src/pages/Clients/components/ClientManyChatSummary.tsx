/**
 * What ManyChat tells us about one client (docs/manychat-signals.md): project
 * interest per project (the level reached, model, campaign, first and last
 * time), every request for a salesperson with who replied and how fast, and a
 * plain-language timeline. Read-only; replies are written in ManyChat. Hidden
 * for people who may not see the client's conversations.
 */
import { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, Loader2, MessagesSquare } from 'lucide-react';
import {
  levelLabel, manychatSignalsApi, minutesBetween, timelineText,
  type ClientManyChat, type ManyChatSignalsApi, type SalesRequest,
} from '@/lib/manychatSignals/client';

const when = (iso: string | null, isAr: boolean) => (iso ? new Date(iso).toLocaleString(isAr ? 'ar-SA' : 'en-GB', { timeZone: 'Asia/Riyadh', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
const LEVEL_TONE = ['', 'bg-sand/40 text-charcoal/70', 'bg-sky-100 text-sky-800', 'bg-violet-100 text-violet-800', 'bg-amber-100 text-amber-800', 'bg-emerald-100 text-emerald-800'];

export default function ClientManyChatSummary({ clientId, isAr, api = manychatSignalsApi }: { clientId: string; isAr: boolean; api?: ManyChatSignalsApi }) {
  const [data, setData] = useState<ClientManyChat | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'hidden' | 'error'>('loading');
  const [showAll, setShowAll] = useState(false);
  useEffect(() => {
    let live = true;
    setState('loading'); setData(null);
    api.client(clientId).then((d) => { if (live) { setData(d); setState('ready'); } })
      .catch((e: unknown) => { if (live) setState(/cannot see/i.test(e instanceof Error ? e.message : String(e)) ? 'hidden' : 'error'); });
    return () => { live = false; };
  }, [api, clientId]);

  if (state === 'hidden') return null;
  if (state === 'loading') return <div className="card p-4 text-sm text-charcoal/50 flex items-center gap-2"><Loader2 size={15} className="animate-spin" />{isAr ? 'جارٍ تحميل بيانات ManyChat…' : 'Loading ManyChat data…'}</div>;
  if (state === 'error' || !data) return <div className="card p-4 text-sm text-red-700" role="alert">{isAr ? 'تعذّر تحميل بيانات ManyChat.' : 'Could not load ManyChat data.'}</div>;
  if (!data.interest.length && !data.requests.length && !data.timeline.length) return null;

  const timeline = showAll ? data.timeline : data.timeline.slice(0, 8);
  return <section className="card p-4 space-y-4" aria-label={isAr ? 'ManyChat: الاهتمام والطلبات' : 'ManyChat: interest and requests'}>
    <h3 className="font-bold text-chocolate flex items-center gap-2 text-sm"><MessagesSquare size={16} className="text-copper" />{isAr ? 'من ManyChat' : 'From ManyChat'}</h3>

    {data.interest.length > 0 && <div>
      <p className="text-xs font-semibold text-charcoal/60 mb-2">{isAr ? 'الاهتمام بالمشاريع' : 'Project interest'}</p>
      <ul className="grid gap-2 sm:grid-cols-2">
        {data.interest.map((i, n) => <li key={i.project_id} className={`rounded-xl border p-3 ${n === 0 ? 'border-copper/50 bg-copper/5' : 'border-sand/50'}`}>
          <div className="flex items-center justify-between gap-2">
            <b className="text-sm text-charcoal/85">{i.project_name ?? '—'}</b>
            <span className={`text-[11px] font-bold rounded-full px-2 py-0.5 ${LEVEL_TONE[i.level]}`}>{i.level}/5 · {levelLabel(i.level, isAr)}</span>
          </div>
          <div className="text-xs text-charcoal/55 mt-1 space-y-0.5">
            {i.model && <div>{isAr ? 'النموذج: ' : 'Model: '}{i.model}</div>}
            {i.campaign && <div>{isAr ? 'الحملة: ' : 'Campaign: '}{i.campaign}</div>}
            {i.sales_requests > 0 && <div>{isAr ? `طلب المبيعات ${i.sales_requests} مرة` : `Asked for sales ${i.sales_requests}×`}</div>}
            <div>{isAr ? 'أول مرة ' : 'First '}{when(i.first_at, isAr)} · {isAr ? 'آخر مرة ' : 'last '}{when(i.last_at, isAr)}</div>
          </div>
        </li>)}
      </ul>
    </div>}

    {data.requests.length > 0 && <div>
      <p className="text-xs font-semibold text-charcoal/60 mb-2">{isAr ? 'طلبات موظف مبيعات' : 'Requests for a salesperson'}</p>
      <ul className="divide-y divide-sand/30 text-sm">{data.requests.map((r) => <RequestRow key={r.id} r={r} isAr={isAr} />)}</ul>
    </div>}

    {data.timeline.length > 0 && <div>
      <p className="text-xs font-semibold text-charcoal/60 mb-2">{isAr ? 'ما حدث في ManyChat' : 'What happened in ManyChat'}</p>
      <ol className="space-y-1 text-sm">
        {timeline.map((t, i) => <li key={`${t.at}-${i}`} className="flex gap-3"><time className="text-xs text-charcoal/45 w-28 shrink-0 tabular-nums" dateTime={t.at}>{when(t.at, isAr)}</time>
          <span className="text-charcoal/80">{timelineText(t, isAr)}</span></li>)}
      </ol>
      {data.timeline.length > 8 && <button type="button" className="mt-2 text-xs text-copper font-semibold inline-flex items-center gap-1" onClick={() => setShowAll(!showAll)}>
        {showAll ? <ChevronUp size={14} /> : <ChevronDown size={14} />}{showAll ? (isAr ? 'عرض أقل' : 'Show less') : (isAr ? `عرض الكل (${data.timeline.length})` : `Show all (${data.timeline.length})`)}</button>}
    </div>}
  </section>;
}

function RequestRow({ r, isAr }: { r: SalesRequest; isAr: boolean }) {
  const minutes = minutesBetween(r.requested_at, r.first_reply_at);
  const late = r.due_at ? (r.first_reply_at ? r.first_reply_at > r.due_at : new Date(r.due_at).getTime() < Date.now()) : false;
  const via = r.reply_via === 'manychat' ? 'ManyChat' : r.reply_via ? (isAr ? 'اتصال' : 'call') : '';
  return <li className="py-2 flex flex-wrap items-center justify-between gap-2">
    <span className="min-w-0">
      <b className="text-charcoal/80">{when(r.requested_at, isAr)}</b>
      {r.project_name && <span className="text-charcoal/60"> · {r.project_name}</span>}
      {r.repeats > 0 && <span className="text-xs text-charcoal/50"> · {isAr ? `كرر الطلب ${r.repeats}` : `asked again ${r.repeats}×`}</span>}
      <span className="block text-xs text-charcoal/55">
        {r.first_reply_at ? <>{isAr ? 'رد ' : 'Replied by '}{r.replier_label ?? (isAr ? 'شخص' : 'a person')}{via ? ` (${via})` : ''}{isAr ? ' بعد ' : ' after '}{minutes} {isAr ? 'دقيقة' : 'min'}</>
          : <>{isAr ? 'لم يُرد بعد' : 'Not answered yet'}{r.due_at ? <>{isAr ? ' · المهلة ' : ' · due '}{when(r.due_at, isAr)}</> : null}</>}
      </span>
    </span>
    <span className={`text-[11px] font-bold rounded-full px-2 py-0.5 ${late ? 'bg-red-100 text-red-700' : r.first_reply_at ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
      {late ? (isAr ? 'متأخر' : 'Late') : r.first_reply_at ? (isAr ? 'في الوقت' : 'On time') : (isAr ? 'بانتظار الرد' : 'Waiting')}</span>
  </li>;
}
