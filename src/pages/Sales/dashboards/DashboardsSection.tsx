/**
 * Dashboards each manager builds (docs/sales/dashboard-builder.md). Pick a
 * group of clients, a period, what to measure and a breakdown; every number
 * opens the clients behind it, and every client opens their timeline.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Copy, LayoutDashboard, Loader2, Pencil, Plus, RefreshCw, Share2, Star, Trash2, X } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import {
  dashboardsApi, type Breakdown, type CardResult, type CardSpec, type Dashboard, type DashboardOptions, type DashboardsApi,
  DRILL_PAGE_SIZE, STALE, type DrillClient, type Ticket, type DrillPage, type GroupKind, type ReportTap, type Measure, type TimelineEvent, type View,
} from '@/lib/dashboards/client';
import { BREAKDOWNS, BREAKDOWNS_FOR, GROUPS, MEASURES, VIEWS, VIEWS_FOR, fieldLabel, groupLabel, groupMembersLabel, kindLabel, sinceLabel, outcomeLabel, resultLabel, rowLabel, tapLabel, taskTypeLabel } from '@/lib/dashboards/labels';
import { STANDARD_DASHBOARDS, copyCards } from '@/lib/dashboards/templates';
import ClientPagination from '@/pages/Clients/components/ClientPagination';

const num = (n: number, isAr: boolean) => n.toLocaleString(isAr ? 'ar-SA' : 'en-US');
const when = (iso: string | null | undefined, isAr: boolean) => (iso ? new Date(iso).toLocaleString(isAr ? 'ar-SA' : 'en-GB', {
  timeZone: 'Asia/Riyadh', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
const err = (e: unknown) => (e instanceof Error ? e.message : String(e));

function useT() {
  const isAr = useAppStore((s) => s.language) === 'ar';
  return { isAr, t: (en: string, ar: string) => (isAr ? ar : en) };
}

// ------------------------------------------------------------------ timeline
function describe(e: TimelineEvent, isAr: boolean): string {
  const d = e.detail as Record<string, string | number | boolean | null>;
  switch (e.kind) {
    case 'whatsapp_in': case 'whatsapp_out': case 'whatsapp_staff': return String(d.text ?? d.template ?? '');
    case 'bot_signal': return [d.label, d.campaign].filter(Boolean).join(' · ');
    case 'broadcast': return String(d.label ?? '');
    case 'call_in': case 'call_out': return `${d.connected ? (isAr ? 'متصل' : 'Connected') : (isAr ? 'لم يتصل' : 'Not connected')}${d.seconds ? ` · ${Math.round(Number(d.seconds))}s` : ''}`;
    case 'task_created': case 'task_cancelled': case 'task_assigned': return `${taskTypeLabel(String(d.type ?? ''), isAr)}${d.reason ? ` · ${d.reason}` : ''}`;
    case 'task_done': return `${taskTypeLabel(String(d.type ?? ''), isAr)} · ${resultLabel(String(d.result ?? '—'), isAr)}`;
    case 'appointment': return `${d.date ? when(String(d.date), isAr) : ''} ${d.status ?? ''}`;
    case 'visit': case 'reservation': return String(d.result ?? d.status ?? '');
    case 'change': return `${fieldLabel(String(d.field), isAr)}: ${JSON.stringify(d.before ?? '—')} → ${JSON.stringify(d.after ?? '—')}`;
    default: return '';
  }
}

export function ClientTimeline({ clientId, name, api, onClose }: { clientId: string; name: string | null; api: DashboardsApi; onClose: () => void }) {
  const { isAr, t } = useT();
  const navigate = useNavigate();
  const [events, setEvents] = useState<TimelineEvent[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { let live = true; api.timeline(clientId).then((e) => { if (live) setEvents(e); }, (e) => { if (live) setError(err(e)); }); return () => { live = false; }; }, [api, clientId]);
  return <section className="card p-4 space-y-3" aria-label={t('Client timeline', 'سجل العميل')}>
    <div className="flex items-center justify-between gap-2">
      <h4 className="font-bold text-chocolate">{name ?? '—'} · {t('Timeline', 'السجل')}</h4>
      <span className="flex items-center gap-3 text-xs">
        <button type="button" className="text-copper hover:underline" onClick={() => navigate(`/model/clients/${clientId}`)}>{t('Open client', 'فتح العميل')}</button>
        <button type="button" aria-label={t('Close', 'إغلاق')} onClick={onClose}><X size={16} /></button>
      </span>
    </div>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {!events && !error && <p className="text-sm text-charcoal/60 flex items-center gap-2"><Loader2 size={14} className="animate-spin" />{t('Loading…', 'جارٍ التحميل…')}</p>}
    {events && <ol className="space-y-1.5 max-h-[28rem] overflow-y-auto text-sm">{events.map((e, i) => <li key={`${e.source_id}-${e.kind}-${i}`} className="grid grid-cols-[7.5rem_1fr] gap-2 border-b border-sand/40 pb-1.5">
      <span className="text-[11px] text-charcoal/55 tabular-nums">{when(e.at, isAr)}</span>
      <span><b className="font-semibold">{kindLabel(e.kind, isAr)}</b>{e.by ? <span className="text-charcoal/60"> · {e.by}</span> : null}
        <span className="block text-xs text-charcoal/70 break-words">{describe(e, isAr)}</span></span>
    </li>)}{!events.length && <li className="text-charcoal/50">{t('Nothing recorded yet.', 'لا شيء مسجّل بعد.')}</li>}</ol>}
  </section>;
}

// ------------------------------------------------------------------ card
function Bars({ rows, labelOf, onPick, ofTotal }: { rows: CardResult['rows']; labelOf: (k: string, l: string | null) => string; onPick: (k: string) => void; ofTotal?: number }) {
  const { isAr } = useT();
  const max = Math.max(1, ...rows.map((r) => r.value));
  return <div className="space-y-1">{rows.map((r) => <button key={r.key} type="button" onClick={() => onPick(r.key)} className="w-full grid grid-cols-[minmax(0,10rem)_1fr_auto] items-center gap-2 text-start text-sm hover:bg-cream rounded-lg px-1">
    <span className="truncate" title={labelOf(r.key, r.label)}>{labelOf(r.key, r.label)}</span>
    <span className="h-2.5 rounded-full bg-sand/40 overflow-hidden"><span className="block h-full bg-copper" style={{ width: `${Math.round((r.value / max) * 100)}%` }} /></span>
    <span className="tabular-nums text-xs font-semibold">{num(r.value, isAr)}{ofTotal ? <span className="text-charcoal/45 font-normal"> · {Math.round((r.value / Math.max(1, ofTotal)) * 100)}%</span> : r.clients !== r.value ? <span className="text-charcoal/45 font-normal"> · {num(r.clients, isAr)}</span> : null}</span>
  </button>)}</div>;
}

function Trend({ rows, onPick }: { rows: CardResult['rows']; onPick: (k: string) => void }) {
  const { isAr } = useT();
  const sorted = [...rows].sort((a, b) => a.key.localeCompare(b.key));
  const max = Math.max(1, ...sorted.map((r) => r.value));
  return <div className="flex items-end gap-1 h-36 overflow-x-auto pt-4">{sorted.map((r) => <button key={r.key} type="button" onClick={() => onPick(r.key)} className="flex flex-col items-center gap-1 min-w-9 group" title={`${r.key}: ${r.value}`}>
    <span className="text-[10px] tabular-nums text-charcoal/60">{num(r.value, isAr)}</span>
    <span className="w-6 rounded-t bg-copper group-hover:bg-chocolate" style={{ height: `${Math.max(4, Math.round((r.value / max) * 96))}px` }} />
    <span className="text-[10px] text-charcoal/50" dir="ltr">{r.key.slice(5)}</span>
  </button>)}</div>;
}

function Journey({ rows, total, onPick }: { rows: CardResult['rows']; total: number; onPick: (k: string) => void }) {
  const { isAr, t } = useT();
  const byType = new Map<string, CardResult['rows']>();
  rows.forEach((r) => { const type = r.key.split('|')[0] ?? ''; byType.set(type, [...(byType.get(type) ?? []), r]); });
  const types = [...byType.entries()].map(([type, rs]) => ({ type, rs: rs.sort((a, b) => b.value - a.value), clients: Math.max(...rs.map((r) => r.clients)) }))
    .sort((a, b) => (a.type === 'none' ? 1 : b.type === 'none' ? -1 : b.rs.reduce((n, r) => n + r.value, 0) - a.rs.reduce((n, r) => n + r.value, 0)));
  return <div className="space-y-3 text-sm">
    <p className="text-xs text-charcoal/60">{t(`${num(total, isAr)} clients → the tasks created for them → what happened to those tasks. A client can be on several branches.`,
      `${num(total, isAr)} عميل ← المهام التي أنشئت لهم ← ماذا حدث لها. قد يظهر العميل في أكثر من فرع.`)}</p>
    {types.map(({ type, rs }) => <div key={type} className="grid sm:grid-cols-[12rem_1fr] gap-2 items-start">
      <div className={`rounded-xl px-3 py-2 ${type === 'none' ? 'bg-sand/30 text-charcoal/70' : 'bg-copper/10 text-chocolate'}`}>
        <b className="block">{type === 'none' ? t('No task', 'بدون مهمة') : taskTypeLabel(type, isAr)}</b>
        <span className="text-xs">{num(rs.reduce((n, r) => n + r.value, 0), isAr)} {type === 'none' ? t('clients', 'عميل') : t('tasks', 'مهمة')}</span>
      </div>
      {type !== 'none' && <div className="space-y-1">{rs.map((r) => <button key={r.key} type="button" onClick={() => onPick(r.key)} className="w-full flex justify-between gap-2 rounded-lg border border-sand px-2 py-1 hover:bg-cream text-start">
        <span>{rowLabel({ measure: 'journey', breakdown: 'none' }, r.key, null, isAr).split(' → ')[1]}</span>
        <span className="tabular-nums text-xs font-semibold">{num(r.value, isAr)} <span className="font-normal text-charcoal/50">· {num(r.clients, isAr)} {t('clients', 'عميل')}</span></span>
      </button>)}</div>}
      {type === 'none' && <button type="button" className="text-xs text-copper hover:underline text-start" onClick={() => rs[0] && onPick(rs[0].key)}>{t('Show these clients', 'عرض هؤلاء العملاء')}</button>}
    </div>)}
  </div>;
}

/** A report's summary: what the group tapped, who got a task, and how the tasks ended. Each line opens its clients. */
function ReportSummary({ rows, total, active, labelOf, onPick }: { rows: CardResult['rows']; total: number; active: string | null; labelOf: (k: string, l: string | null) => string; onPick: (k: string) => void }) {
  const { isAr, t } = useT();
  const of = (pred: (k: string) => boolean) => rows.filter((r) => pred(r.key)).sort((a, b) => b.clients - a.clients);
  const asClients = (rs: CardResult['rows']) => rs.map((r) => ({ ...r, value: r.clients }));
  const taps = [...of((k) => k.startsWith('tap:') && k !== 'tap:none'), ...of((k) => k === 'tap:none')];
  const tasks = ['task:yes', 'tapped_no_task', 'task:none'].flatMap((k) => rows.filter((r) => r.key === k));
  const outcomes = of((k) => k.startsWith('out:')).sort((a, b) => b.value - a.value);
  const block = (title: string, hint: string, body: JSX.Element) => <div className="rounded-xl border border-sand p-3 space-y-2">
    <div><b className="text-sm text-chocolate">{title}</b><p className="text-[11px] text-charcoal/55">{hint}</p></div>{body}</div>;
  return <div className="space-y-3">
    <button type="button" onClick={() => onPick('0_all')} className={`rounded-xl px-3 py-2 text-start ${active === '0_all' ? 'bg-chocolate text-white' : 'bg-copper/10 text-chocolate hover:bg-copper/20'}`}>
      <span className="text-2xl font-bold tabular-nums">{num(total, isAr)}</span> <span className="text-sm">{t('clients in the group', 'عميل في المجموعة')}</span></button>
    <div className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
      {block(t('What they tapped', 'ماذا ضغطوا'), t('Bot buttons after joining the group · clients', 'أزرار البوت بعد دخول المجموعة · عملاء'),
        taps.length ? <Bars rows={asClients(taps)} labelOf={labelOf} onPick={onPick} ofTotal={total} /> : <p className="text-xs text-charcoal/50">{t('No taps.', 'لا ضغطات.')}</p>)}
      {block(t('What happened in the app', 'ماذا حدث في التطبيق'), t('Tasks created for them since · clients', 'المهام التي أنشئت لهم منذ ذلك · عملاء'),
        <Bars rows={asClients(tasks)} labelOf={labelOf} onPick={onPick} ofTotal={total} />)}
      {block(t('How the tasks ended', 'نتائج المهام'), t('Tasks · clients', 'مهام · عملاء'),
        outcomes.length ? <Bars rows={outcomes} labelOf={labelOf} onPick={onPick} /> : <p className="text-xs text-charcoal/50">{t('No tasks yet.', 'لا مهام بعد.')}</p>)}
    </div>
  </div>;
}

