/**
 * Dashboards each manager builds (docs/sales/dashboard-builder.md and, since
 * 25 October 2026, docs/sales/dashboard-creation.md). A dashboard is made by
 * business type from blocks that follow its filters; the detailed card editor
 * stays as «بطاقة مخصصة». Every number opens the clients behind it, and every
 * client opens their timeline.
 */
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import './dashboardsStandard.css';
import { useNavigate } from 'react-router-dom';
import { ArrowDown, ArrowUp, Check, Copy, LayoutGrid, Loader2, Pencil, Plus, RefreshCw, Share2, Trash2, X } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import {
  dashboardsApi, type CardResult, type CardSpec, type Dashboard, type DashboardOptions, type DashboardsApi,
  DRILL_PAGE_SIZE, STALE, type DrillClient, type Ticket, type DrillPage, type ReportTap, type TimelineEvent,
} from '@/lib/dashboards/client';
import { MEASURES, fieldLabel, groupLabel, groupMembersLabel, kindLabel, sinceLabel, outcomeLabel, resultLabel, rowLabel, tapLabel, taskTypeLabel } from '@/lib/dashboards/labels';
import { CATALOG, MAX_RANGE_DAYS, TABS, cardsFor, catalogItem, copyCards, parsePeriod, periodDays, rangePeriod, type CatalogDashboard, type ComponentKey, type PresetPeriod, type TabKey, type TabPeriod } from '@/lib/dashboards/catalog';
import ClientPagination from './DashboardPagination';
import { FILTER_LABELS, blockCard, blockDef, blockSettings, blockTitle, dashPeriod, filtersOf, isBlock, newBlocks, type BlockDef, type BlockItem, type BlockKey, type DashItem, type DashSettings, type DashType } from '@/lib/dashboards/blocks';
import { BlockEditor, BlockPicker, SettingsForm, useAdCampaigns } from './BlockLibrary';
import CreateDashboard from './CreateDashboard';
import CardEditor from './CardEditor';
import { costPer, type MetaSpend } from '@/lib/metaInsights/client';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { TextField } from '@/components/ui/standard/Field';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { TaskPageBoundary } from '@/components/ui/standard/TaskPageHost';
import { TaskPage } from '@/components/ui/standard/TaskPage';
import { DataList } from '@/components/ui/standard/DataList';
import { formatFull, formatDate } from '@/components/ui/standard/dates';
import { useDashboardReaders } from './dashboardReaders';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { userFacingMessage, UserFacingError } from '@/components/ui/standard/UserFacingError';
import { DashboardSession, DashboardOutcome, useDashboardSession } from './DashboardSession';
import { useDashboardAuthority, useDashboardRead, useDashboardPrivate } from './dashboardPrivate';
import { DashboardPlace, useDashboardOpen, useDashboardPlace, useDashboardReturn } from './dashboardReturn';
import { useBackWithState } from '@/components/ui/standard/useBackWithState';


const num = (n: number, isAr: boolean) => n.toLocaleString(isAr ? 'ar-SA-u-nu-latn' : 'en-US');
const when = (iso: string | null | undefined, isAr: boolean) => iso ? formatFull(new Date(iso), new Date(), isAr ? 'ar' : 'en') : '—';
const err = (e: unknown) => (e instanceof Error ? e.message : String(e));

function useT() {
  const isAr = useAppStore((s) => s.language) === 'ar';
  return { isAr, t: (en: string, ar: string) => (isAr ? ar : en) };
}

function historyValue(value: unknown, isAr: boolean): string {
  if (value == null) return '—';
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return num(value, isAr);
  if (typeof value === 'boolean') return value ? isAr ? 'نعم' : 'Yes' : isAr ? 'لا' : 'No';
  if (Array.isArray(value)) return value.map((item) => historyValue(item, isAr)).join(isAr ? '، ' : ', ');
  if (typeof value === 'object') return Object.entries(value).map(([key, item]) => `${fieldLabel(key, isAr)}: ${historyValue(item, isAr)}`).join(' · ');
  return String(value);
}

// ------------------------------------------------------------------ timeline
function describe(e: TimelineEvent, isAr: boolean): string {
  const d = e.detail as Record<string, string | number | boolean | null>;
  switch (e.kind) {
    case 'whatsapp_in': case 'whatsapp_out': case 'whatsapp_staff': return String(d.text ?? d.template ?? '');
    case 'call_in': case 'call_out': return `${d.connected ? (isAr ? 'متصل' : 'Connected') : (isAr ? 'لم يتصل' : 'Not connected')}${d.seconds ? ` · ${Math.round(Number(d.seconds))}s` : ''}`;
    case 'task_created': case 'task_cancelled': case 'task_assigned': return `${taskTypeLabel(String(d.type ?? ''), isAr)}${d.reason ? ` · ${d.reason}` : ''}`;
    case 'task_done': return `${taskTypeLabel(String(d.type ?? ''), isAr)} · ${resultLabel(String(d.result ?? '—'), isAr)}`;
    case 'appointment': return `${d.date ? when(String(d.date), isAr) : ''} ${d.status ?? ''}`;
    case 'visit': case 'reservation': return String(d.result ?? d.status ?? '');
    case 'change': return `${fieldLabel(String(d.field), isAr)}: ${historyValue(d.before, isAr)} → ${historyValue(d.after, isAr)}`;
    default: return '';
  }
}

export function ClientTimeline({ clientId, name, api, onClose }: { clientId: string; name: string | null; api: DashboardsApi; onClose: () => void }) {
  const { isAr, t } = useT(), authority = useDashboardAuthority();
  const read = useCallback(() => api.timeline(clientId), [api, clientId]);
  const events = useDashboardRead(`timeline:${clientId}`, authority, read);
  const open = useDashboardOpen(`timeline:${clientId}`, !!events.data && !events.loading && !events.error);
  return <TaskPage title={`${name ?? t('Client', 'العميل')} · ${t('Timeline', 'السجل')}`} onClose={onClose}>
    <div className="dashboard-stack"><Button tone="secondary" onClick={() => open(`/model/clients/${clientId}`)}>{t('Open client', 'فتح العميل')}</Button>
      {!!events.error && <FailureBanner message={t('The timeline could not be loaded.', 'تعذّر تحميل السجل.')} attempt={events.attempt} placement="in-place" onRetry={() => events.reload().then(() => undefined)} />}
      {events.loading && <p role="status">{t('Loading…', 'جارٍ التحميل…')}</p>}
      {events.data && <DataList rows={events.data.map((event, index) => ({ id: `${event.source_id}-${event.kind}-${index}`, event }))}
        columns={[
          { key: 'kind', label: t('Activity', 'النشاط'), kind: 'text', primary: true, phone: 'title', value: (row) => kindLabel(row.event.kind, isAr) },
          { key: 'at', label: t('When', 'متى'), kind: 'text', phone: 'fact', value: (row) => when(row.event.at, isAr) },
          { key: 'by', label: t('By', 'بواسطة'), kind: 'text', phone: 'fact', value: (row) => row.event.by ?? '—' },
          { key: 'description', label: t('Details', 'التفاصيل'), kind: 'text', phone: 'fact', value: (row) => describe(row.event, isAr) },
        ]} empty={{ text: t('Nothing recorded yet.', 'لا شيء مسجّل بعد.') }} />}
    </div>
  </TaskPage>;
}

