/**
 * A broadcast's "Follow-up" tab (docs/bot-call-tasks.md): everyone who did
 * something in the bot after the broadcast or has a call / WhatsApp reply task
 * from it — what they did (opened the location, registered, asked to book,
 * asked for Sales, a salesperson's call request), and each task with its
 * person, status, due time and result. The tasks themselves are worked in My Work.
 */
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, RefreshCw } from 'lucide-react';
import { getOutcome } from '@/lib/salesProcess/outcomes';
import { broadcastError, type BroadcastFollowUp as FollowUpData, type BroadcastsApi, type FollowUpRow, type FollowUpTask } from '@/lib/broadcasts/client';

const EVENT: Record<string, [string, string]> = {
  location: ['Opened the location', 'فتح الموقع'], register_interest: ['Registered interest', 'سجّل اهتمامه'],
  visit_request: ['Asked to book', 'طلب حجز موعد'], sales_request: ['Asked for Sales', 'طلب المبيعات'], call_request: ['Staff asked for a call', 'طلب اتصال من الموظف'],
};
const DONE = new Set(['completed', 'cancelled', 'skipped']);
const isOverdue = (t: FollowUpTask) => !DONE.has(t.status) && !!t.scheduled_at && new Date(t.scheduled_at).getTime() < Date.now();
const when = (iso: string | null, isAr: boolean) => (iso ? new Date(iso).toLocaleString(isAr ? 'ar-SA' : 'en-GB', {
  timeZone: 'Asia/Riyadh', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
const num = (n: number, isAr: boolean) => n.toLocaleString(isAr ? 'ar-SA' : 'en-US');

const FILTERS = [
  { key: 'all', en: 'Everyone', ar: 'الكل', test: (_r: FollowUpRow) => true },
  { key: 'open', en: 'Open tasks', ar: 'مهام مفتوحة', test: (r: FollowUpRow) => r.tasks.some((t) => !DONE.has(t.status)) },
  { key: 'late', en: 'Overdue', ar: 'متأخرة', test: (r: FollowUpRow) => r.tasks.some(isOverdue) },
  { key: 'done', en: 'Done', ar: 'تمت', test: (r: FollowUpRow) => r.tasks.length > 0 && r.tasks.every((t) => DONE.has(t.status)) },
  { key: 'none', en: 'No task', ar: 'بلا مهمة', test: (r: FollowUpRow) => r.tasks.length === 0 },
] as const;

function TaskChip({ t, isAr }: { t: FollowUpTask; isAr: boolean }) {
  const kind = t.type === 'sales_request' ? (isAr ? 'رد واتساب' : 'WhatsApp reply') : (isAr ? 'اتصال' : 'Call');
  const late = isOverdue(t);
  const [label, cls] = t.status === 'completed' ? [isAr ? 'تمت' : 'Done', 'bg-emerald-50 text-emerald-800 border-emerald-200']
    : DONE.has(t.status) ? [isAr ? 'ملغاة' : 'Cancelled', 'bg-sand/30 text-charcoal/60 border-sand']
      : late ? [isAr ? 'متأخرة' : 'Overdue', 'bg-red-50 text-red-700 border-red-200'] : [isAr ? 'مفتوحة' : 'Open', 'bg-copper/10 text-copper border-copper/30'];
  const outcome = t.result ? getOutcome(t.result) : undefined;
  return <Link to={`/model/followups/${t.id}`} className="flex flex-wrap items-center gap-1.5 text-xs hover:underline">
    <span className="font-semibold text-charcoal/80">{kind}</span>
    <span className={`rounded-full border px-2 py-0.5 font-bold ${cls}`}>{label}</span>
    {t.rep && <span className="text-charcoal/55">{t.rep}</span>}
    {!DONE.has(t.status) && t.scheduled_at && <span className="text-charcoal/50">{isAr ? 'موعدها' : 'due'} {when(t.scheduled_at, isAr)}</span>}
    {t.result && <span className="text-charcoal/70">· {outcome ? (isAr ? outcome.label_ar : outcome.label_en) : t.result}</span>}
  </Link>;
}

export default function BroadcastFollowUp({ id, api, isAr }: { id: string; api: BroadcastsApi; isAr: boolean }) {
  const [data, setData] = useState<FollowUpData | null>(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['key']>('all');
  const [stamp, setStamp] = useState(0);
  const t = (en: string, ar: string) => (isAr ? ar : en);
  useEffect(() => {
    let live = true; setError('');
    api.followup(id).then((d) => { if (live) setData(d); }, (e) => { if (live) setError(broadcastError(e, isAr)); });
    return () => { live = false; };
  }, [api, id, isAr, stamp]);
  const totals = useMemo(() => {
    const rows = data?.rows ?? [];
    const tasks = rows.flatMap((r) => r.tasks);
    const calls = tasks.filter((x) => x.type !== 'sales_request');
    return { people: rows.length, location: rows.filter((r) => r.location).length, calls: calls.length, replies: tasks.length - calls.length,
      open: tasks.filter((x) => !DONE.has(x.status)).length, late: tasks.filter(isOverdue).length, done: tasks.filter((x) => x.status === 'completed').length };
  }, [data]);
  if (error) return <p role="alert" className="text-sm text-red-700">{error}</p>;
  if (!data) return <p className="text-sm text-charcoal/60 flex items-center gap-2"><Loader2 size={15} className="animate-spin" />{t('Loading the follow-up…', 'جارٍ تحميل المتابعة…')}</p>;
  const test = FILTERS.find((f) => f.key === filter)!.test;
  const rows = data.rows.filter(test);
  const tiles: [string, string, number, string?][] = [
    ['Did something', 'تفاعلوا', totals.people], ['Opened the location', 'فتحوا الموقع', totals.location],
    ['Call tasks', 'مهام اتصال', totals.calls], ['WhatsApp reply tasks', 'مهام رد واتساب', totals.replies],
    ['Open', 'مفتوحة', totals.open], ['Overdue', 'متأخرة', totals.late, totals.late ? 'text-red-700' : undefined], ['Done', 'تمت', totals.done],
  ];
  return <div className="space-y-4">
    <section className="card p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-charcoal/70">{t('Tasks from this broadcast: who to call and who to answer, with their status. Work them in My Work.',
          'المهام الناتجة عن هذا البث: من يُتصل به ومن يُرد عليه، وحالتها. تُنجز من «عملي».')}</p>
        <button type="button" className="text-xs text-copper inline-flex items-center gap-1" onClick={() => setStamp((n) => n + 1)}><RefreshCw size={13} />{t('Refresh', 'تحديث')}</button>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">{tiles.map(([en, ar, n, cls]) =>
        <div key={en} className="rounded-xl border border-sand bg-white p-3">
          <p className="text-[11px] text-charcoal/60">{isAr ? ar : en}</p>
          <p className={`text-xl font-bold tabular-nums ${cls ?? 'text-chocolate'}`}>{num(n, isAr)}</p>
        </div>)}</div>
    </section>
    <section className="card p-5 space-y-3">
      <div className="flex flex-wrap gap-1.5">{FILTERS.map((f) => <button key={f.key} type="button" onClick={() => setFilter(f.key)}
        className={`rounded-full px-3 py-1 text-xs font-semibold border ${filter === f.key ? 'bg-chocolate text-white border-chocolate' : 'bg-white border-sand text-charcoal/70'}`}>
        {isAr ? f.ar : f.en} ({num(data.rows.filter(f.test).length, isAr)})</button>)}</div>
      <div className="overflow-x-auto"><table className="w-full text-sm">
        <thead><tr className="text-xs text-charcoal/55">{[t('Client', 'العميل'), t('What they did', 'ماذا فعل'), t('Tasks', 'المهام')].map((h) => <th key={h} className="text-start font-semibold py-1.5 px-2">{h}</th>)}</tr></thead>
        <tbody>{rows.slice(0, 500).map((r) => <tr key={r.contact_id} className="border-t border-sand/40 align-top">
          <td className="py-2 px-2">{r.client_id ? <Link className="text-copper hover:underline" to={`/model/clients/${r.client_id}`}>{r.name ?? '—'}</Link> : r.name ?? '—'}
            {r.phone && <span className="block text-[11px] text-charcoal/50 tabular-nums" dir="ltr">{r.phone}</span>}</td>
          <td className="py-2 px-2"><span className="flex flex-wrap gap-1">{r.events.map((e, i) =>
            <span key={i} className="text-[11px] rounded-full bg-cream border border-sand px-2 py-0.5">{EVENT[e.event]?.[isAr ? 1 : 0] ?? e.event} · {when(e.at, isAr)}</span>)}
            {!r.events.length && <span className="text-[11px] text-charcoal/45">—</span>}</span></td>
          <td className="py-2 px-2 space-y-1">{r.tasks.length ? r.tasks.map((x) => <TaskChip key={x.id} t={x} isAr={isAr} />) : <span className="text-xs text-charcoal/45">{t('No task', 'بلا مهمة')}</span>}</td>
        </tr>)}</tbody>
      </table></div>
      {rows.length > 500 && <p className="text-xs text-charcoal/50">{t(`Showing 500 of ${rows.length}.`, `يظهر 500 من ${rows.length}.`)}</p>}
      {!rows.length && <p className="text-sm text-charcoal/50">{t('No one here.', 'لا أحد هنا.')}</p>}
    </section>
  </div>;
}
