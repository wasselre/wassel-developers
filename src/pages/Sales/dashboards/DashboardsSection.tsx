/**
 * Dashboards each manager builds (docs/sales/dashboard-builder.md and, since
 * 25 October 2026, docs/sales/dashboard-creation.md). A dashboard is made by
 * business type from blocks that follow its filters; the detailed card editor
 * stays as «بطاقة مخصصة». Every number opens the clients behind it, and every
 * client opens their timeline.
 */
import { Fragment, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowDown, ArrowUp, Check, Copy, Filter as FilterIcon, LayoutGrid, Loader2, Pencil, Plus, RefreshCw, Share2, SlidersHorizontal, Trash2, X } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import {
  dashboardsApi, type Breakdown, type CardResult, type CardSpec, type Dashboard, type DashboardOptions, type DashboardsApi,
  DRILL_PAGE_SIZE, STALE, type DrillClient, type Ticket, type DrillPage, type GroupKind, type ReportTap, type Measure, type TimelineEvent, type View,
} from '@/lib/dashboards/client';
import { BREAKDOWNS, BREAKDOWNS_FOR, GROUPS, MEASURES, VIEWS, VIEWS_FOR, fieldLabel, groupLabel, groupMembersLabel, kindLabel, sinceLabel, outcomeLabel, resultLabel, rowLabel, tapLabel, taskTypeLabel } from '@/lib/dashboards/labels';
import { CATALOG, MAX_RANGE_DAYS, TABS, cardsFor, catalogItem, copyCards, parsePeriod, periodDays, rangePeriod, type CatalogDashboard, type ComponentKey, type PresetPeriod, type TabKey, type TabPeriod } from '@/lib/dashboards/catalog';
import ClientPagination from '@/pages/Clients/components/ClientPagination';
import { adAttributionApi, type AdLink } from '@/lib/adAttribution/client';
import { FILTER_LABELS, blockCard, blockDef, blockSettings, dashPeriod, filtersOf, isBlock, newBlocks, type BlockDef, type BlockItem, type BlockKey, type DashItem, type DashSettings, type DashType } from '@/lib/dashboards/blocks';
import { BlockPicker, SettingsForm, useAdCampaigns } from './BlockLibrary';
import CreateDashboard from './CreateDashboard';
import { costPer, metaInsightsApi, type MetaSpend } from '@/lib/metaInsights/client';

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

/**
 * Under an «ads» funnel: Meta's spend for the same ads and period, and what each
 * step cost (docs/ad-attribution.md). «Everyone who came from an ad» uses the
 * whole account's spend. Nothing shows until Meta's numbers are imported.
 */