/** A client's taps as chips, repeats folded into ×n; hover shows the exact ManyChat label and when. */
function TapChips({ taps }: { taps: ReportTap[] }) {
  const { isAr } = useT();
  const folded: { tap: ReportTap; n: number }[] = [];
  for (const tap of taps) { const last = folded[folded.length - 1]; if (last && last.tap.tap === tap.tap) last.n += 1; else folded.push({ tap, n: 1 }); }
  if (!folded.length) return <span className="text-charcoal/40">—</span>;
  return <span className="flex flex-wrap gap-1">{folded.map(({ tap, n }, i) => <span key={`${tap.at}-${i}`} title={`${tap.label ?? ''} · ${when(tap.at, isAr)}`}
    className="rounded-full bg-copper/10 text-chocolate px-2 py-0.5 text-[11px] whitespace-nowrap">{tapLabel(tap.tap, isAr)}{n > 1 ? ` ×${n}` : ''}</span>)}</span>;
}

const outcomeTone = (o: string) => (o === 'overdue' ? 'text-red-700' : o === 'cancelled' ? 'text-charcoal/50' : o === 'open' ? 'text-amber-700' : 'text-emerald-700');

function CardView({ card, api, editable, onEdit, onRemove, onDuplicate }: { card: CardSpec; api: DashboardsApi; editable: boolean; onEdit: () => void; onRemove: () => void; onDuplicate: () => void }) {
  const { isAr, t } = useT();
  const [res, setRes] = useState<CardResult | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [drill, setDrill] = useState<{ key: string; page: number; data: DrillPage | null } | null>(null);
  const [timeline, setTimeline] = useState<DrillClient | null>(null);
  const load = useCallback((ticket: Ticket = { cancelled: false }) => {
    setLoading(true); setError('');
    api.card(card, ticket).then((r) => { if (!ticket.cancelled) setRes(r); }, (e) => { if (!ticket.cancelled && err(e) !== STALE) setError(err(e)); })
      .finally(() => { if (!ticket.cancelled) setLoading(false); });
  }, [api, card]);
  useEffect(() => { const ticket = { cancelled: false }; load(ticket); return () => { ticket.cancelled = true; }; }, [load]);
  const drillSeq = useRef(0);
  const openDrill = (key: string, page: number) => {
    const seq = ++drillSeq.current;
    setDrill((d) => ({ key, page, data: d?.key === key ? d.data : null }));
    api.drill(card, key, page, res ? { from: res.from, to: res.to } : undefined)
      .then((data) => { if (seq === drillSeq.current) setDrill({ key, page, data }); }, (e) => setError(err(e)));
  };
  const pickKey = (key: string) => { setTimeline(null); openDrill(key, 1); };
  const isReport = card.measure === 'report';
  const since = sinceLabel(card.group, isAr);
  // "How many" only when it differs between clients (a funnel or group row is always 1)
  const showCount = !!drill?.data?.clients.some((c) => c.n > 1);
  useEffect(() => { if (res && card.measure === 'report') pickKey('0_all'); }, [res]); // eslint-disable-line react-hooks/exhaustive-deps
  const label = (k: string, l: string | null) => (card.measure === 'funnel' && k === '1_in_group' ? groupMembersLabel(card.group, isAr) : rowLabel(card, k, l, isAr));
  const first = res?.rows.find((r) => r.key === '1_in_group')?.value ?? res?.clients ?? 0;
  return <section className={`card p-4 space-y-3 ${isReport ? 'lg:col-span-2' : ''}`}>
    <div className="flex items-start justify-between gap-2">
      <div><h4 className="font-bold text-chocolate">{card.title || t('Untitled card', 'بطاقة بدون عنوان')}</h4>
        <p className="text-[11px] text-charcoal/55">{groupLabel(card.group, isAr)} · {isAr ? MEASURES[card.measure][1] : MEASURES[card.measure][0]}
          {res ? ` · ${num(res.clients, isAr)} ${t('clients', 'عميل')} · ${when(res.from, isAr)} – ${when(res.to, isAr)}` : ''}</p></div>
      <span className="flex items-center gap-2 text-charcoal/55">
        <button type="button" aria-label={t('Refresh', 'تحديث')} onClick={() => load()}><RefreshCw size={14} className={loading ? 'animate-spin' : ''} /></button>
        <button type="button" aria-label={t('Duplicate', 'نسخ')} onClick={onDuplicate}><Copy size={14} /></button>
        {editable && <><button type="button" aria-label={t('Edit', 'تعديل')} onClick={onEdit}><Pencil size={14} /></button>
          <button type="button" aria-label={t('Remove', 'حذف')} onClick={onRemove}><Trash2 size={14} /></button></>}
      </span>
    </div>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {!res && !error && <p className="text-sm text-charcoal/60 flex items-center gap-2"><Loader2 size={14} className="animate-spin" />{t('Counting…', 'جارٍ الحساب…')}</p>}
    {res && (card.view === 'report' || isReport ? <ReportSummary rows={res.rows} total={res.clients} active={drill?.key ?? null} labelOf={label} onPick={pickKey} />
      : card.view === 'number'
      ? <button type="button" className="text-start" onClick={() => pickKey(res.rows[0]?.key ?? 'all')}><span className="text-3xl font-bold text-chocolate tabular-nums">{num(card.measure === 'clients' ? res.clients : res.rows.reduce((n, r) => n + r.value, 0), isAr)}</span></button>
      : card.view === 'trend' ? <Trend rows={res.rows} onPick={pickKey} />
      : card.view === 'journey' ? <Journey rows={res.rows} total={res.clients} onPick={pickKey} />
      : card.view === 'funnel' ? <Bars rows={res.rows} labelOf={label} onPick={pickKey} ofTotal={first} />
      : card.view === 'table' ? <table className="w-full text-sm"><tbody>{res.rows.map((r) => <tr key={r.key} className="border-t border-sand/40 hover:bg-cream cursor-pointer" onClick={() => pickKey(r.key)}>
          <td className="py-1 px-1">{label(r.key, r.label)}</td><td className="py-1 px-1 tabular-nums text-end">{num(r.value, isAr)}</td><td className="py-1 px-1 tabular-nums text-end text-charcoal/55">{num(r.clients, isAr)} {t('clients', 'عميل')}</td></tr>)}</tbody></table>
      : <Bars rows={res.rows} labelOf={label} onPick={pickKey} />)}
    {res && !res.rows.length && <p className="text-sm text-charcoal/50">{(card.group.kind === 'broadcasts' && !card.group.in_period && !card.group.broadcast_ids?.length) || (card.group.kind === 'campaigns' && !card.group.in_period && !card.group.campaigns?.length)
      ? t('Edit the card to choose which broadcasts or campaigns.', 'عدّل البطاقة لاختيار البث أو الحملات.') : t('Nothing in this period.', 'لا شيء في هذه الفترة.')}</p>}
    {drill && <div className="rounded-xl border border-sand p-3 space-y-2">
      <div className="flex items-center justify-between text-xs"><b>{label(drill.key, res?.rows.find((r) => r.key === drill.key)?.label ?? null)}</b>
        {isReport ? (drill.key !== '0_all' && <button type="button" className="text-copper hover:underline" onClick={() => pickKey('0_all')}>{t('Show everyone', 'عرض الجميع')}</button>)
          : <button type="button" aria-label={t('Close', 'إغلاق')} onClick={() => setDrill(null)}><X size={14} /></button>}</div>
      {!drill.data ? <Loader2 size={14} className="animate-spin" /> : <div className={`overflow-x-auto space-y-2 ${drill.page !== Math.floor(drill.data.offset / DRILL_PAGE_SIZE) + 1 ? 'opacity-60' : ''}`}><table className="w-full text-sm">
        {isReport ? <>
        <thead><tr className="text-xs text-charcoal/55">{[t('Client', 'العميل'), t('What they tapped', 'ماذا ضغط'), t('Tasks and results', 'المهام ونتائجها')].map((h) => <th key={h} className="text-start font-semibold py-1 px-1">{h}</th>)}</tr></thead>
        <tbody>{drill.data.clients.map((c) => <tr key={c.client_id} className="border-t border-sand/40 align-top">
          <td className="py-1.5 px-1 min-w-[9rem]"><button type="button" className="text-copper hover:underline text-start" onClick={() => setTimeline(c)}>{c.name ?? '—'}</button>
            <span className="block text-[11px] text-charcoal/55">{c.stage ?? '—'}{c.owner ? ` · ${c.owner}` : ''}{since && c.since ? ` · ${since}: ${when(c.since, isAr)}` : ''}</span></td>
          <td className="py-1.5 px-1 min-w-[10rem]"><TapChips taps={c.taps ?? []} /></td>
          <td className="py-1.5 px-1 min-w-[12rem] text-xs">{c.tasks?.length ? <ul className="space-y-1">{c.tasks.map((x) => <li key={x.id}>
            <b className="font-semibold">{taskTypeLabel(x.type, isAr)}</b> → <span className={outcomeTone(x.outcome)}>{outcomeLabel(x.outcome, isAr)}</span>
            <span className="block text-[11px] text-charcoal/50">{x.rep ?? t('Unassigned', 'غير مسندة')} · {when(x.at, isAr)}</span></li>)}</ul>
            : <span className="text-charcoal/40">{t('No task', 'بدون مهمة')}</span>}</td>
        </tr>)}</tbody></> : <>
        <thead><tr className="text-xs text-charcoal/55">{[t('Client', 'العميل'), t('Stage', 'المرحلة'), t('Owner', 'المسؤول'), since, showCount ? t('How many', 'كم مرة') : null].filter(Boolean).map((h) => <th key={h} className="text-start font-semibold py-1 px-1">{h}</th>)}</tr></thead>
        <tbody>{drill.data.clients.map((c) => <tr key={c.client_id} className="border-t border-sand/40">
          <td className="py-1 px-1"><button type="button" className="text-copper hover:underline text-start" onClick={() => setTimeline(c)}>{c.name ?? '—'}</button></td>
          <td className="py-1 px-1 text-xs">{c.stage ?? '—'}{c.status ? <span className="text-charcoal/50"> · {c.status}</span> : null}</td>
          <td className="py-1 px-1 text-xs">{c.owner ?? '—'}</td>{since && <td className="py-1 px-1 text-xs">{when(c.since, isAr)}</td>}{showCount && <td className="py-1 px-1 text-xs tabular-nums">{num(c.n, isAr)}</td>}
        </tr>)}</tbody></>}</table>
        {!drill.data.total && <p className="text-xs text-charcoal/50">{t('No clients.', 'لا عملاء.')}</p>}
        {drill.data.total > DRILL_PAGE_SIZE && (() => {
          const total = drill.data.total, pageCount = Math.ceil(total / DRILL_PAGE_SIZE), page = drill.page;
          return <ClientPagination page={page} pageSize={DRILL_PAGE_SIZE} pageCount={pageCount} total={total}
            start={(page - 1) * DRILL_PAGE_SIZE + 1} end={Math.min(page * DRILL_PAGE_SIZE, total)} isAr={isAr} hidePageSize
            label={t('Client pages', 'صفحات العملاء')} onPageSizeChange={() => undefined}
            onPageChange={(p) => { if (Number.isFinite(p)) openDrill(drill.key, Math.min(Math.max(Math.trunc(p), 1), pageCount)); }} />;
        })()}</div>}
    </div>}
    {timeline && <ClientTimeline clientId={timeline.client_id} name={timeline.name} api={api} onClose={() => setTimeline(null)} />}
  </section>;
}