// ------------------------------------------------------------------ card
function Bars({ rows, labelOf, onPick, ofTotal }: { rows: CardResult['rows']; labelOf: (k: string, l: string | null) => string; onPick: (k: string) => void; ofTotal?: number }) {
  const { isAr } = useT();
  const max = Math.max(1, ...rows.map((r) => r.value));
  return <div className="space-y-1">{rows.map((r) => <Button tone="quiet" key={r.key} type="button" onClick={() => onPick(r.key)} fullWidth className="dashboard-bar-button w-full grid grid-cols-[minmax(0,10rem)_1fr_auto] items-center gap-2 text-start text-[16px] hover:bg-cream rounded-lg px-1">
    <span className="dashboard-bar-label" title={labelOf(r.key, r.label)}>{labelOf(r.key, r.label)}</span>
    <span className="h-2.5 rounded-full bg-sand/40 overflow-hidden"><span className="block h-full bg-copper" style={{ width: `${Math.round((r.value / max) * 100)}%` }} /></span>
    <span className="tabular-nums text-[13px] font-semibold">{num(r.value, isAr)}{ofTotal ? <span className="text-[color:var(--standard-earth)] font-normal"> · {Math.round((r.value / Math.max(1, ofTotal)) * 100)}%</span> : r.clients !== r.value ? <span className="text-[color:var(--standard-earth)] font-normal"> · {num(r.clients, isAr)}</span> : null}</span>
  </Button>)}</div>;
}

function Trend({ rows, onPick }: { rows: CardResult['rows']; onPick: (k: string) => void }) {
  const { isAr } = useT();
  const sorted = [...rows].sort((a, b) => a.key.localeCompare(b.key));
  const max = Math.max(1, ...sorted.map((row) => row.value));
  return <div className="dashboard-stack">{sorted.map((row) => <Button tone="quiet" fullWidth key={row.key} onClick={() => onPick(row.key)} className="dashboard-rich-button dashboard-trend-button">
    <span>{/^\d{4}-\d{2}-\d{2}$/.test(row.key) ? formatDate(row.key, new Date(), isAr ? 'ar' : 'en') : row.key}</span>
    <span className="dashboard-trend-value"><span className="dashboard-trend-track"><span style={{ width: `${Math.max(4, Math.round((row.value / max) * 96))}%` }} /></span><bdi>{num(row.value, isAr)}</bdi></span>
  </Button>)}</div>;
}