function AdCosts({ card, res }: { card: CardSpec; res: CardResult }) {
  const { isAr, t } = useT();
  const [spend, setSpend] = useState<MetaSpend | null>(null);
  const g = card.group;
  const key = JSON.stringify([g.in_period, g.ad_tag_ids, g.campaign_ids, res.from, res.to]);
  useEffect(() => {
    let live = true;
    const group = g.in_period ? {} : { ad_tag_ids: g.ad_tag_ids ?? [], campaign_ids: g.campaign_ids ?? [] };
    metaInsightsApi.spend(group, res.from, res.to).then((r) => { if (live) setSpend(r); }, () => { if (live) setSpend(null); });
    return () => { live = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!spend?.covered || !spend.updated_at) return null;
  let fmt: Intl.NumberFormat;
  try { fmt = new Intl.NumberFormat(isAr ? 'ar-SA' : 'en-US', { style: 'currency', currency: spend.currency || 'SAR', maximumFractionDigits: 2 }); }
  catch { fmt = new Intl.NumberFormat(isAr ? 'ar-SA' : 'en-US', { maximumFractionDigits: 2 }); }
  const money = (v: number | null) => (v == null ? '—' : fmt.format(v));
  const step = (k: string) => res.rows.find((r) => r.key === k)?.clients;
  const items: [string, string][] = [
    [t('Meta spend', 'صرف Meta'), money(spend.spend)],
    [t('per client', 'لكل عميل'), money(costPer(spend.spend, step('1_in_group')))],
    [t('per booking', 'لكل موعد'), money(costPer(spend.spend, step('5_booked')))],
    [t('per visit', 'لكل زيارة'), money(costPer(spend.spend, step('6_visited')))],
    [t('per reservation', 'لكل حجز'), money(costPer(spend.spend, step('7_reserved')))],
  ];
  return <p className="text-xs text-charcoal/70 flex flex-wrap gap-x-3 gap-y-1" title={`${t('Meta numbers updated', 'آخر تحديث لأرقام Meta')} ${when(spend.updated_at, isAr)}`}>
    {items.map(([l, v]) => <span key={l}>{l}: <b className="tabular-nums text-chocolate">{v}</b></span>)}
    {spend.scope === 'account' && <span className="text-charcoal/50">{t('(whole ad account)', '(كامل الحساب الإعلاني)')}</span>}
  </p>;
}

export function CardView({ card, api, editable, onEdit, onRemove, onDuplicate, actions, note }: { card: CardSpec; api: DashboardsApi; editable: boolean; onEdit: () => void; onRemove: () => void;
  onDuplicate?: () => void; actions?: ReactNode; note?: ReactNode }) {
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
          {res ? ` · ${num(res.clients, isAr)} ${t('clients', 'عميل')} · ${when(res.from, isAr)} – ${when(res.to, isAr)}` : ''}</p>{note}</div>
      <span className="flex items-center gap-2 text-charcoal/55">
        <button type="button" aria-label={t('Refresh', 'تحديث')} onClick={() => load()}><RefreshCw size={14} className={loading ? 'animate-spin' : ''} /></button>
        {onDuplicate && <button type="button" aria-label={t('Duplicate', 'نسخ')} onClick={onDuplicate}><Copy size={14} /></button>}
        {actions}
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
    {res && card.group.kind === 'ads' && card.measure === 'funnel' && <AdCosts card={card} res={res} />}
    {res && !res.rows.length && <p className="text-sm text-charcoal/50">{(card.group.kind === 'broadcasts' && !card.group.in_period && !card.group.broadcast_ids?.length) || (card.group.kind === 'campaigns' && !card.group.in_period && !card.group.campaigns?.length)
      || (card.group.kind === 'ads' && !card.group.in_period && !card.group.ad_tag_ids?.length && !card.group.campaign_ids?.length)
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
  const valid = c.title.trim() && (c.group.kind !== 'broadcasts' || c.group.in_period || c.group.broadcast_ids?.length) && (c.group.kind !== 'campaigns' || c.group.in_period || c.group.campaigns?.length)
    && (c.group.kind !== 'ads' || c.group.in_period || c.group.ad_tag_ids?.length || c.group.campaign_ids?.length);
  const followPeriod = (on: boolean) => set({ group: { ...c.group, in_period: on || undefined } });
  // The linked ads (docs/ad-attribution.md), loaded when the card is about ads.
  const [ads, setAds] = useState<AdLink[] | null>(null);
  useEffect(() => { if (c.group.kind === 'ads' && ads === null) void adAttributionApi.links().then((r) => setAds(r.links)).catch(() => setAds([])); }, [c.group.kind, ads]);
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
      {(c.group.kind === 'broadcasts' || c.group.kind === 'campaigns' || c.group.kind === 'ads') && <div className="flex flex-wrap gap-1.5 text-xs">
        <button type="button" className={chip(!!c.group.in_period)} onClick={() => followPeriod(true)}>{c.group.kind === 'broadcasts' ? t('Every broadcast in the period', 'كل بث في الفترة') : c.group.kind === 'ads' ? t('Everyone who came from an ad in the period', 'كل من جاء من إعلان في الفترة') : t('Every campaign in the period', 'كل حملة في الفترة')}</button>
        <button type="button" className={chip(!c.group.in_period)} onClick={() => followPeriod(false)}>{t('Choose…', 'اختيار…')}</button></div>}
      {c.group.kind === 'broadcasts' && !c.group.in_period && <div className="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto">{(options?.broadcasts ?? []).map((b) => <button key={b.id} type="button" className={chip(!!c.group.broadcast_ids?.includes(b.id))}
        onClick={() => set({ group: { ...c.group, broadcast_ids: toggle(c.group.broadcast_ids, b.id) } })}><span dir="ltr">{b.tag}</span></button>)}</div>}
      {c.group.kind === 'campaigns' && !c.group.in_period && <div className="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto">{(options?.campaigns ?? []).map((x) => <button key={x.name} type="button" className={chip(!!c.group.campaigns?.includes(x.name))}
        onClick={() => set({ group: { ...c.group, campaigns: toggle(c.group.campaigns, x.name) } })}>{x.name} <span className="opacity-60">({num(x.clients, isAr)})</span></button>)}</div>}
      {c.group.kind === 'ads' && !c.group.in_period && <div className="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto">
        {ads === null && <span className="text-xs text-charcoal/50">{t('Loading ads…', 'جارٍ تحميل الإعلانات…')}</span>}
        {ads?.length === 0 && <span className="text-xs text-charcoal/50">{t('No ads are linked yet (Marketing → campaign → Ad leads).', 'لا إعلانات مربوطة بعد (التسويق ← الحملة ← عملاء الإعلانات).')}</span>}
        {[...new Map((ads ?? []).filter((a) => a.campaign_id).map((a) => [a.campaign_id as string, a.campaign_name ?? ''])).entries()].map(([id, name]) =>
          <button key={'c' + id} type="button" className={chip(!!c.group.campaign_ids?.includes(id))}
            onClick={() => set({ group: { ...c.group, campaign_ids: toggle(c.group.campaign_ids, id) } })}>{t('All ads of', 'كل إعلانات')} {name}</button>)}
        {(ads ?? []).map((a) => <button key={a.id} type="button" className={chip(!!c.group.ad_tag_ids?.includes(a.id))}
          onClick={() => set({ group: { ...c.group, ad_tag_ids: toggle(c.group.ad_tag_ids, a.id) } })}>{a.label} <span className="opacity-60">({num(a.contacts, isAr)})</span></button>)}</div>}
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

// ------------------------------------------------------------------ a block of a dashboard made by type
/** The app's reports a dashboard can hold; `campaign` reaches the blocks that follow one. */
export type Slots = Partial<Record<ComponentKey, (period: TabPeriod, opts?: { campaign?: string | null }) => ReactNode>>;

/** Which of the dashboard's filters a block follows, in words. */
function FollowsNote({ def, own }: { def: BlockDef; own: boolean }) {
  const { isAr, t } = useT();
  return <p className="text-[11px] text-charcoal/50 flex flex-wrap items-center gap-1">
    {own && <span className="rounded-full bg-amber-50 text-amber-800 px-1.5">{t('Own filter', 'فلتر خاص')}</span>}
    {def.uses.length ? `${t('Follows', 'يتبع')}: ${def.uses.map((f) => (isAr ? FILTER_LABELS[f][1] : FILTER_LABELS[f][0])).join(isAr ? '، ' : ', ')}`
      : t('Keeps its own filters', 'له فلاتره الخاصة')}</p>;
}

/** One block: a card the database counts for the dashboard's filters, or one of the app's reports. */
function BlockView({ item, settings, api, slots, actions }: { item: BlockItem; settings: DashSettings; api: DashboardsApi; slots: Slots; actions: ReactNode }) {
  const { isAr, t } = useT();
  const def = blockDef(item.block);
  const key = JSON.stringify(settings);
  const card = useMemo(() => blockCard(item, settings, isAr), [item, key, isAr]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!def) return <section className="card p-4 text-sm text-charcoal/55 flex justify-between gap-2">{t('This block is no longer available.', 'هذه البطاقة لم تعد متاحة.')}<span className="flex gap-2">{actions}</span></section>;
  const note = <FollowsNote def={def} own={!!item.settings} />;
  // a campaign with no linked ad has no people to count (an empty ad list would read as "not chosen yet")
  const noLinkedAds = def.card?.group === 'ads' && !!settings.campaign && !settings.campaign_tags?.length;
  if (card && !noLinkedAds) return <CardView card={card} api={api} editable={false} onEdit={() => undefined} onRemove={() => undefined} actions={actions} note={note} />;
  const slot = def.component ? slots[def.component] : undefined;
  return <section className="card p-4 space-y-3 lg:col-span-2 min-w-0">
    <div className="flex items-start justify-between gap-2">
      <div><h4 className="font-bold text-chocolate">{isAr ? def.ar : def.en}</h4>{note}</div>
      <span className="flex items-center gap-2 text-charcoal/55">{actions}</span>
    </div>
    {noLinkedAds ? <p className="text-sm text-charcoal/55">{t(`No ad of ${settings.campaign_name ?? 'this campaign'} is linked to a ManyChat tag yet, so its people cannot be counted. Link them in Marketing → the campaign → Ad leads.`,
      `لا إعلان من ${settings.campaign_name ?? 'هذه الحملة'} مربوط بوسم ManyChat بعد، فلا يمكن عدّ عملائها. اربطها من التسويق ← الحملة ← عملاء الإعلانات.`)}</p>
      : slot ? slot(dashPeriod(settings), { campaign: settings.campaign ?? null })
      : <p className="text-sm text-charcoal/55">{t('Not available for your account.', 'غير متاحة لحسابك.')}</p>}
  </section>;
}

// ------------------------------------------------------------------ a dashboard someone built
const newCard = (): CardSpec => ({ id: crypto.randomUUID(), title: '', group: { kind: 'all' }, period: { preset: '7d' }, measure: 'tasks', breakdown: 'status', view: 'bars' });
const MAX_ITEMS = 24;

/**
 * A built dashboard, open on the page: its owner edits it here; others see it
 * and can copy it. Its filters apply to every block; on a mixed dashboard a
 * block can have its own. Builder cards keep their own settings.
 */
function BuiltDashboard({ dash, api, options, slots, available, controls, focus, onChange, onDelete, onCopy }: {
  dash: Dashboard; api: DashboardsApi; options: DashboardOptions | null; slots: Slots; available: (b: BlockDef) => boolean; controls: ReactNode; focus?: boolean;
  onChange: (d: Dashboard) => void; onDelete: () => void; onCopy: () => void;
}) {
  const { t } = useT();
  const [editing, setEditing] = useState<CardSpec | null>(null);
  const [adding, setAdding] = useState(false);
  const [ownFilter, setOwnFilter] = useState<string | null>(null);
  const [name, setName] = useState(dash.name);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const settings = dash.settings ?? {};
  const type: DashType = settings.type ?? 'mixed';
  const blocks = dash.cards.filter(isBlock);
  const filters = filtersOf(dash.cards);
  const campaigns = useAdCampaigns(api, filters.includes('campaign'));
  const save = async (patch: Partial<Dashboard>) => {
    const next = { ...dash, ...patch };
    onChange(next);
    if (!next.mine) return;
    setSaving(true); setError('');
    try { await api.save(next); } catch (e) { setError(err(e)); } finally { setSaving(false); }
  };
  const putCard = (c: CardSpec) => { const exists = dash.cards.some((x) => x.id === c.id); void save({ cards: exists ? dash.cards.map((x) => (x.id === c.id ? c : x)) : [...dash.cards, c] }); setEditing(null); };
  const removeItem = (id: string) => void save({ cards: dash.cards.filter((x) => x.id !== id) });
  const placed = new Set(blocks.map((b) => b.block));
  const toggleBlock = (k: BlockKey) => void save({ cards: placed.has(k) ? dash.cards.filter((x) => !(isBlock(x) && x.block === k)) : [...dash.cards, ...newBlocks([k])] });
  const setOwn = (id: string, s: DashSettings | undefined) => void save({ cards: dash.cards.map((x) => (x.id === id && isBlock(x) ? { ...x, settings: s } : x)) });
  const box = useRef<HTMLElement>(null);
  useEffect(() => { if (focus) box.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, [focus]);
  return <section ref={box} className="space-y-3 rounded-2xl border border-sand/60 bg-cream/30 p-3 sm:p-4 scroll-mt-4">
    <div className="flex flex-wrap items-center gap-3">
      {dash.mine ? <input className="form-input text-lg font-bold max-w-md" value={name} maxLength={80} aria-label={t('Dashboard name', 'اسم اللوحة')} onChange={(e) => setName(e.target.value)} onBlur={() => name.trim() && name !== dash.name && void save({ name: name.trim() })} />
        : <h3 className="text-lg font-bold text-chocolate">{dash.name}{dash.owner ? <span className="text-xs font-normal text-charcoal/55"> · {dash.owner}</span> : null}</h3>}
      {dash.mine && <label className="text-xs flex items-center gap-1.5"><input type="checkbox" checked={dash.shared} onChange={(e) => void save({ shared: e.target.checked })} /><Share2 size={13} />{t('Shared with the team', 'مشاركة مع الفريق')}</label>}
      {!dash.mine && <button type="button" className="rounded-xl px-3 py-1.5 border border-copper/40 text-copper font-semibold text-xs inline-flex items-center gap-1.5" onClick={onCopy}><Copy size={13} />{t('Make my own copy', 'انسخها لأعدّلها')}</button>}
      {saving && <Loader2 size={14} className="animate-spin text-charcoal/50" />}
      <span className="ms-auto flex items-center gap-2">
        {dash.mine && <button type="button" className="text-xs text-red-700 inline-flex items-center gap-1" onClick={onDelete}><Trash2 size={13} />{t('Delete dashboard', 'حذف اللوحة')}</button>}
        {controls}
      </span>
    </div>
    {!!filters.length && <div className="rounded-xl border border-sand bg-white p-3 space-y-2">
      <p className="text-xs font-semibold text-charcoal/70 flex flex-wrap items-center gap-1.5"><FilterIcon size={13} />{t('Dashboard filters: every block follows them', 'فلاتر اللوحة: تتبعها كل البطاقات')}
        {!dash.mine && <span className="font-normal text-charcoal/50">· {t('your changes here are not saved (it is not your dashboard)', 'تغييراتك هنا لا تُحفظ (اللوحة ليست لك)')}</span>}</p>
      <SettingsForm settings={settings} onChange={(s) => void save({ settings: s })} filters={filters} options={options} campaigns={campaigns} />
    </div>}
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    <div className="grid gap-4 lg:grid-cols-2">
      {dash.cards.map((c) => {
        if (isBlock(c)) {
          const def = blockDef(c.block);
          const open = ownFilter === c.id;
          const actions = <>
            {dash.mine && type === 'mixed' && !!def?.uses.length && <button type="button" aria-label={t('Own filter', 'فلتر خاص')} title={t('Own filter', 'فلتر خاص')} onClick={() => setOwnFilter(open ? null : c.id)}><SlidersHorizontal size={14} /></button>}
            {dash.mine && <button type="button" aria-label={t('Remove', 'حذف')} onClick={() => removeItem(c.id)}><Trash2 size={14} /></button>}</>;
          return <Fragment key={c.id}>
            {open && def && <OwnFilter item={c} def={def} settings={settings} api={api} options={options} onChange={(s) => setOwn(c.id, s)} onClose={() => setOwnFilter(null)} />}
            <BlockView item={c} settings={blockSettings(c, settings)} api={api} slots={slots} actions={actions} />
          </Fragment>;
        }
        return editing?.id === c.id
          ? <CardEditor key={c.id} initial={c} options={options} onSave={putCard} onCancel={() => setEditing(null)} />
          : <CardView key={c.id} card={c} api={api} editable={dash.mine} onEdit={() => setEditing(c)} onRemove={() => removeItem(c.id)}
              onDuplicate={dash.mine ? () => void save({ cards: [...dash.cards, { ...c, id: crypto.randomUUID(), title: `${c.title} (2)` }] }) : undefined} />;
      })}
      {editing && dash.mine && !dash.cards.some((c) => c.id === editing.id) && <CardEditor initial={editing} options={options} onSave={putCard} onCancel={() => setEditing(null)} />}
    </div>
    {!dash.cards.length && <p className="text-sm text-charcoal/55">{t('This dashboard is empty.', 'هذه اللوحة فارغة.')}</p>}
    {dash.mine && !editing && <div className="flex flex-wrap gap-2">
      <button type="button" aria-expanded={adding} className="rounded-xl px-4 py-2.5 border-2 border-dashed border-copper/40 text-copper font-semibold text-sm inline-flex items-center gap-2" onClick={() => setAdding((v) => !v)}>
        <LayoutGrid size={15} />{t('Add or remove blocks', 'إضافة أو إزالة بطاقات')}</button>
      <button type="button" disabled={dash.cards.length >= MAX_ITEMS} className="rounded-xl px-4 py-2.5 border border-sand text-charcoal/70 text-sm inline-flex items-center gap-2 disabled:opacity-50" onClick={() => { setAdding(false); setEditing(newCard()); }}
        title={t('The detailed card editor: any group, measure and breakdown', 'محرر البطاقة التفصيلي: أي مجموعة وأي قياس وأي تقسيم')}><Plus size={15} />{t('Custom card', 'بطاقة مخصصة')}</button>
    </div>}
    {adding && dash.mine && <section className="rounded-xl border border-sand bg-white p-3 space-y-3">
      <div className="flex items-center justify-between gap-2"><b className="text-sm text-chocolate">{t('Tick the blocks to show; untick to remove.', 'اختر البطاقات لعرضها، وألغِ الاختيار لإزالتها.')}</b>
        <button type="button" className="rounded-xl px-3 py-1.5 bg-copper text-white text-xs font-semibold" onClick={() => setAdding(false)}>{t('Done', 'تم')}</button></div>
      <BlockPicker type={type} selected={placed} onToggle={toggleBlock} available={available} full={dash.cards.length >= MAX_ITEMS} />
    </section>}
  </section>;
}

/** One block's own filter on a mixed dashboard: the same questions, for this block only. */
function OwnFilter({ item, def, settings, api, options, onChange, onClose }: {
  item: BlockItem; def: BlockDef; settings: DashSettings; api: DashboardsApi; options: DashboardOptions | null; onChange: (s: DashSettings | undefined) => void; onClose: () => void;
}) {
  const { t } = useT();
  const campaigns = useAdCampaigns(api, def.uses.includes('campaign'));
  return <section className="card p-4 space-y-3 border-2 border-amber-200 lg:col-span-2">
    <p className="text-sm font-semibold text-chocolate">{t('Own filter for this block', 'فلتر خاص لهذه البطاقة')}</p>
    <SettingsForm settings={blockSettings(item, settings)} onChange={onChange} filters={def.uses} options={options} campaigns={campaigns} />
    <div className="flex gap-2">
      {item.settings && <button type="button" className="rounded-xl px-3 py-1.5 border border-sand text-xs" onClick={() => { onChange(undefined); onClose(); }}>{t('Use the dashboard’s filters', 'استخدم فلاتر اللوحة')}</button>}
      <button type="button" className="rounded-xl px-3 py-1.5 bg-copper text-white text-xs font-semibold" onClick={onClose}>{t('Done', 'تم')}</button>
    </div>
  </section>;
}

// ------------------------------------------------------------------ a ready-made dashboard

function ReadyDashboard({ d, period, api, slots, controls }: { d: CatalogDashboard; period: TabPeriod; api: DashboardsApi; slots: Slots; controls: ReactNode }) {
  const { isAr } = useT();
  const cards = useMemo(() => cardsFor(d, period), [d, period]);
  return <section className="space-y-3 rounded-2xl border border-sand/60 bg-cream/30 p-3 sm:p-4" aria-label={isAr ? d.ar : d.en}>
    <div className="flex flex-wrap items-start gap-3">
      <div className="min-w-0"><h3 className="text-lg font-bold text-chocolate">{isAr ? d.ar : d.en}</h3><p className="text-xs text-charcoal/55">{isAr ? d.aboutAr : d.aboutEn}</p></div>
      <span className="ms-auto flex items-center gap-2">{controls}</span>
    </div>
    {d.component ? slots[d.component]?.(period) : <div className="grid gap-4 lg:grid-cols-2">{cards.map((c) => <CardView key={c.id} card={c} api={api} editable={false} onEdit={() => undefined} onRemove={() => undefined} />)}</div>}
  </section>;
}

// ------------------------------------------------------------------ the page
const PERIODS: { key: PresetPeriod; en: string; ar: string }[] = [
  { key: 'today', en: 'Today', ar: 'اليوم' }, { key: '7d', en: '7 days', ar: '٧ أيام' }, { key: '30d', en: '30 days', ar: '٣٠ يوماً' }, { key: '90d', en: '90 days', ar: '٩٠ يوماً' },
];
const readLocal = <T extends string>(key: string, ok: readonly T[], fallback: T): T => {
  try { const v = localStorage.getItem(key) as T | null; return v && ok.includes(v) ? v : fallback; } catch { return fallback; }
};
const writeLocal = (key: string, v: string) => { try { localStorage.setItem(key, v); } catch { /* private window */ } };

/**
 * The dashboard page (owner request, 18 October 2026): tabs for لوحاتي، المبيعات،
 * البث، التسويق، خدمة العملاء. A tab shows all of its dashboards at once, most
 * important first; each can be added to «لوحاتي», which starts empty for everyone.
 * `slots` renders the app's existing reports; a report without a slot (no
 * access) is left out.
 */
export default function DashboardTabs({ api = dashboardsApi, slots = {} }: { api?: DashboardsApi; slots?: Slots }) {
  const { isAr, t } = useT();
  const [tab, setTabState] = useState<TabKey>(() => readLocal('alk.dashboards.tab', TABS.map((x) => x.key), 'overview'));
  const [period, setPeriodState] = useState<TabPeriod>(() => { try { return parsePeriod(localStorage.getItem('alk.dashboards.period')) ?? '30d'; } catch { return '30d'; } });
  const [rangeOpen, setRangeOpen] = useState(false);
  const [rangeFrom, setRangeFrom] = useState(() => periodDays(period).from);
  const [rangeTo, setRangeTo] = useState(() => periodDays(period).to);
  const [rangeError, setRangeError] = useState('');
  const setTab = (k: TabKey) => { setTabState(k); writeLocal('alk.dashboards.tab', k); };
  const setPeriod = (p: TabPeriod) => { setPeriodState(p); writeLocal('alk.dashboards.period', p); };
  const [pins, setPins] = useState<string[] | null>(null);
  const [list, setList] = useState<Dashboard[] | null>(null);
  const [options, setOptions] = useState<DashboardOptions | null>(null);
  const [creating, setCreating] = useState(false);
  const [made, setMade] = useState<string | null>(null);
  const [error, setError] = useState('');
  const loaded = useRef(false);
  useEffect(() => {
    if (loaded.current) return; loaded.current = true;
    api.pins().then(setPins, (e) => { setPins([]); setError(err(e)); });
    api.list().then(setList, (e) => { setList([]); setError(err(e)); });
    api.options().then(setOptions, () => setOptions(null));
  }, [api]);

  const available = useMemo(() => CATALOG.filter((d) => !d.component || slots[d.component]), [slots]);
  const availableBlock = useCallback((b: BlockDef) => !b.component || !!slots[b.component], [slots]);
  const pinned = new Set(pins ?? []);
  const pin = async (item: string, on: boolean) => {
    setPins((p) => (on ? [...(p ?? []).filter((x) => x !== item), item] : (p ?? []).filter((x) => x !== item)));
    try { setPins(await api.pin(item, on)); } catch (e) { setError(err(e)); }
  };
  const move = async (item: string, by: -1 | 1) => {
    const order = [...(pins ?? [])]; const i = order.indexOf(item); const j = i + by;
    if (i < 0 || j < 0 || j >= order.length) return;
    [order[i], order[j]] = [order[j]!, order[i]!];
    setPins(order);
    try { setPins(await api.pinOrder(order)); } catch (e) { setError(err(e)); }
  };
  const create = async (name: string, cards: DashItem[], settings: DashSettings = {}) => {
    const d: Dashboard = { id: crypto.randomUUID(), name, shared: false, cards, settings, mine: true };
    try {
      const saved = await api.save(d);
      setList((l) => [{ ...d, ...saved }, ...(l ?? [])]);
      await pin(`dash:${d.id}`, true);
      setTab('mine'); setCreating(false); setMade(d.id);
    } catch (e) { setError(err(e)); }
  };
  const remove = async (d: Dashboard) => {
    try { await api.remove(d.id); setList((l) => (l ?? []).filter((x) => x.id !== d.id)); setPins((p) => (p ?? []).filter((x) => x !== `dash:${d.id}`)); } catch (e) { setError(err(e)); }
  };

  const pinButton = (item: string) => pinned.has(item)
    ? <button type="button" className="rounded-xl px-3 py-1.5 text-xs font-semibold border border-emerald-300 bg-emerald-50 text-emerald-800 inline-flex items-center gap-1.5" onClick={() => void pin(item, false)} title={t('Remove from my dashboards', 'إزالة من لوحاتي')}><Check size={13} />{t('In my dashboards', 'في لوحاتي')}</button>
    : <button type="button" className="rounded-xl px-3 py-1.5 text-xs font-semibold border border-copper/40 text-copper inline-flex items-center gap-1.5" onClick={() => void pin(item, true)}><Plus size={13} />{t('Add to my dashboards', 'أضف إلى لوحاتي')}</button>;
  const mineControls = (item: string, i: number, n: number) => <span className="flex items-center gap-1 text-charcoal/55">
    <button type="button" aria-label={t('Move up', 'إلى الأعلى')} disabled={i === 0} className="p-1 disabled:opacity-30" onClick={() => void move(item, -1)}><ArrowUp size={15} /></button>
    <button type="button" aria-label={t('Move down', 'إلى الأسفل')} disabled={i === n - 1} className="p-1 disabled:opacity-30" onClick={() => void move(item, 1)}><ArrowDown size={15} /></button>
    <button type="button" aria-label={t('Remove from my dashboards', 'إزالة من لوحاتي')} className="p-1" onClick={() => void pin(item, false)}><X size={15} /></button>
  </span>;

  const tabDashboards = tab === 'mine' ? [] : tab === 'overview' ? available.filter((d) => d.overview) : available.filter((d) => d.tab === tab);
  const mineItems = (pins ?? []).filter((p) => (p.startsWith('std:') ? available.some((d) => d.id === p.slice(4)) : list?.some((d) => d.id === p.slice(5))));
  const usesPeriod = (d: CatalogDashboard | undefined) => !!d && (!!d.cards || d.component === 'paid_ads' || !!d.component?.startsWith('ads_') || !!d.component?.startsWith('key_'));
  const showPeriod = tab === 'mine' ? mineItems.some((p) => p.startsWith('std:') && usesPeriod(catalogItem(p.slice(4)))) : tabDashboards.some(usesPeriod);
  const others = (list ?? []).filter((d) => !pinned.has(`dash:${d.id}`));

  return <div className="space-y-4 py-4">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-2xl font-bold text-chocolate">{t('Dashboards', 'لوحة المؤشرات')}</h2>
      <button type="button" className="rounded-xl px-4 py-2 bg-copper text-white font-semibold text-sm inline-flex items-center gap-2" aria-expanded={creating} onClick={() => setCreating(true)}><Plus size={15} />{t('New dashboard', 'لوحة جديدة')}</button>
    </header>
    {creating && <CreateDashboard api={api} options={options} available={availableBlock} onCreate={(n, items, st) => create(n, items, st)} onCancel={() => setCreating(false)} />}
    <nav className="flex gap-1 overflow-x-auto border-b border-sand/50" role="tablist" aria-label={t('Dashboard groups', 'مجموعات اللوحات')}>
      {TABS.map((x) => <button key={x.key} type="button" role="tab" aria-selected={tab === x.key} onClick={() => setTab(x.key)}
        className={`px-4 py-2.5 text-sm font-semibold whitespace-nowrap border-b-2 -mb-px ${tab === x.key ? 'border-copper text-copper' : 'border-transparent text-charcoal/60 hover:text-chocolate'}`}>
        {isAr ? x.ar : x.en}{x.key === 'mine' && pins ? <span className="ms-1.5 text-[11px] rounded-full bg-sand/60 px-1.5">{num(mineItems.length, isAr)}</span> : null}</button>)}
    </nav>
    {showPeriod && <div className="flex flex-wrap items-center gap-1.5 text-xs">
      <span className="text-charcoal/60">{t('Period', 'الفترة')}</span>
      {PERIODS.map((p) => <button key={p.key} type="button" onClick={() => { setPeriod(p.key); setRangeOpen(false); }}
        className={`rounded-full px-3 py-1 border ${period === p.key ? 'bg-chocolate text-white border-chocolate' : 'bg-white border-sand'}`}>{isAr ? p.ar : p.en}</button>)}
      <button type="button" aria-expanded={rangeOpen} onClick={() => { const d = periodDays(period); setRangeFrom(d.from); setRangeTo(d.to); setRangeError(''); setRangeOpen((v) => !v); }}
        className={`rounded-full px-3 py-1 border ${period.startsWith('range:') ? 'bg-chocolate text-white border-chocolate' : 'bg-white border-sand'}`}>
        {period.startsWith('range:') ? <span dir="ltr">{periodDays(period).from} → {periodDays(period).to}</span> : t('Dates…', 'تواريخ…')}</button>
      <span className="text-charcoal/45">{t('The detailed reports keep their own filters.', 'التقارير التفصيلية لها فلاترها الخاصة.')}</span>
    </div>}
    {showPeriod && rangeOpen && <form className="flex flex-wrap items-end gap-2 text-xs rounded-xl border border-sand bg-white p-3" onSubmit={(e) => {
      e.preventDefault();
      const p = rangePeriod(rangeFrom, rangeTo);
      if (!p) { setRangeError(rangeFrom > rangeTo ? t('The start must be on or before the end.', 'يجب أن تكون البداية قبل النهاية أو في يومها.') : t(`Choose both days, at most ${MAX_RANGE_DAYS} days apart.`, `اختر اليومين، وبينهما ${MAX_RANGE_DAYS} يوم كحد أقصى.`)); return; }
      setPeriod(p); setRangeOpen(false);
    }}>
      <label className="grid gap-1"><span className="text-charcoal/60">{t('From', 'من')}</span>
        <input type="date" className="form-input w-auto" value={rangeFrom} max={rangeTo || undefined} onChange={(e) => { setRangeFrom(e.target.value); setRangeError(''); }} required /></label>
      <label className="grid gap-1"><span className="text-charcoal/60">{t('To (included)', 'إلى (شامل)')}</span>
        <input type="date" className="form-input w-auto" value={rangeTo} min={rangeFrom || undefined} onChange={(e) => { setRangeTo(e.target.value); setRangeError(''); }} required /></label>
      <button type="submit" className="rounded-xl px-4 py-2 bg-copper text-white font-semibold">{t('Show', 'عرض')}</button>
      <button type="button" className="rounded-xl px-3 py-2 border border-sand" onClick={() => setRangeOpen(false)}>{t('Cancel', 'إلغاء')}</button>
      {rangeError && <span role="alert" className="text-red-700 basis-full">{rangeError}</span>}
    </form>}
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}

    {tab !== 'mine' && <div className="space-y-5">
      {tabDashboards.map((d) => <ReadyDashboard key={d.id} d={d} period={period} api={api} slots={slots} controls={pinButton(`std:${d.id}`)} />)}
      {!tabDashboards.length && <p className="text-sm text-charcoal/55">{t('Nothing here for your account.', 'لا شيء هنا لحسابك.')}</p>}
    </div>}

    {tab === 'mine' && <div className="space-y-5">
      {(!pins || !list) && <p className="text-sm text-charcoal/60 flex items-center gap-2"><Loader2 size={14} className="animate-spin" />{t('Loading…', 'جارٍ التحميل…')}</p>}
      {pins && list && !mineItems.length && <div className="rounded-2xl border-2 border-dashed border-sand p-6 text-center space-y-3">
        <p className="font-semibold text-chocolate">{t('Your dashboards are empty', 'لوحاتك فارغة')}</p>
        <p className="text-sm text-charcoal/60">{t('Open a tab and press «Add to my dashboards» on any dashboard, or build your own.', 'افتح أي تبويب واضغط «أضف إلى لوحاتي» على أي لوحة، أو ابنِ لوحتك الخاصة.')}</p>
        <div className="flex flex-wrap justify-center gap-2">{TABS.filter((x) => x.key !== 'mine').map((x) => <button key={x.key} type="button" className="rounded-xl px-3 py-1.5 border border-sand text-sm" onClick={() => setTab(x.key)}>{isAr ? x.ar : x.en}</button>)}</div>
      </div>}
      {list && mineItems.map((item, i) => {
        const controls = mineControls(item, i, mineItems.length);
        if (item.startsWith('std:')) { const d = catalogItem(item.slice(4))!; return <ReadyDashboard key={item} d={d} period={period} api={api} slots={slots} controls={controls} />; }
        const d = list.find((x) => x.id === item.slice(5))!;
        return <BuiltDashboard key={item} dash={d} api={api} options={options} slots={slots} available={availableBlock} controls={controls} focus={made === d.id}
          onChange={(n) => setList((l) => (l ?? []).map((x) => (x.id === n.id ? n : x)))} onDelete={() => void remove(d)}
          onCopy={() => void create(`${d.name} (${t('copy', 'نسخة')})`, copyCards(d.cards), d.settings)} />;
      })}
      {!!others.length && <section className="space-y-2">
        <h3 className="text-sm font-bold text-chocolate">{t('Other dashboards you can add', 'لوحات أخرى يمكنك إضافتها')}</h3>
        <div className="flex flex-wrap gap-2">{others.map((d) => <span key={d.id} className="inline-flex items-center gap-2 rounded-xl border border-sand bg-white px-3 py-1.5 text-sm">
          {d.name}<span className="text-[11px] text-charcoal/50">{d.mine ? t('yours', 'لك') : t(`shared by ${d.owner ?? ''}`, `مشاركة من ${d.owner ?? ''}`)}</span>{pinButton(`dash:${d.id}`)}</span>)}</div>
      </section>}
    </div>}
  </div>;
}