// ------------------------------------------------------------------ editor
function CardEditor({ initial, options, onSave, onCancel }: { initial: CardSpec; options: DashboardOptions | null; onSave: (c: CardSpec) => void; onCancel: () => void }) {
  const { isAr, t } = useT();
  const [c, setC] = useState<CardSpec>(initial);
  const set = (patch: Partial<CardSpec>) => setC((x) => ({ ...x, ...patch }));
  const setMeasure = (m: Measure) => set({ measure: m, breakdown: BREAKDOWNS_FOR[m][0], view: VIEWS_FOR[m][0] });
  const toggle = (list: string[] | undefined, v: string) => (list?.includes(v) ? list.filter((x) => x !== v) : [...(list ?? []), v]);
  const chip = (on: boolean) => `rounded-full px-3 py-1 text-xs border ${on ? 'bg-chocolate text-white border-chocolate' : 'bg-white border-sand'}`;
  const pair = (p: [string, string]) => (isAr ? p[1] : p[0]);
  const valid = c.title.trim() && (c.group.kind !== 'broadcasts' || c.group.in_period || c.group.broadcast_ids?.length) && (c.group.kind !== 'campaigns' || c.group.in_period || c.group.campaigns?.length);
  const followPeriod = (on: boolean) => set({ group: { ...c.group, in_period: on || undefined } });
  return <section className="card p-4 space-y-4 border-2 border-copper/30">
    <label className="grid gap-1 text-xs font-semibold text-charcoal/70">{t('Card title', 'عنوان البطاقة')}
      <input className="form-input" maxLength={80} value={c.title} onChange={(e) => set({ title: e.target.value })} placeholder={t('What happened to last week’s new clients', 'ماذا حدث للعملاء الجدد الأسبوع الماضي')} /></label>
    <fieldset className="space-y-2"><legend className="text-xs font-semibold text-charcoal/70">{t('1. Which clients', '١. أي عملاء')}</legend>
      <div className="flex flex-wrap gap-1.5">{(Object.keys(GROUPS) as GroupKind[]).map((k) => <button key={k} type="button" className={chip(c.group.kind === k)} onClick={() => set({ group: { ...c.group, kind: k } })}>{pair(GROUPS[k])}</button>)}</div>
      {c.group.kind === 'new_arrivals' && <div className="flex flex-wrap gap-1.5 text-xs">{(['any', 'whatsapp', 'call', 'created'] as const).map((ch) => <button key={ch} type="button" className={chip((c.group.channel ?? 'any') === ch)}
        onClick={() => set({ group: { ...c.group, channel: ch } })}>{{ any: t('Any first contact', 'أي تواصل أول'), whatsapp: t('First WhatsApp', 'أول واتساب'), call: t('First call', 'أول اتصال'), created: t('Added in the app', 'أضيف في النظام') }[ch]}</button>)}</div>}
      {c.group.kind === 'all' && <div className="flex flex-wrap gap-1.5 text-xs">
        <button type="button" className={chip(!c.group.active)} onClick={() => set({ group: { ...c.group, active: undefined } })}>{t('Everyone', 'الجميع')}</button>
        <button type="button" className={chip(!!c.group.active)} onClick={() => set({ group: { ...c.group, active: true } })}>{t('Only clients active in the period', 'النشطون في الفترة فقط')}</button></div>}
      {(c.group.kind === 'broadcasts' || c.group.kind === 'campaigns') && <div className="flex flex-wrap gap-1.5 text-xs">
        <button type="button" className={chip(!!c.group.in_period)} onClick={() => followPeriod(true)}>{c.group.kind === 'broadcasts' ? t('Every broadcast in the period', 'كل بث في الفترة') : t('Every campaign in the period', 'كل حملة في الفترة')}</button>
        <button type="button" className={chip(!c.group.in_period)} onClick={() => followPeriod(false)}>{t('Choose…', 'اختيار…')}</button></div>}
      {c.group.kind === 'broadcasts' && !c.group.in_period && <div className="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto">{(options?.broadcasts ?? []).map((b) => <button key={b.id} type="button" className={chip(!!c.group.broadcast_ids?.includes(b.id))}
        onClick={() => set({ group: { ...c.group, broadcast_ids: toggle(c.group.broadcast_ids, b.id) } })}><span dir="ltr">{b.tag}</span></button>)}</div>}
      {c.group.kind === 'campaigns' && !c.group.in_period && <div className="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto">{(options?.campaigns ?? []).map((x) => <button key={x.name} type="button" className={chip(!!c.group.campaigns?.includes(x.name))}
        onClick={() => set({ group: { ...c.group, campaigns: toggle(c.group.campaigns, x.name) } })}>{x.name} <span className="opacity-60">({num(x.clients, isAr)})</span></button>)}</div>}
      {!!options?.owners.length && <details className="text-xs"><summary className="cursor-pointer text-charcoal/60">{t('Only clients owned by…', 'فقط عملاء…')}{c.filters?.owners?.length ? ` (${c.filters.owners.length})` : ''}</summary>
        <div className="flex flex-wrap gap-1.5 mt-1">{options.owners.map((o) => <button key={o.id} type="button" className={chip(!!c.filters?.owners?.includes(o.id))}
          onClick={() => set({ filters: { ...c.filters, owners: toggle(c.filters?.owners, o.id) } })}>{o.name}</button>)}</div></details>}
    </fieldset>
    <fieldset className="space-y-2"><legend className="text-xs font-semibold text-charcoal/70">{t('2. When', '٢. متى')}</legend>
      <div className="flex flex-wrap items-center gap-1.5">{(['7d', '30d', '90d', 'custom'] as const).map((p) => <button key={p} type="button" className={chip(c.period.preset === p)} onClick={() => set({ period: { ...c.period, preset: p } })}>
        {{ '7d': t('Last 7 days', 'آخر ٧ أيام'), '30d': t('Last 30 days', 'آخر ٣٠ يوماً'), '90d': t('Last 90 days', 'آخر ٩٠ يوماً'), custom: t('Dates…', 'تواريخ…') }[p]}</button>)}
        {c.period.preset === 'custom' && <><input type="date" className="form-input w-auto" value={c.period.from?.slice(0, 10) ?? ''} onChange={(e) => set({ period: { ...c.period, from: e.target.value ? `${e.target.value}T00:00:00+03:00` : undefined } })} />
          <input type="date" className="form-input w-auto" value={c.period.to?.slice(0, 10) ?? ''} onChange={(e) => set({ period: { ...c.period, to: e.target.value ? `${e.target.value}T23:59:59+03:00` : undefined } })} /></>}
      </div>
      <p className="text-[11px] text-charcoal/55">{c.group.kind === 'all' ? t('Activity in this period.', 'النشاط في هذه الفترة.')
        : t('Clients who joined the group in this period; their activity counts from the moment each one joined.', 'العملاء الذين انضموا للمجموعة في هذه الفترة؛ ويُحسب نشاط كل عميل من لحظة انضمامه.')}</p>
    </fieldset>
    <fieldset className="space-y-2"><legend className="text-xs font-semibold text-charcoal/70">{t('3. What to see', '٣. ماذا تريد أن ترى')}</legend>
      <div className="flex flex-wrap gap-1.5">{(Object.keys(MEASURES) as Measure[]).map((m) => <button key={m} type="button" className={chip(c.measure === m)} onClick={() => setMeasure(m)}>{pair(MEASURES[m])}</button>)}</div>
      {BREAKDOWNS_FOR[c.measure].length > 1 && <div className="flex flex-wrap items-center gap-1.5 text-xs"><span className="text-charcoal/60">{t('By', 'حسب')}</span>
        {BREAKDOWNS_FOR[c.measure].map((b: Breakdown) => <button key={b} type="button" className={chip(c.breakdown === b)} onClick={() => set({ breakdown: b })}>{pair(BREAKDOWNS[b])}</button>)}</div>}
      {VIEWS_FOR[c.measure].length > 1 && <div className="flex flex-wrap items-center gap-1.5 text-xs"><span className="text-charcoal/60">{t('Show as', 'اعرض كـ')}</span>
        {VIEWS_FOR[c.measure].map((v: View) => <button key={v} type="button" className={chip(c.view === v)} onClick={() => set({ view: v })}>{pair(VIEWS[v])}</button>)}</div>}
    </fieldset>
    <div className="flex gap-2">
      <button type="button" disabled={!valid} className="rounded-xl px-4 py-2 bg-copper text-white font-semibold text-sm disabled:opacity-50" onClick={() => onSave({ ...c, title: c.title.trim() })}>{t('Save card', 'حفظ البطاقة')}</button>
      <button type="button" className="rounded-xl px-3 py-2 border border-sand text-sm" onClick={onCancel}>{t('Cancel', 'إلغاء')}</button>
      {!valid && <span className="text-xs text-charcoal/55 self-center">{t('Add a title, and pick at least one broadcast or campaign.', 'أضف عنواناً واختر بثاً أو حملة واحدة على الأقل.')}</span>}
    </div>
  </section>;
}