function Journey({ rows, total, onPick }: { rows: CardResult['rows']; total: number; onPick: (k: string) => void }) {
  const { isAr, t } = useT();
  const byType = new Map<string, CardResult['rows']>();
  rows.forEach((r) => { const type = r.key.split('|')[0] ?? ''; byType.set(type, [...(byType.get(type) ?? []), r]); });
  const types = [...byType.entries()].map(([type, rs]) => ({ type, rs: rs.sort((a, b) => b.value - a.value), clients: Math.max(...rs.map((r) => r.clients)) }))
    .sort((a, b) => (a.type === 'none' ? 1 : b.type === 'none' ? -1 : b.rs.reduce((n, r) => n + r.value, 0) - a.rs.reduce((n, r) => n + r.value, 0)));
  return <div className="space-y-3 text-[16px]">
    <p className="text-[13px] text-[color:var(--standard-earth)]">{t(`${num(total, isAr)} clients → the tasks created for them → what happened to those tasks. A client can be on several branches.`,
      `${num(total, isAr)} عميل ← المهام التي أنشئت لهم ← ماذا حدث لها. قد يظهر العميل في أكثر من فرع.`)}</p>
    {types.map(({ type, rs }) => <div key={type} className="grid sm:grid-cols-[12rem_1fr] gap-2 items-start">
      <div className={`rounded-xl px-3 py-2 ${type === 'none' ? 'bg-sand/30 text-[color:var(--standard-earth)]' : 'bg-copper/10 text-chocolate'}`}>
        <b className="block">{type === 'none' ? t('No task', 'بدون مهمة') : taskTypeLabel(type, isAr)}</b>
        <span className="text-[13px]">{num(rs.reduce((n, r) => n + r.value, 0), isAr)} {type === 'none' ? t('clients', 'عميل') : t('tasks', 'مهمة')}</span>
      </div>
      {type !== 'none' && <div className="space-y-1">{rs.map((r) => <Button tone="quiet" key={r.key} type="button" onClick={() => onPick(r.key)} fullWidth className="dashboard-rich-button w-full flex justify-between gap-2 rounded-lg border border-sand px-2 py-1 hover:bg-cream text-start">
        <span>{rowLabel({ measure: 'journey', breakdown: 'none' }, r.key, null, isAr).split(' → ')[1]}</span>
        <span className="tabular-nums text-[13px] font-semibold">{num(r.value, isAr)} <span className="font-normal text-[color:var(--standard-earth)]">· {num(r.clients, isAr)} {t('clients', 'عميل')}</span></span>
      </Button>)}</div>}
      {type === 'none' && <Button tone="quiet" type="button" className="text-[13px] text-[color:var(--standard-earth)] hover:underline text-start" onClick={() => rs[0] && onPick(rs[0].key)}>{t('Show these clients', 'عرض هؤلاء العملاء')}</Button>}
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
    <div><b className="text-[16px] text-chocolate">{title}</b><p className="text-[13px] text-[color:var(--standard-earth)]">{hint}</p></div>{body}</div>;
  return <div className="space-y-3">
    <Button tone="quiet" type="button" onClick={() => onPick('0_all')} className={`rounded-xl px-3 py-2 text-start ${active === '0_all' ? 'bg-chocolate text-white' : 'bg-copper/10 text-chocolate hover:bg-copper/20'}`}>
      <span className="text-2xl font-bold tabular-nums">{num(total, isAr)}</span> <span className="text-[16px]">{t('clients in the group', 'عميل في المجموعة')}</span></Button>
    <div className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
      {block(t('What they tapped', 'ماذا ضغطوا'), t('Bot buttons after joining the group · clients', 'أزرار البوت بعد دخول المجموعة · عملاء'),
        taps.length ? <Bars rows={asClients(taps)} labelOf={labelOf} onPick={onPick} ofTotal={total} /> : <p className="text-[13px] text-[color:var(--standard-earth)]">{t('No taps.', 'لا ضغطات.')}</p>)}
      {block(t('What happened in the app', 'ماذا حدث في التطبيق'), t('Tasks created for them since · clients', 'المهام التي أنشئت لهم منذ ذلك · عملاء'),
        <Bars rows={asClients(tasks)} labelOf={labelOf} onPick={onPick} ofTotal={total} />)}
      {block(t('How the tasks ended', 'نتائج المهام'), t('Tasks · clients', 'مهام · عملاء'),
        outcomes.length ? <Bars rows={outcomes} labelOf={labelOf} onPick={onPick} /> : <p className="text-[13px] text-[color:var(--standard-earth)]">{t('No tasks yet.', 'لا مهام بعد.')}</p>)}
    </div>
  </div>;
}

/** A client's taps as chips, repeats folded into ×n; hover shows the label and when. */
function TapChips({ taps }: { taps: ReportTap[] }) {
  const { isAr } = useT();
  const folded: { tap: ReportTap; n: number }[] = [];
  for (const tap of taps) { const last = folded[folded.length - 1]; if (last && last.tap.tap === tap.tap) last.n += 1; else folded.push({ tap, n: 1 }); }
  if (!folded.length) return <span className="text-[color:var(--standard-earth)]">—</span>;
  return <span className="flex flex-wrap gap-1">{folded.map(({ tap, n }, i) => <span key={`${tap.at}-${i}`} title={`${tap.label ?? ''} · ${when(tap.at, isAr)}`}
    className="rounded-full bg-copper/10 text-chocolate px-2 py-0.5 text-[13px] whitespace-nowrap">{tapLabel(tap.tap, isAr)}{n > 1 ? ` ×${n}` : ''}</span>)}</span>;
}

const outcomeTone = (o: string) => (o === 'overdue' ? 'text-[color:var(--standard-danger)]' : o === 'cancelled' ? 'text-[color:var(--standard-earth)]' : o === 'open' ? 'text-[color:var(--standard-earth)]' : 'text-[color:var(--standard-success)]');

/**
 * Under an «ads» funnel: Meta's spend for the same ads and period, and what each
 * step cost (docs/ad-attribution.md). «Everyone who came from an ad» uses the
 * whole account's spend. Nothing shows until Meta's numbers are imported.
 */
function AdCosts({ card, res }: { card: CardSpec; res: CardResult }) {
  const { isAr, t } = useT();
  const readers = useDashboardReaders();
  const [spend, setSpend] = useState<MetaSpend | null>(null);
  const g = card.group;
  const key = JSON.stringify([g.in_period, g.ad_tag_ids, g.campaign_ids, res.from, res.to]);
  useEffect(() => {
    let live = true; setSpend(null);
    const group = g.in_period ? {} : { ad_tag_ids: g.ad_tag_ids ?? [], campaign_ids: g.campaign_ids ?? [] };
    readers.spend(group, res.from, res.to).then((r) => { if (live) setSpend(r); }, () => { if (live) setSpend(null); });
    return () => { live = false; };
  }, [key, readers]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!spend?.covered || !spend.updated_at) return null;
  let fmt: Intl.NumberFormat;
  try { fmt = new Intl.NumberFormat(isAr ? 'ar-SA-u-nu-latn' : 'en-US', { style: 'currency', currency: spend.currency || 'SAR', maximumFractionDigits: 2 }); }
  catch { fmt = new Intl.NumberFormat(isAr ? 'ar-SA-u-nu-latn' : 'en-US', { maximumFractionDigits: 2 }); }
  const money = (v: number | null) => (v == null ? '—' : fmt.format(v));
  const step = (k: string) => res.rows.find((r) => r.key === k)?.clients;
  const items: [string, string][] = [
    [t('Meta spend', 'صرف Meta'), money(spend.spend)],
    [t('per client', 'لكل عميل'), money(costPer(spend.spend, step('1_in_group')))],
    [t('per booking', 'لكل موعد'), money(costPer(spend.spend, step('5_booked')))],
    [t('per visit', 'لكل زيارة'), money(costPer(spend.spend, step('6_visited')))],
    [t('per reservation', 'لكل حجز'), money(costPer(spend.spend, step('7_reserved')))],
  ];
  return <p className="text-[13px] text-[color:var(--standard-earth)] flex flex-wrap gap-x-3 gap-y-1" title={`${t('Meta numbers updated', 'آخر تحديث لأرقام Meta')} ${when(spend.updated_at, isAr)}`}>
    {items.map(([l, v]) => <span key={l}>{l}: <b className="tabular-nums text-chocolate">{v}</b></span>)}
    {spend.scope === 'account' && <span className="text-[color:var(--standard-earth)]">{t('(whole ad account)', '(كامل الحساب الإعلاني)')}</span>}
  </p>;
}

export function CardView({ card, api, editable, onEdit, onRemove, onDuplicate, actions, note }: { card: CardSpec; api: DashboardsApi; editable: boolean; onEdit: () => void; onRemove: () => void;
  onDuplicate?: () => void; actions?: ReactNode; note?: ReactNode }) {
  const { isAr, t } = useT();
  const surface = useRef<HTMLElement>(null);
  const placeKey = `card:${JSON.stringify(card)}`;
  const returning = useDashboardReturn(placeKey, () => surface.current ?? document);
  const [place, setPlace] = useDashboardPlace<{ drill: { key: string; page: number } | null; timelineId: string | null }>(placeKey, () => ({ drill: null, timelineId: null }));
  const [res, setRes] = useState<CardResult | null>(null);
  const [error, setError] = useState(''), [failureCount, setFailureCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const cardSeq = useRef(0), drillSeq = useRef(0);
  const [drill, setDrill] = useState<{ key: string; page: number; data: DrillPage | null } | null>(null);
  // A remembered id becomes visible only if a fresh authorized drill still contains that client.
  const timeline = drill?.data?.clients.find((client) => client.client_id === place.timelineId) ?? null;
  const load = useCallback((ticket: Ticket = { cancelled: false }) => {
    const seq = ++cardSeq.current; drillSeq.current++;
    const current = () => !ticket.cancelled && seq === cardSeq.current;
    setLoading(true); setError(''); setRes(null); setDrill(null);
    api.card(card, ticket).then((r) => { if (current()) setRes(r); }, (e) => { if (current() && err(e) !== STALE) { setError(err(e)); setFailureCount((count) => count + 1); } })
      .finally(() => { if (current()) setLoading(false); });
  }, [api, card]);
  useEffect(() => { const ticket = { cancelled: false }; load(ticket); return () => { ticket.cancelled = true; cardSeq.current++; drillSeq.current++; }; }, [load]);
  const openDrill = (key: string, page: number) => {
    const seq = ++drillSeq.current; setError('');
    setPlace((old) => ({ ...old, drill: { key, page } }));
    setDrill({ key, page, data: null });
    api.drill(card, key, page, res ? { from: res.from, to: res.to } : undefined)
      .then((data) => { if (seq === drillSeq.current) { setDrill({ key, page, data }); setPlace((old) => old.timelineId && !data.clients.some((client) => client.client_id === old.timelineId) ? { ...old, timelineId: null } : old); } }, (e) => { if (seq === drillSeq.current) { setError(err(e)); setFailureCount((count) => count + 1); } });
  };
  const pickKey = (key: string) => { setPlace((old) => ({ ...old, timelineId: null })); openDrill(key, 1); };
  const isReport = card.measure === 'report';
  const since = sinceLabel(card.group, isAr);
  // "How many" only when it differs between clients (a funnel or group row is always 1)
  const showCount = !!drill?.data?.clients.some((c) => c.n > 1);
  useEffect(() => { if (res) { if (place.drill) openDrill(place.drill.key, place.drill.page); else if (card.measure === 'report') pickKey('0_all'); } }, [res]); // eslint-disable-line react-hooks/exhaustive-deps
  const label = (k: string, l: string | null) => (card.measure === 'funnel' && k === '1_in_group' ? groupMembersLabel(card.group, isAr) : rowLabel(card, k, l, isAr));
  const first = res?.rows.find((r) => r.key === '1_in_group')?.value ?? res?.clients ?? 0;
  return <section ref={surface} className={`card p-4 space-y-3 ${isReport ? 'lg:col-span-2' : ''}`}>
    <div className="dashboard-card-heading">
      <div><h4 className="font-bold text-chocolate">{card.title || t('Untitled card', 'بطاقة بدون عنوان')}</h4>
        <p className="text-[13px] text-[color:var(--standard-earth)]">{groupLabel(card.group, isAr)} · {isAr ? MEASURES[card.measure][1] : MEASURES[card.measure][0]}
          {res ? ` · ${num(res.clients, isAr)} ${t('clients', 'عميل')} · ${when(res.from, isAr)} – ${when(res.to, isAr)}` : ''}</p>{note}</div>
      <span className="flex items-center gap-2 text-[color:var(--standard-earth)]">
        <IconButton label={t('Refresh', 'تحديث')} onClick={() => { setPlace({ drill: null, timelineId: null }); load(); }} icon={<RefreshCw size={14} className={loading ? 'animate-spin' : ''} />} />
        {onDuplicate && <IconButton label={t('Duplicate', 'نسخ')} onClick={onDuplicate} icon={<Copy size={14} />} />}
        {actions}
        {editable && <><IconButton label={t('Edit', 'تعديل')} onClick={onEdit} icon={<Pencil size={14} />} />
          <IconButton label={t('Remove', 'حذف')} onClick={onRemove} icon={<Trash2 size={14} />} /></>}
      </span>
    </div>
    {error && <FailureBanner message={t('The report could not be loaded.', 'تعذّر تحميل التقرير.')} attempt={failureCount} placement="in-place" onRetry={() => { if (drill) openDrill(drill.key, drill.page); else load(); }} />}
    {!res && !error && <p className="text-[16px] text-[color:var(--standard-earth)] flex items-center gap-2"><Loader2 size={14} className="animate-spin" />{t('Counting…', 'جارٍ الحساب…')}</p>}
    {res && (card.view === 'report' || isReport ? <ReportSummary rows={res.rows} total={res.clients} active={drill?.key ?? null} labelOf={label} onPick={pickKey} />
      : card.view === 'number'
      ? <Button tone="quiet" type="button" className="text-start" onClick={() => pickKey(res.rows[0]?.key ?? 'all')}><span className="text-[28px] font-bold text-chocolate tabular-nums">{num(card.measure === 'clients' ? res.clients : res.rows.reduce((n, r) => n + r.value, 0), isAr)}</span></Button>
      : card.view === 'trend' ? <Trend rows={res.rows} onPick={pickKey} />
      : card.view === 'journey' ? <Journey rows={res.rows} total={res.clients} onPick={pickKey} />
      : card.view === 'funnel' ? <Bars rows={res.rows} labelOf={label} onPick={pickKey} ofTotal={first} />
      : card.view === 'table' ? <DataList rows={res.rows.map((row) => ({ ...row, id: row.key }))} columns={[
          { key: 'label', label: t('Group', 'المجموعة'), kind: 'text', primary: true, phone: 'title', value: (row) => label(row.key, row.label) },
          { key: 'value', label: t('How many', 'العدد'), kind: 'number', phone: 'number' },
          { key: 'clients', label: t('Clients', 'العملاء'), kind: 'number', phone: 'fact' },
        ]} onOpen={(row) => pickKey(row.key)} empty={{ text: t('Nothing in this period.', 'لا شيء في هذه الفترة.') }} />
      : <Bars rows={res.rows} labelOf={label} onPick={pickKey} />)}
    {res && card.group.kind === 'ads' && card.measure === 'funnel' && <AdCosts card={card} res={res} />}
    {res && !res.rows.length && <p className="text-[16px] text-[color:var(--standard-earth)]">{(card.group.kind === 'ads' && !card.group.in_period && !card.group.ad_tag_ids?.length && !card.group.campaign_ids?.length)
      ? t('Edit the card to choose which ads.', 'عدّل البطاقة لاختيار الإعلانات.') : t('Nothing in this period.', 'لا شيء في هذه الفترة.')}</p>}
    {drill && <div className="rounded-xl border border-sand p-3 space-y-2">
      <div className="flex items-center justify-between text-[13px]"><b>{label(drill.key, res?.rows.find((r) => r.key === drill.key)?.label ?? null)}</b>
        {isReport ? (drill.key !== '0_all' && <Button tone="quiet" type="button" className="text-[color:var(--standard-earth)] hover:underline" onClick={() => pickKey('0_all')}>{t('Show everyone', 'عرض الجميع')}</Button>)
          : <IconButton label={t('Close', 'إغلاق')} onClick={() => { setPlace({ drill: null, timelineId: null }); setDrill(null); }} icon={<X size={14} />} />}</div>
      {!drill.data ? <p role="status">{t('Loading clients…', 'جارٍ تحميل العملاء…')}</p> : <div className="dashboard-stack">
        <DataList rows={drill.data.clients.map((client) => ({ ...client, id: client.client_id }))} onOpen={(client) => { returning.capture(); setPlace((old) => ({ ...old, timelineId: client.client_id })); }} columns={[
          { key: 'name', label: t('Client', 'العميل'), kind: 'text', primary: true, phone: 'title', value: (client) => client.name ?? '—' },
          { key: 'stage', label: t('Stage and owner', 'المرحلة والمسؤول'), kind: 'text', phone: 'fact', value: (client) => [client.stage, client.status, client.owner].filter(Boolean).join(' · ') || '—' },
          ...(isReport ? [
            { key: 'taps', label: t('What they tapped', 'ماذا ضغط'), kind: 'text' as const, phone: 'fact' as const, render: (client: DrillClient) => <TapChips taps={client.taps ?? []} /> },
            { key: 'tasks', label: t('Tasks and results', 'المهام ونتائجها'), kind: 'text' as const, phone: 'fact' as const, render: (client: DrillClient) => <>{client.tasks?.length ? <ul>{client.tasks.map((task) => <li key={task.id}>{taskTypeLabel(task.type, isAr)} → <span className={outcomeTone(task.outcome)}>{outcomeLabel(task.outcome, isAr)}</span><span className="block">{task.rep ?? t('Unassigned', 'غير مسندة')} · {when(task.at, isAr)}</span></li>)}</ul> : t('No task', 'بدون مهمة')}{since && client.since && <span className="block">{since}: {when(client.since, isAr)}</span>}</> },
          ] : [
            { key: 'since', label: since || t('Since', 'منذ'), kind: 'text' as const, phone: 'fact' as const, value: (client: DrillClient) => since && client.since ? when(client.since, isAr) : '—' },
            ...(showCount ? [{ key: 'n', label: t('How many', 'كم مرة'), kind: 'number' as const, phone: 'number' as const }] : []),
          ]),
        ]} empty={{ text: t('No clients.', 'لا عملاء.') }} />
        {!drill.data.total && <p className="text-[13px] text-[color:var(--standard-earth)]">{t('No clients.', 'لا عملاء.')}</p>}
        {drill.data.total > DRILL_PAGE_SIZE && (() => {
          const total = drill.data.total, pageCount = Math.ceil(total / DRILL_PAGE_SIZE), page = drill.page;
          return <ClientPagination page={page} pageSize={DRILL_PAGE_SIZE} pageCount={pageCount} total={total}
            start={(page - 1) * DRILL_PAGE_SIZE + 1} end={Math.min(page * DRILL_PAGE_SIZE, total)} isAr={isAr} hidePageSize
            label={t('Client pages', 'صفحات العملاء')} onPageSizeChange={() => undefined}
            onPageChange={(p) => { if (Number.isFinite(p)) openDrill(drill.key, Math.min(Math.max(Math.trunc(p), 1), pageCount)); }} />;
        })()}</div>}
    </div>}
    {timeline && <ClientTimeline clientId={timeline.client_id} name={timeline.name} api={api} onClose={() => { setPlace((old) => ({ ...old, timelineId: null })); returning.restore(); }} />}
  </section>;
}

// ------------------------------------------------------------------ editor
// ------------------------------------------------------------------ a block of a dashboard made by type
/** The app's reports a dashboard can hold; `campaign` reaches the blocks that follow one. */
export type Slots = Partial<Record<ComponentKey, (period: TabPeriod, opts?: { campaign?: string | null }) => ReactNode>>;

/** Which of the dashboard's filters a block follows, in words. */
function FollowsNote({ def, own }: { def: BlockDef; own: boolean }) {
  const { isAr, t } = useT();
  return <p className="text-[13px] text-[color:var(--standard-earth)] flex flex-wrap items-center gap-1">
    {own && <span className="rounded-full bg-amber-50 text-amber-800 px-1.5">{t('Own filter', 'فلتر خاص')}</span>}
    {def.uses.length ? `${t('Follows', 'يتبع')}: ${def.uses.map((f) => (isAr ? FILTER_LABELS[f][1] : FILTER_LABELS[f][0])).join(isAr ? '، ' : ', ')}`
      : t('Keeps its own filters', 'له فلاتره الخاصة')}</p>;
}

/** One block: a card the database counts for the dashboard's filters, or one of the app's reports. */
export function BlockView({ item, settings, api, slots, actions }: { item: BlockItem; settings: DashSettings; api: DashboardsApi; slots: Slots; actions: ReactNode }) {
  const { isAr, t } = useT();
  const def = blockDef(item.block);
  const key = JSON.stringify(settings);
  const card = useMemo(() => blockCard(item, settings, isAr), [item, key, isAr]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!def) return <section className="card p-4 text-[16px] text-[color:var(--standard-earth)] flex justify-between gap-2">{t('This block is no longer available.', 'هذه البطاقة لم تعد متاحة.')}<span className="flex gap-2">{actions}</span></section>;
  const note = <FollowsNote def={def} own={!!item.settings} />;
  // a campaign with no linked ad has no people to count (an empty ad list would read as "not chosen yet")
  const noLinkedAds = def.card?.group === 'ads' && !!settings.campaign && !settings.campaign_tags?.length;
  if (card && !noLinkedAds) return <CardView card={card} api={api} editable={false} onEdit={() => undefined} onRemove={() => undefined} actions={actions} note={note} />;
  const slot = def.component ? slots[def.component] : undefined;
  return <section className="card p-4 space-y-3 lg:col-span-2 min-w-0">
    <div className="dashboard-card-heading">
      <div><h4 className="font-bold text-chocolate">{blockTitle(item, isAr)}</h4>{note}</div>
      <span className="flex items-center gap-2 text-[color:var(--standard-earth)]">{actions}</span>
    </div>
    {noLinkedAds ? <p className="text-[16px] text-[color:var(--standard-earth)]">{t(`No customer has arrived from the ads of ${settings.campaign_name ?? 'this campaign'} yet.`,
      `لم يصل عميل من إعلانات ${settings.campaign_name ?? 'هذه الحملة'} بعد.`)}</p>
      : slot ? <DashboardPlace name={`block:${item.id}:${key}`}>{slot(dashPeriod(settings), { campaign: settings.campaign ?? null })}</DashboardPlace>
      : <p className="text-[16px] text-[color:var(--standard-earth)]">{t('Not available for your account.', 'غير متاحة لحسابك.')}</p>}
  </section>;
}

// ------------------------------------------------------------------ a dashboard someone built
const newCard = (): CardSpec => ({ id: crypto.randomUUID(), title: '', group: { kind: 'all' }, period: { preset: '7d' }, measure: 'tasks', breakdown: 'status', view: 'bars' });
const MAX_ITEMS = 24;

/**
 * A built dashboard, open on the page: its owner edits it here; others see it
 * and can copy it. Its filters apply to every block; any block can be edited
 * (name, what it shows, its own filter). Builder cards keep their own settings.
 */
function BuiltDashboard({ dash, api, options, slots, available, controls, focus, onChange, onDelete, onCopy }: {
  dash: Dashboard; api: DashboardsApi; options: DashboardOptions | null; slots: Slots; available: (b: BlockDef) => boolean; controls: ReactNode; focus?: boolean;
  onChange: (d: Dashboard) => void; onDelete: () => void; onCopy: () => void | Promise<void>;
}) {
  const { t } = useT(), session = useDashboardSession(), returning = useDashboardReturn();
  const [editing, setEditing] = useState<CardSpec | null>(null), [adding, setAdding] = useState(false), [editingBlock, setEditingBlock] = useState<string | null>(null);
  const [draft, setDraft] = useDashboardPrivate(`dashboard-fields:${dash.id}`, () => ({ name: dash.name, settings: dash.settings ?? {} }));
  const [saving, setSaving] = useState(false), [saved, setSaved] = useState(false), [error, setError] = useState('');
  const [sharing, setSharing] = useState<boolean | null>(null), [latest, setLatest] = useState<Dashboard | null>(null);
  const lock = useRef(false), feedback = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (feedback.current) clearTimeout(feedback.current); }, []);
  const settings = draft.settings, type: DashType = settings.type ?? 'mixed';
  const blocks = dash.cards.filter(isBlock), filters = filtersOf(dash.cards);
  const campaigns = useAdCampaigns(api, filters.includes('campaign') || !!editingBlock);
  const blocked = saving || !!session?.blocked || !!latest;
  const save = async (patch: Partial<Dashboard>) => {
    if (lock.current || session?.blocked || latest) return false;
    const next = { ...dash, ...patch };
    if (!dash.mine) { onChange(next); return true; } // shared filters remain local, as before
    lock.current = true; setSaving(true); setError(''); setSaved(false);
    try {
      const current = (await api.list()).find((row) => row.id === dash.id);
      if (!current?.mine) throw new UserFacingError(t('This dashboard is no longer editable. Reload the dashboards.', 'لم تعد هذه اللوحة قابلة للتعديل. أعد تحميل اللوحات.'));
      const content = (row: Dashboard) => JSON.stringify([row.name, row.shared, row.cards, row.settings ?? {}]);
      if (content(current) !== content(dash)) {
        setLatest(current);
        throw new UserFacingError(t('The dashboard changed since it was opened. Review the current version before making another change.', 'تغيّرت اللوحة منذ فتحها. راجع النسخة الحالية قبل إجراء تغيير آخر.'));
      }
      const ack = await api.save(next);
      onChange({ ...next, ...ack });
      setSaved(true); if (feedback.current) clearTimeout(feedback.current); feedback.current = setTimeout(() => setSaved(false), 2000);
      return true;
    } catch (reason) { setError(userFacingMessage(reason, t('The change could not be saved. Your draft is still here.', 'تعذّر حفظ التغيير. مسودتك ما زالت هنا.'))); throw reason; }
    finally { lock.current = false; setSaving(false); }
  };
  const attempt = (patch: Partial<Dashboard>) => { void save(patch).catch(() => undefined); };
  const putCard = (card: CardSpec) => save({ cards: dash.cards.some((row) => row.id === card.id) ? dash.cards.map((row) => row.id === card.id ? card : row) : [...dash.cards, card] });
  const removeItem = (id: string) => save({ cards: dash.cards.filter((row) => row.id !== id) }).then(() => undefined);
  const placed = new Set(blocks.map((block) => block.block));
  const toggleBlock = (key: BlockKey) => attempt({ cards: placed.has(key) ? dash.cards.filter((row) => !(isBlock(row) && row.block === key)) : [...dash.cards, ...newBlocks([key])] });
  const putBlock = (block: BlockItem) => save({ cards: dash.cards.map((row) => row.id === block.id ? block : row) });
  const closeEditor = () => { setEditing(null); setEditingBlock(null); returning.restore(); };
  const box = useRef<HTMLElement>(null);
  useEffect(() => { if (focus) box.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, [focus]);
  return <section ref={box} className="dashboard-built dashboard-stack" aria-label={dash.name}>
    <div className="dashboard-heading">
      {dash.mine ? <TextField label={t('Dashboard name', 'اسم اللوحة')} value={draft.name} maxLength={80} required disabled={blocked}
        onChange={(name) => setDraft((old) => ({ ...old, name }))} validate={(name) => name.trim() ? undefined : t('Enter the name.', 'اكتب الاسم.')}
        onBlur={() => { if (draft.name.trim() && draft.name.trim() !== dash.name) attempt({ name: draft.name.trim() }); }} />
        : <div><h3 className="dashboard-section-label">{dash.name}</h3>{dash.owner && <p className="dashboard-note">{dash.owner}</p>}</div>}
      {dash.mine && <Button tone="secondary" disabled={blocked} aria-pressed={dash.shared} onClick={() => setSharing(!dash.shared)}><Share2 />{dash.shared ? t('Shared with the team', 'مشاركة مع الفريق') : t('Share with the team', 'مشاركة مع الفريق')}</Button>}
      {!dash.mine && <Button tone="secondary" disabled={blocked} onClick={onCopy}><Copy />{t('Make my own copy', 'انسخها لأعدّلها')}</Button>}
      <span className="dashboard-actions">{dash.mine && <Button tone="quiet" disabled={blocked} onClick={onDelete}><Trash2 />{t('Delete dashboard', 'حذف اللوحة')}</Button>}{controls}</span>
    </div>
    {saved && <p role="status">{t('Saved', 'تم الحفظ')}</p>}
    {saving && <p role="status">{t('Saving…', 'جارٍ الحفظ…')}</p>}
    {error && <p role="alert" className="dashboard-error">{error}</p>}
    {latest && <section className="dashboard-outcome"><p>{t(`Current version: ${latest.name}. Using it replaces this dashboard's name and filter draft. Card editor drafts remain private until closed.`, `النسخة الحالية: ${latest.name}. استخدامها يستبدل مسودة اسم اللوحة وفلاترها. تبقى مسودة محرر البطاقة خاصة حتى إغلاقه.`)}</p>
      <Button tone="secondary" onClick={() => { onChange(latest); setDraft({ name: latest.name, settings: latest.settings ?? {} }); setLatest(null); setError(''); }}>{t('Use current version', 'استخدام النسخة الحالية')}</Button>
    </section>}
    <ConfirmAction open={sharing !== null} onClose={() => setSharing(null)} title={sharing ? t('Share dashboard', 'مشاركة اللوحة') : t('Stop sharing dashboard', 'إيقاف مشاركة اللوحة')}
      consequence={sharing ? t('People with dashboard access can see this dashboard and its reports. Your other dashboards remain private.', 'سيستطيع من لديهم صلاحية اللوحات مشاهدة هذه اللوحة وتقاريرها. تبقى لوحاتك الأخرى خاصة.') : t('Other people will no longer see this dashboard through the shared list.', 'لن يعود الآخرون قادرين على مشاهدة هذه اللوحة من قائمة اللوحات المشتركة.')}
      actionLabel={sharing ? t('Share dashboard', 'مشاركة اللوحة') : t('Stop sharing', 'إيقاف المشاركة')} onConfirm={async () => { if (sharing !== null && !await save({ shared: sharing })) throw new UserFacingError(t('Review the previous change first.', 'راجع التغيير السابق أولاً.')); }} />
    {!!filters.length && <fieldset disabled={blocked} className="dashboard-stack dashboard-filter-box"><legend className="dashboard-field__label">{t('Dashboard filters: every block follows them', 'فلاتر اللوحة: تتبعها كل البطاقات')}</legend>
      {!dash.mine && <p className="dashboard-note">{t('Your changes here are not saved because this is a shared dashboard.', 'تغييراتك هنا لا تُحفظ لأن هذه لوحة مشتركة.')}</p>}
      <SettingsForm settings={settings} onChange={(settings) => { setDraft((old) => ({ ...old, settings })); attempt({ settings }); }} filters={filters} options={options} campaigns={campaigns} />
    </fieldset>}
    <div className="dashboard-card-grid">{dash.cards.map((item) => <div key={item.id} data-standard-row={item.id} className={isBlock(item) ? blockDef(item.block)?.component || (item.measure ?? blockDef(item.block)?.card?.measure) === 'report' ? 'dashboard-card-grid__wide' : undefined : item.measure === 'report' ? 'dashboard-card-grid__wide' : undefined}>
      {isBlock(item) ? <BlockView item={item} settings={blockSettings(item, settings)} api={api} slots={slots} actions={<>
        {dash.mine && blockDef(item.block) && <IconButton label={t('Edit', 'تعديل')} icon={<Pencil />} disabled={blocked} onClick={() => { returning.capture(); setEditingBlock(item.id); }} />}
        {dash.mine && <IconButton label={t('Remove', 'حذف')} icon={<Trash2 />} disabled={blocked} onClick={() => { void removeItem(item.id).catch(() => undefined); }} />}
      </>} /> : <CardView card={item} api={api} editable={dash.mine && !blocked} onEdit={() => { returning.capture(); setEditing(item); }} onRemove={() => { void removeItem(item.id).catch(() => undefined); }}
        onDuplicate={dash.mine && dash.cards.length < MAX_ITEMS && !blocked ? () => attempt({ cards: [...dash.cards, { ...item, id: crypto.randomUUID(), title: `${item.title} (2)` }] }) : undefined} />}
    </div>)}</div>
    {editing && <CardEditor initial={editing} options={options} onSave={putCard} onCancel={closeEditor} />}
    {editingBlock && (() => { const item = blocks.find((row) => row.id === editingBlock); return item ? <BlockEditor item={item} settings={settings} options={options} campaigns={campaigns} onApply={putBlock} onClose={closeEditor} /> : null; })()}
    {!dash.cards.length && <p>{t('This dashboard is empty.', 'هذه اللوحة فارغة.')}</p>}
    {dash.mine && <div className="dashboard-actions"><Button tone="secondary" aria-expanded={adding} disabled={blocked} onClick={() => setAdding((value) => !value)}><LayoutGrid />{t('Add or remove blocks', 'إضافة أو إزالة بطاقات')}</Button>
      <Button tone="secondary" disabled={blocked || dash.cards.length >= MAX_ITEMS} onClick={() => { returning.capture(); setAdding(false); setEditing(newCard()); }}><Plus />{t('Custom card', 'بطاقة مخصصة')}</Button>
    </div>}
    {adding && dash.mine && <fieldset disabled={blocked} className="dashboard-stack dashboard-filter-box"><div className="dashboard-heading"><p>{t('Tick the blocks to show; untick to remove.', 'اختر البطاقات لعرضها، وألغِ الاختيار لإزالتها.')}</p><Button tone="secondary" onClick={() => setAdding(false)}>{t('Done', 'تم')}</Button></div>
      <BlockPicker type={type} selected={placed} onToggle={toggleBlock} available={available} full={dash.cards.length >= MAX_ITEMS} />
    </fieldset>}
  </section>;
}

// ------------------------------------------------------------------ a ready-made dashboard

function ReadyDashboard({ d, period, api, slots, controls }: { d: CatalogDashboard; period: TabPeriod; api: DashboardsApi; slots: Slots; controls: ReactNode }) {
  const { isAr } = useT();
  const cards = useMemo(() => cardsFor(d, period), [d, period]);
  return <DashboardPlace name={`ready:${d.id}:${period}`}><section className="space-y-3 rounded-2xl border border-sand/60 bg-cream/30 p-3 sm:p-4" aria-label={isAr ? d.ar : d.en}>
    <div className="flex flex-wrap items-start gap-3">
      <div className="min-w-0"><h3 className="text-lg font-bold text-chocolate">{isAr ? d.ar : d.en}</h3><p className="text-[13px] text-[color:var(--standard-earth)]">{isAr ? d.aboutAr : d.aboutEn}</p></div>
      <span className="ms-auto flex items-center gap-2">{controls}</span>
    </div>
    {d.component ? slots[d.component]?.(period) : <div className="grid gap-4 lg:grid-cols-2">{cards.map((c) => <CardView key={c.id} card={c} api={api} editable={false} onEdit={() => undefined} onRemove={() => undefined} />)}</div>}
  </section></DashboardPlace>;
}

// ------------------------------------------------------------------ the page
const PERIODS: { key: PresetPeriod; en: string; ar: string }[] = [
  { key: 'today', en: 'Today', ar: 'اليوم' }, { key: '7d', en: '7 days', ar: '7 أيام' }, { key: '30d', en: '30 days', ar: '30 يوماً' }, { key: '90d', en: '90 days', ar: '90 يوماً' },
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
  const authority = useDashboardAuthority();
  return <TaskPageBoundary><DashboardSession key={authority} api={api}>{(scopedApi, revision) => <DashboardTabsContent key={revision} api={scopedApi} slots={slots} />}</DashboardSession></TaskPageBoundary>;
}
function DashboardTabsContent({ api, slots }: { api: DashboardsApi; slots: Slots }) {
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
  const authority = useDashboardAuthority(), session = useDashboardSession(), returning = useDashboardReturn();
  const [deleting, setDeleting] = useState<Dashboard | null>(null);
  const read = useCallback(async () => {
    const [pins, list, options] = await Promise.all([api.pins(), api.list(), api.options()]);
    return { pins, list, options };
  }, [api]);
  const load = useDashboardRead(authority, authority, read);
  useEffect(() => { if (load.data) { setPins(load.data.pins); setList(load.data.list); setOptions(load.data.options); } }, [load.data]);
  const navigate = useNavigate();
  useBackWithState({ fallbackHref: '/', navigate, ready: !!load.data && !load.loading && !load.error });
  const blocked = !!session?.blocked;

  const available = useMemo(() => CATALOG.filter((d) => !d.component || slots[d.component]), [slots]);
  const availableBlock = useCallback((b: BlockDef) => !b.component || !!slots[b.component], [slots]);
  const pinned = new Set(pins ?? []);
  const pin = async (item: string, on: boolean) => {
    setError('');
    try { setPins(await api.pin(item, on)); } catch (e) { setError(err(e)); throw e; }
  };
  const move = async (item: string, by: -1 | 1) => {
    const order = [...(pins ?? [])]; const i = order.indexOf(item); const j = i + by;
    if (i < 0 || j < 0 || j >= order.length) return;
    [order[i], order[j]] = [order[j]!, order[i]!];
    try { setPins(await api.pinOrder(order)); } catch (e) { setError(err(e)); throw e; }
  };
  const create = async (name: string, cards: DashItem[], settings: DashSettings = {}, id: string = crypto.randomUUID()) => {
    const d: Dashboard = { id, name, shared: false, cards, settings, mine: true };
    const saved = await api.save(d);
    setList((l) => [{ ...d, ...saved }, ...(l ?? []).filter((row) => row.id !== id)]);
    // Creation has its own ACK. A subsequent pin failure must never replay creation.
    try { await pin(`dash:${d.id}`, true); } catch { /* the separate pin outcome remains reachable */ }
    setTab('mine'); setMade(d.id);
    return true;
  };
  const remove = async (d: Dashboard) => {
    await api.remove(d.id);
    setList((l) => (l ?? []).filter((x) => x.id !== d.id)); setPins((p) => (p ?? []).filter((x) => x !== `dash:${d.id}`));
  };
  const pinButton = (item: string) => <Button tone="secondary" disabled={blocked} aria-pressed={pinned.has(item)} onClick={() => pin(item, !pinned.has(item))}>
    {pinned.has(item) ? <Check /> : <Plus />}{pinned.has(item) ? t('In my dashboards', 'في لوحاتي') : t('Add to my dashboards', 'أضف إلى لوحاتي')}
  </Button>;
  const mineControls = (item: string, i: number, n: number) => <span className="dashboard-actions">
    <IconButton label={t('Move up', 'إلى الأعلى')} icon={<ArrowUp />} disabled={blocked || i === 0} onClick={() => { void move(item, -1).catch(() => undefined); }} />
    <IconButton label={t('Move down', 'إلى الأسفل')} icon={<ArrowDown />} disabled={blocked || i === n - 1} onClick={() => { void move(item, 1).catch(() => undefined); }} />
    <IconButton label={t('Remove from my dashboards', 'إزالة من لوحاتي')} icon={<X />} disabled={blocked} onClick={() => { void pin(item, false).catch(() => undefined); }} />
  </span>;

  const tabDashboards = tab === 'mine' ? [] : tab === 'overview' ? available.filter((d) => d.overview) : available.filter((d) => d.tab === tab);
  const mineItems = (pins ?? []).filter((p) => (p.startsWith('std:') ? available.some((d) => d.id === p.slice(4)) : list?.some((d) => d.id === p.slice(5))));
  const usesPeriod = (d: CatalogDashboard | undefined) => !!d && (!!d.cards || d.component === 'paid_ads' || !!d.component?.startsWith('ads_') || !!d.component?.startsWith('key_'));
  const showPeriod = tab === 'mine' ? mineItems.some((p) => p.startsWith('std:') && usesPeriod(catalogItem(p.slice(4)))) : tabDashboards.some(usesPeriod);
  const others = (list ?? []).filter((d) => !pinned.has(`dash:${d.id}`));

  return <div className="dashboard-standard space-y-4 py-4">
    <DashboardOutcome />
    <ConfirmAction open={!!deleting} onClose={() => setDeleting(null)} title={t('Delete dashboard', 'حذف اللوحة')} consequence={t(`“${deleting?.name ?? ''}” and its cards will be removed. Shared viewers will also lose access to this dashboard. Client records are retained.`, `ستُحذف «${deleting?.name ?? ''}» وبطاقاتها، ولن يعود الفريق قادراً على فتحها. تبقى سجلات العملاء.`)} actionLabel={t('Delete dashboard', 'حذف اللوحة')} onConfirm={async () => { if (deleting) await remove(deleting); }} />
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-2xl font-bold text-chocolate">{t('Dashboards', 'لوحة المؤشرات')}</h2>
      <Button tone="secondary" disabled={blocked || load.loading || !load.data} aria-expanded={creating} onClick={() => { returning.capture(); setCreating(true); }}><Plus />{t('New dashboard', 'لوحة جديدة')}</Button>
    </header>
    {creating && <CreateDashboard api={api} options={options} available={availableBlock} onCreate={create} onCancel={() => { setCreating(false); returning.restore(); }}
      renderBlock={(item, st, actions) => <BlockView item={item} settings={blockSettings(item, st)} api={api} slots={slots} actions={actions} />} />}
    <nav className="tab-row gap-1 border-b border-sand/50" role="tablist" aria-label={t('Dashboard groups', 'مجموعات اللوحات')}>
      {TABS.map((x) => <Button tone="quiet" key={x.key} type="button" role="tab" aria-selected={tab === x.key} onClick={() => setTab(x.key)}
        className={`px-4 py-2.5 text-[16px] font-semibold whitespace-nowrap border-b-2 -mb-px ${tab === x.key ? 'border-copper text-[color:var(--standard-earth)]' : 'border-transparent text-[color:var(--standard-earth)] hover:text-chocolate'}`}>
        {isAr ? x.ar : x.en}{x.key === 'mine' && pins ? <span className="ms-1.5 text-[13px] rounded-full bg-sand/60 px-1.5">{num(mineItems.length, isAr)}</span> : null}</Button>)}
    </nav>
    {showPeriod && <div className="flex flex-wrap items-center gap-1.5 text-[13px]">
      <span className="text-[color:var(--standard-earth)]">{t('Period', 'الفترة')}</span>
      <ChoiceButtons label={t('Period', 'الفترة')} options={PERIODS.map((period) => ({ value: period.key, label: isAr ? period.ar : period.en }))} value={period.startsWith('range:') ? '' : period} onChange={(next) => { setPeriod(next as PresetPeriod); setRangeOpen(false); }} />
      <Button tone="quiet" type="button" aria-expanded={rangeOpen} onClick={() => { const d = periodDays(period); setRangeFrom(d.from); setRangeTo(d.to); setRangeError(''); setRangeOpen((v) => !v); }}
        className={`rounded-full px-3 py-1 border ${period.startsWith('range:') ? 'bg-chocolate text-white border-chocolate' : 'bg-white border-sand'}`}>
        {period.startsWith('range:') ? <span dir="ltr">{formatDate(periodDays(period).from, new Date(), isAr ? 'ar' : 'en')} → {formatDate(periodDays(period).to, new Date(), isAr ? 'ar' : 'en')}</span> : t('Dates…', 'تواريخ…')}</Button>
      <span className="text-[color:var(--standard-earth)]">{t('The detailed reports keep their own filters.', 'التقارير التفصيلية لها فلاترها الخاصة.')}</span>
    </div>}
    {showPeriod && rangeOpen && <form className="flex flex-wrap items-end gap-2 text-[13px] rounded-xl border border-sand bg-white p-3" onSubmit={(e) => {
      e.preventDefault();
      const p = rangePeriod(rangeFrom, rangeTo);
      if (!p) { setRangeError(rangeFrom > rangeTo ? t('The start must be on or before the end.', 'يجب أن تكون البداية قبل النهاية أو في يومها.') : t(`Choose both days, at most ${MAX_RANGE_DAYS} days apart.`, `اختر اليومين، وبينهما ${MAX_RANGE_DAYS} يوم كحد أقصى.`)); return; }
      setPeriod(p); setRangeOpen(false);
    }}>
      <span className="dash-std__dates">
        <DatePicker label={t('From', 'من')} allowPast value={rangeFrom} max={rangeTo || undefined} onChange={(v) => { setRangeFrom(v); setRangeError(''); }} />
        <DatePicker label={t('To (included)', 'إلى (شامل)')} allowPast value={rangeTo} min={rangeFrom || undefined} onChange={(v) => { setRangeTo(v); setRangeError(''); }} /></span>
      <Button tone="quiet" type="submit" className="rounded-xl px-4 py-2 bg-copper text-white font-semibold">{t('Show', 'عرض')}</Button>
      <Button tone="quiet" type="button" className="rounded-xl px-3 py-2 border border-sand" onClick={() => setRangeOpen(false)}>{t('Cancel', 'إلغاء')}</Button>
      {rangeError && <span role="alert" className="text-[color:var(--standard-danger)] basis-full">{rangeError}</span>}
    </form>}
    {error && <p role="alert" className="dashboard-error">{error}</p>}
    {!!load.error && !load.blocked && <FailureBanner message={t('The dashboards could not be loaded. Try again.', 'تعذّر تحميل اللوحات. أعد المحاولة.')} attempt={load.attempt} placement="in-place" onRetry={() => load.reload().then(() => undefined)} />}

    {tab !== 'mine' && <div className="space-y-5">
      {tabDashboards.map((d) => <ReadyDashboard key={d.id} d={d} period={period} api={api} slots={slots} controls={pinButton(`std:${d.id}`)} />)}
      {!tabDashboards.length && <p className="text-[16px] text-[color:var(--standard-earth)]">{t('Nothing here for your account.', 'لا شيء هنا لحسابك.')}</p>}
    </div>}

    {tab === 'mine' && <div className="space-y-5">
      {(!pins || !list) && <p className="text-[16px] text-[color:var(--standard-earth)] flex items-center gap-2"><Loader2 size={14} className="animate-spin" />{t('Loading…', 'جارٍ التحميل…')}</p>}
      {pins && list && !mineItems.length && <div className="rounded-2xl border-2 border-dashed border-sand p-6 text-center space-y-3">
        <p className="font-semibold text-chocolate">{t('Your dashboards are empty', 'لوحاتك فارغة')}</p>
        <p className="text-[16px] text-[color:var(--standard-earth)]">{t('Open a tab and press «Add to my dashboards» on any dashboard, or build your own.', 'افتح أي تبويب واضغط «أضف إلى لوحاتي» على أي لوحة، أو ابنِ لوحتك الخاصة.')}</p>
        <div className="flex flex-wrap justify-center gap-2">{TABS.filter((x) => x.key !== 'mine').map((x) => <Button tone="quiet" key={x.key} type="button" className="rounded-xl px-3 py-1.5 border border-sand text-[16px]" onClick={() => setTab(x.key)}>{isAr ? x.ar : x.en}</Button>)}</div>
      </div>}
      {list && mineItems.map((item, i) => {
        const controls = mineControls(item, i, mineItems.length);
        if (item.startsWith('std:')) { const d = catalogItem(item.slice(4))!; return <ReadyDashboard key={item} d={d} period={period} api={api} slots={slots} controls={controls} />; }
        const d = list.find((x) => x.id === item.slice(5))!;
        return <BuiltDashboard key={item} dash={d} api={api} options={options} slots={slots} available={availableBlock} controls={controls} focus={made === d.id}
          onChange={(n) => setList((l) => (l ?? []).map((x) => (x.id === n.id ? n : x)))} onDelete={() => setDeleting(d)}
          onCopy={() => create(`${d.name} (${t('copy', 'نسخة')})`, copyCards(d.cards), d.settings).then(() => undefined)} />;
      })}
      {!!others.length && <section className="space-y-2">
        <h3 className="text-[16px] font-bold text-chocolate">{t('Other dashboards you can add', 'لوحات أخرى يمكنك إضافتها')}</h3>
        <div className="flex flex-wrap gap-2">{others.map((d) => <span key={d.id} data-dashboard-choice={d.id} className="inline-flex items-center gap-2 rounded-xl border border-sand bg-white px-3 py-1.5 text-[16px]">
          {d.name}<span className="text-[13px] text-[color:var(--standard-earth)]">{d.mine ? t('yours', 'لك') : t(`shared by ${d.owner ?? ''}`, `مشاركة من ${d.owner ?? ''}`)}</span>{pinButton(`dash:${d.id}`)}</span>)}</div>
      </section>}
    </div>}
  </div>;
}