// ------------------------------------------------------------------ dashboard
const newCard = (): CardSpec => ({ id: crypto.randomUUID(), title: '', group: { kind: 'all' }, period: { preset: '7d' }, measure: 'tasks', breakdown: 'status', view: 'bars' });

function DashboardView({ dash, api, options, onChange, onDelete, onBack, onCopy }: { dash: Dashboard; api: DashboardsApi; options: DashboardOptions | null; onChange: (d: Dashboard) => void; onDelete: () => void; onBack: () => void; onCopy: () => void }) {
  const { isAr, t } = useT();
  const [editing, setEditing] = useState<CardSpec | null>(null);
  const [name, setName] = useState(dash.name);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const save = async (patch: Partial<Dashboard>) => {
    const next = { ...dash, ...patch };
    onChange(next);
    if (!next.mine) return;
    setSaving(true); setError('');
    try { await api.save(next); } catch (e) { setError(err(e)); } finally { setSaving(false); }
  };
  const putCard = (c: CardSpec) => { const exists = dash.cards.some((x) => x.id === c.id); void save({ cards: exists ? dash.cards.map((x) => (x.id === c.id ? c : x)) : [...dash.cards, c] }); setEditing(null); };
  const Back = isAr ? ArrowRight : ArrowLeft;
  return <div className="space-y-4">
    <button type="button" className="text-sm text-copper inline-flex items-center gap-1" onClick={onBack}><Back size={14} />{t('All dashboards', 'كل اللوحات')}</button>
    <div className="flex flex-wrap items-center gap-3">
      {dash.mine ? <input className="form-input text-lg font-bold max-w-md" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} onBlur={() => name.trim() && name !== dash.name && void save({ name: name.trim() })} />
        : <h3 className="text-lg font-bold text-chocolate">{dash.name}{dash.owner ? <span className="text-xs font-normal text-charcoal/55"> · {dash.owner}</span> : null}</h3>}
      {!dash.mine && <button type="button" className="rounded-xl px-3 py-1.5 border border-copper/40 text-copper font-semibold text-xs inline-flex items-center gap-1.5" onClick={onCopy}><Copy size={13} />{t('Copy to my dashboards', 'نسخ إلى لوحاتي')}</button>}
      {dash.mine && <label className="text-xs flex items-center gap-1.5"><input type="checkbox" checked={dash.shared} onChange={(e) => void save({ shared: e.target.checked })} /><Share2 size={13} />{t('Shared with the team', 'مشاركة مع الفريق')}</label>}
      {saving && <Loader2 size={14} className="animate-spin text-charcoal/50" />}
      {dash.mine && <button type="button" className="ms-auto text-xs text-red-700 inline-flex items-center gap-1" onClick={onDelete}><Trash2 size={13} />{t('Delete dashboard', 'حذف اللوحة')}</button>}
    </div>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {dash.standard ? <p className="text-xs text-charcoal/55">{dash.about} {t('A standard dashboard for everyone in Sales; everyone sees all clients. Copy it to change it.', 'لوحة أساسية لكل فريق المبيعات، ويرى الجميع كل العملاء. انسخها لتعدّلها.')}</p>
      : !dash.mine && <p className="text-xs text-charcoal/55">{t('Shared by its owner. Copy it, or duplicate a card, to keep your own.', 'مشاركة من صاحبها. انسخها أو انسخ أي بطاقة لتحتفظ بنسختك.')}</p>}
    <div className="grid gap-4 lg:grid-cols-2">
      {dash.cards.map((c) => editing?.id === c.id
        ? <CardEditor key={c.id} initial={c} options={options} onSave={putCard} onCancel={() => setEditing(null)} />
        : <CardView key={c.id} card={c} api={api} editable={dash.mine} onEdit={() => setEditing(c)} onRemove={() => void save({ cards: dash.cards.filter((x) => x.id !== c.id) })}
            onDuplicate={() => (dash.mine ? void save({ cards: [...dash.cards, { ...c, id: crypto.randomUUID(), title: `${c.title} (2)` }] }) : setEditing({ ...c, id: crypto.randomUUID() }))} />)}
      {editing && !dash.cards.some((c) => c.id === editing.id) && (dash.mine
        ? <CardEditor initial={editing} options={options} onSave={putCard} onCancel={() => setEditing(null)} />
        : <p className="text-xs text-charcoal/60">{t('Create your own dashboard to keep this card.', 'أنشئ لوحتك لتحتفظ بهذه البطاقة.')}</p>)}
    </div>
    {dash.mine && !editing && <button type="button" className="rounded-xl px-4 py-2.5 border-2 border-dashed border-copper/40 text-copper font-semibold text-sm inline-flex items-center gap-2" onClick={() => setEditing(newCard())}>
      <Plus size={15} />{t('Add a card', 'إضافة بطاقة')}</button>}
  </div>;
}

export default function DashboardsSection({ api = dashboardsApi }: { api?: DashboardsApi }) {
  const { isAr, t } = useT();
  const [list, setList] = useState<Dashboard[] | null>(null);
  const [options, setOptions] = useState<DashboardOptions | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const loaded = useRef(false);
  useEffect(() => {
    if (loaded.current) return; loaded.current = true;
    api.list().then(setList, (e) => setError(err(e)));
    api.options().then(setOptions, () => setOptions(null));
  }, [api]);
  const create = async (name: string, cards: CardSpec[]) => {
    const d: Dashboard = { id: crypto.randomUUID(), name, shared: false, cards, mine: true };
    try { const saved = await api.save(d); setList((l) => [{ ...d, ...saved }, ...(l ?? [])]); setOpenId(d.id); } catch (e) { setError(err(e)); }
  };
  const standard = useMemo<Dashboard[]>(() => STANDARD_DASHBOARDS.map((s) => ({ id: s.id, name: isAr ? s.ar : s.en, about: isAr ? s.aboutAr : s.aboutEn, shared: true, mine: false, standard: true, cards: s.cards })), [isAr]);
  const open = useMemo(() => standard.find((d) => d.id === openId) ?? list?.find((d) => d.id === openId) ?? null, [standard, list, openId]);
  if (open) return <DashboardView key={open.id} dash={open} api={api} options={options} onBack={() => setOpenId(null)} onCopy={() => void create(open.name, copyCards(open.cards))}
    onChange={(d) => setList((l) => (l ?? []).map((x) => (x.id === d.id ? d : x)))}
    onDelete={async () => { try { await api.remove(open.id); setList((l) => (l ?? []).filter((x) => x.id !== open.id)); setOpenId(null); } catch (e) { setError(err(e)); } }} />;
  return <div className="space-y-4">
    <p className="text-sm text-charcoal/65 max-w-3xl">{t('Start with a standard dashboard, or build your own: pick which clients, a period, and what you want to see. Every number opens the clients behind it, and every client opens their full timeline.',
      'ابدأ بلوحة أساسية، أو ابنِ لوحتك: اختر العملاء والفترة وما تريد رؤيته. كل رقم يفتح العملاء خلفه، وكل عميل يفتح سجله الكامل.')}</p>
    <h3 className="text-sm font-bold text-chocolate flex items-center gap-1.5"><Star size={14} className="text-copper" />{t('Standard dashboards', 'اللوحات الأساسية')}</h3>
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{standard.map((d) => <button key={d.id} type="button" onClick={() => setOpenId(d.id)} className="card p-4 text-start hover:border-copper/50 border-copper/30">
      <span className="flex items-center gap-2 font-bold text-chocolate"><LayoutDashboard size={16} className="text-copper" />{d.name}</span>
      <span className="block text-xs text-charcoal/60 mt-1">{d.about}</span>
      <span className="text-[11px] text-charcoal/45">{num(d.cards.length, isAr)} {t('cards', 'بطاقة')}</span>
    </button>)}</div>
    <h3 className="text-sm font-bold text-chocolate pt-2">{t('My dashboards and shared ones', 'لوحاتي واللوحات المشاركة')}</h3>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    <div className="flex flex-wrap gap-2">
      <button type="button" className="rounded-xl px-4 py-2.5 bg-copper text-white font-semibold text-sm inline-flex items-center gap-2" onClick={() => void create(t('My dashboard', 'لوحتي'), [])}><Plus size={15} />{t('New dashboard', 'لوحة جديدة')}</button>
    </div>
    {!list && !error && <p className="text-sm text-charcoal/60 flex items-center gap-2"><Loader2 size={14} className="animate-spin" />{t('Loading…', 'جارٍ التحميل…')}</p>}
    {list && <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{list.map((d) => <button key={d.id} type="button" onClick={() => setOpenId(d.id)} className="card p-4 text-start hover:border-copper/50">
      <span className="flex items-center gap-2 font-bold text-chocolate"><LayoutDashboard size={16} className="text-copper" />{d.name}</span>
      <span className="text-xs text-charcoal/55">{num(d.cards.length, isAr)} {t('cards', 'بطاقة')} · {d.mine ? (d.shared ? t('Mine, shared', 'لي، مشاركة') : t('Mine', 'لي')) : t(`Shared by ${d.owner ?? ''}`, `مشاركة من ${d.owner ?? ''}`)}</span>
    </button>)}{!list.length && <p className="text-sm text-charcoal/55">{t('None yet. Copy a standard dashboard, or start a blank one.', 'لا شيء بعد. انسخ لوحة أساسية، أو ابدأ لوحة فارغة.')}</p>}</div>}
  </div>;
}
