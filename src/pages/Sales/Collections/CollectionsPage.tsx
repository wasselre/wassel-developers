/**
 * Sales → «التحصيل» (docs/sales/brokers-and-collections.md): everything due and overdue
 * in the caller's scope, by project and owner. The rows, statuses and totals all come
 * from one SQL implementation (app_collection_list); this page adds nothing up.
 * Opening it creates nothing: reminders come only from the minute tick, and TickStatus says
 * whether that tick and the data behind this list are fresh (docs/sales/lead-to-keys.md).
 * On the design standard as a list (SPEC L1): the reminders line, four counters (L3.1), the three windows as saved
 * views, search and the project and owner filters, then the list with overdue instalments first (L1.3). Recording a
 * payment opens its pop-up (L5); the deal opens from its row.
 */
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Banknote, ExternalLink, RefreshCw, Settings2, X } from 'lucide-react';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { StatusChip, type StatusTone } from '@/components/ui/standard/Chips';
import { DataList, type DataColumn, type DataRow, type DataRowAction } from '@/components/ui/standard/DataList';
import { ListControls, type ActiveFilter } from '@/components/ui/standard/ListControls';
import { Num } from '@/components/ui/standard/Num';
import { PageTop } from '@/components/ui/standard/PageTop';
import { ScreenState, type ScreenStatus } from '@/components/ui/standard/States';
import { addDays, toDateValue } from '@/components/ui/standard/dates';
import { standardDirection } from '@/components/ui/standard/language';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { searchMatches } from '@/components/ui/standard/search';
import { useListState } from '@/components/ui/standard/useListState';
import { useCanAccessPage } from '@/hooks/usePermission';
import { useHas } from '@/lib/access/useAccess';
import {
  CollectionsApiContext, INSTALMENT_STATUS_LABEL,
  type CollectionList, type CollectionRow, type CollectionWindow, type InstalmentStatus,
} from '@/lib/commerce/collections';
import { instalmentsText } from '@/lib/commerce/format';
import { useUnitRefTitle } from '@/lib/projects/useUnitTitle';
import { CollectionRulesPanel } from '@/pages/Sales/Brokers/RulesPanels';
import PaymentDialog, { type RecordedPayment } from './PaymentDialog';
import TickStatus from './TickStatus';
import { collectionError, Counter, dayLine, isNoAccess, lateText, Pick, riyal, riyalShort, useLang } from './collectionsStandard';

const WINDOWS: Array<{ key: CollectionWindow; ar: string; en: string }> = [
  { key: 'open', ar: 'كل المستحق', en: 'All due' },
  { key: 'overdue', ar: 'المتأخر', en: 'Overdue' },
  { key: 'next_30', ar: 'خلال 30 يوماً', en: 'Next 30 days' },
];
const isWindow = (v: string): v is CollectionWindow => WINDOWS.some((w) => w.key === v);

/** B1.6 / P11.1: red for late, green for paid, sand while it is due, quiet when it stopped. */
export const INSTALMENT_TONE: Record<InstalmentStatus, StatusTone> = {
  due: 'sand', partly_paid: 'sand', paid: 'success', overdue: 'danger', waived: 'quiet', closed: 'quiet',
};

interface Row extends DataRow { r: CollectionRow }

/** DataList's page size. */
const PAGE = 50;

export default function CollectionsPage() {
  const { lang, isAr, t } = useLang();
  const narrow = useNarrowScreen();
  const navigate = useNavigate();
  const api = useContext(CollectionsApiContext);
  const canRules = useHas('sales', 'collections.settings');
  const canList = useHas('sales', 'collections.view');
  const canRecord = useHas('sales', 'collections.record');
  const canDeals = useCanAccessPage('sw_deals');
  const list = useListState('coll', { view: 'open', extras: ['project', 'owner'] });
  const window_: CollectionWindow = isWindow(list.view) ? list.view : 'open';
  const project = list.extras.project ?? '';
  const owner = list.extras.owner ?? '';
  const [data, setData] = useState<CollectionList | null>(null);
  const [rows, setRows] = useState<CollectionRow[]>([]);
  const [error, setError] = useState<{ text: string; noAccess: boolean } | null>(null);
  const [failures, setFailures] = useState(0);
  const [loading, setLoading] = useState(false);
  const [showRules, setShowRules] = useState(false);
  const [version, setVersion] = useState(0);
  const [paying, setPaying] = useState<CollectionRow | null>(null);
  const [notice, setNotice] = useState('');
  // The server's total per window and filter, once read (the next-30 view has no SQL count without its own read).
  const [seen, setSeen] = useState<Record<string, number>>({});
  const filterKey = `${project}|${owner}`;

  const load = useCallback(async (offset = 0) => {
    setLoading(true);
    try {
      const next = await api.list({ project, owner, window: window_ }, offset);
      setData(next); setRows((old) => (offset ? [...old, ...next.rows] : next.rows)); setError(null);
      setSeen((s) => ({ ...s, [`${window_}|${filterKey}`]: next.total }));
      if (!offset) setVersion((v) => v + 1);
    } catch (e) {
      setError({ text: collectionError(e, isAr, 'read'), noAccess: isNoAccess(e) });
      setFailures((n) => n + 1);
    } finally { setLoading(false); }
  }, [api, project, owner, window_, filterKey, isAr]);
  useEffect(() => { if (canList) void load(); }, [load, canList]);

  const totals = data?.totals;
  /** SR-UI-5 / B6.2: on a phone the counters use the short form («2.23 مليون») so an amount never breaks from its unit; on a computer the full amount. */
  const figure = (v: unknown) => (narrow ? riyalShort(v, lang) : riyal(v, lang));
  const today = toDateValue(new Date());
  /** A view's count only when it is true (SR-UI-1): the SQL totals, the server's total for that view, or the loaded
   *  open rows when the open view is fully loaded. Otherwise no count at all. */
  const viewCount = (key: CollectionWindow): number | undefined => {
    if (key === 'open' && totals) return totals.due_count + totals.overdue_count;
    if (key === 'overdue' && totals) return totals.overdue_count;
    const known = seen[`${key}|${filterKey}`];
    if (known !== undefined) return known;
    if (window_ === 'open' && data && rows.length === data.total) return rows.filter((r) => r.due_date.slice(0, 10) <= addDays(today, 30)).length;
    return undefined;
  };

  const q = list.search;
  const units = useUnitRefTitle(isAr);
  const tableRows: Row[] = useMemo(() => rows
    .filter((r) => searchMatches(q, r.client.name ?? '', r.project.name ?? '', units.search(r.unit), r.reservation_number ?? '', r.label_ar, r.label_en))
    // L1.3: overdue first, each group in the server's due-date order.
    .map((r, i) => ({ r, i }))
    .sort((a, b) => Number(b.r.status === 'overdue') - Number(a.r.status === 'overdue') || a.i - b.i)
    .map(({ r }) => ({ id: r.id, r })), [rows, q, units]);

  const ownerName = (o: CollectionRow['owner']) => (isAr ? o.name_ar : o.name_en) ?? o.name_ar ?? '';
  const columns: DataColumn<Row>[] = [
    { key: 'client', label: t('العميل', 'Client'), kind: 'text', primary: true, phone: 'title', value: (row) => row.r.client.name ?? t('عميل', 'Client'),
      render: (row) => <span className="coll-std__cell"><bdi>{row.r.client.name ?? t('عميل', 'Client')}</bdi>
        <span className="coll-std__meta">{[row.r.project.name, units.title(row.r.unit)].filter(Boolean).join(' · ')}</span>
        {ownerName(row.r.owner) && <span className="coll-std__meta">{ownerName(row.r.owner)}</span>}</span> },
    { key: 'outstanding', label: t('المتبقي', 'Outstanding'), kind: 'money', phone: 'number', value: (row) => Number(row.r.outstanding) || 0,
      render: (row) => <span className="coll-std__cell"><span className="coll-std__nowrap"><Num>{riyal(row.r.outstanding, lang)}</Num></span>
        {Number(row.r.paid) > 0 && <span className="coll-std__meta">{t('سُدّد', 'Paid')} <span className="coll-std__nowrap"><Num>{riyal(row.r.paid, lang)}</Num></span> {t('من', 'of')} <span className="coll-std__nowrap"><Num>{riyal(row.r.amount, lang)}</Num></span></span>}</span> },
    { key: 'instalment', label: t('الدفعة', 'Instalment'), kind: 'text', phone: 'fact', value: (row) => (isAr ? row.r.label_ar : row.r.label_en) },
    { key: 'due', label: t('تستحق', 'Due'), kind: 'date', phone: 'fact', value: (row) => row.r.due_date, render: (row) => <span className="coll-std__nowrap">{dayLine(row.r.due_date, lang)}</span> },
    { key: 'status', label: t('الحالة', 'Status'), kind: 'status', phone: 'chip',
      value: (row) => ({ label: INSTALMENT_STATUS_LABEL[row.r.status][isAr ? 0 : 1], tone: INSTALMENT_TONE[row.r.status] }),
      render: (row) => <span className="coll-std__nowrap"><StatusChip tone={INSTALMENT_TONE[row.r.status]}>{INSTALMENT_STATUS_LABEL[row.r.status][isAr ? 0 : 1]}</StatusChip></span> },
  ];

  const rowActions = (row: Row): DataRowAction[] => {
    const out: DataRowAction[] = [];
    if (canRecord) out.push({ key: 'pay', label: t('تسجيل دفعة', 'Record payment'), icon: <Banknote />, next: true, opensDialog: true, onClick: () => { setNotice(''); setPaying(row.r); } });
    if (canDeals) out.push({ key: 'deal', label: t('فتح الصفقة', 'Open the deal'), icon: <ExternalLink />, onClick: () => navigate(`/sales-workspace/deals?deal=${row.r.reservation_id}`) });
    return out;
  };

  /** BW-1: the row's own tap does its next job: the deal, else recording a payment, else nothing (no open button). */
  const openRow = canDeals ? (row: Row) => navigate(`/sales-workspace/deals?deal=${row.r.reservation_id}`)
    : canRecord ? (row: Row) => { setNotice(''); setPaying(row.r); } : undefined;

  const recorded = async ({ amount, row }: RecordedPayment) => {
    setPaying(null);
    setSeen({});
    const name = row.client.name ?? t('العميل', 'the client');
    const label = isAr ? row.label_ar : row.label_en;
    setNotice(isAr ? `سجّلنا دفعة ${riyal(amount, 'ar')} من ${name} على «${label}».` : `Recorded a payment of ${riyal(amount, 'en')} from ${name} on “${label}”.`);
    await load();
  };

  // Wave 2 lesson 7: the pinned line on a phone reserves its real height so it never covers the last row.
  const noticeRef = useRef<HTMLDivElement>(null);
  const [noticeSpace, setNoticeSpace] = useState(0);
  useLayoutEffect(() => {
    const el = noticeRef.current;
    if (!notice || !el) { setNoticeSpace(0); return; }
    const measure = () => setNoticeSpace(Math.ceil(el.getBoundingClientRect().height) + 32);
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(el);
    return () => observer?.disconnect();
  }, [notice]);

  const projectName = data?.projects.find((p) => p.id === project)?.name ?? (project ? t('مشروع', 'Project') : '');
  const ownerChoice = data?.owners.find((o) => o.id === owner);
  const extraFilters: ActiveFilter[] = [
    ...(project ? [{ key: 'project', label: `${t('المشروع', 'Project')}: ${projectName}`, onRemove: () => list.setExtra('project', '') }] : []),
    ...(owner ? [{ key: 'owner', label: `${t('المسؤول', 'Owner')}: ${ownerChoice ? (isAr ? ownerChoice.name_ar : ownerChoice.name_en) ?? ownerChoice.name_ar ?? '' : ''}`, onRemove: () => list.setExtra('owner', '') }] : []),
  ];
  const moreFilters = data && (data.projects.length > 0 || data.scope !== 'own') ? <div className="coll-std__stack">
    {data.projects.length > 0 && <Pick label={t('المشروع', 'Project')} recentKey="collections-project" value={project} onChange={(v) => list.setExtra('project', v)}
      searchPlaceholder={t('اسم المشروع', 'Project name')}
      options={[{ value: '', label: t('كل المشاريع', 'All projects') }, ...data.projects.map((p) => ({ value: p.id, label: p.name ?? t('مشروع بلا اسم', 'Unnamed project') }))]} />}
    {data.scope !== 'own' && <Pick label={t('المسؤول', 'Owner')} recentKey="collections-owner" value={owner} onChange={(v) => list.setExtra('owner', v)}
      searchPlaceholder={t('اسم المسؤول', 'Owner name')}
      options={[{ value: '', label: t('كل المسؤولين', 'All owners') }, ...data.owners.map((o) => ({ value: o.id, label: (isAr ? o.name_ar : o.name_en) ?? o.name_ar ?? t('بلا اسم', 'No name') }))]} />}
  </div> : undefined;

  const nothingDue = data !== null && window_ === 'open' && !project && !owner && data.total === 0;
  const status: ScreenStatus = !canList ? 'no-access'
    : error && !data ? (error.noAccess ? 'no-access' : 'failed')
      : !data ? 'loading'
        : nothingDue ? 'empty' : 'ready';
  const partial = data !== null && rows.length < data.total;
  const shownAll = (list.limit || PAGE) >= tableRows.length;
  const loadMore = async () => { const before = rows.length; await load(before); list.setLimit(before + PAGE); };
  const emptyText: Record<CollectionWindow, string> = {
    open: t('لا دفعات مستحقة لهذا الاختيار.', 'Nothing is due for this choice.'),
    overdue: t('لا دفعات متأخرة. ستظهر هنا أي دفعة يمضي موعدها دون سداد.', 'Nothing is overdue. Any instalment that passes its due day unpaid will appear here.'),
    next_30: t('لا دفعات تستحق خلال 30 يوماً.', 'Nothing falls due in the next 30 days.'),
  };

  return <section className="coll-std" dir={standardDirection(lang)} aria-label={t('التحصيل', 'Collections')}>
    <PageTop title={t('التحصيل', 'Collections')} count={data && canList ? data.total : undefined} phone={narrow}
      help={{topic:t('التحصيل', 'Collections'),content:<p>{data?.scope === 'all' || !data ? t('كل الدفعات المستحقة والمتأخرة.', 'Everything due and overdue.') : t('الدفعات المستحقة والمتأخرة لعملائك.', 'Everything due and overdue for your clients.')}</p>}} />
    {(canRules || canList) && <div className="coll-std__row">
      {canRules && <Button tone="quiet" icon={<Settings2 />} aria-pressed={showRules} onClick={() => setShowRules((v) => !v)}>{t('القواعد', 'Rules')}</Button>}
      {canList && <Button tone="quiet" icon={<RefreshCw />} busy={loading && Boolean(data)} onClick={() => { setSeen({}); void load(); }}>{t('تحديث', 'Refresh')}</Button>}
    </div>}
    {showRules && <CollectionRulesPanel />}
    {notice && <div ref={noticeRef} className="coll-std__notice" role="status"><p>{notice}</p>
      <IconButton label={t('إغلاق', 'Close')} icon={<X />} onClick={() => setNotice('')} /></div>}

    <ScreenState status={status}
      loading={{ variant: 'list', label: t('جارٍ تحميل الدفعات', 'Loading instalments') }}
      noAccess={{ message: t('ليست لديك صلاحية لرؤية الدفعات المستحقة.', 'You do not have permission to see instalments due.') }}
      empty={{ message: t('ستظهر هنا الدفعات المستحقة والمتأخرة بعد إنشاء جداول الدفعات في الصفقات.', 'Instalments due and overdue will appear here once deals have their schedules.'),
        action: canDeals ? { label: t('فتح الصفقات', 'Open the deals'), onClick: () => navigate('/sales-workspace/deals') } : undefined }}
      failed={{ message: error?.text ?? '', attempt: failures, onRetry: async () => { await load(); } }}>
      <div className="coll-std__stack">
        <TickStatus isAr={isAr} version={version} />
        <div className="coll-std__counters" role="group" aria-label={t('الإجماليات', 'Totals')}>
          <Counter label={t('متأخر', 'Overdue')} late={(totals?.overdue_count ?? 0) > 0} value={<Num>{figure(totals?.overdue_amount ?? 0)}</Num>} note={instalmentsText(totals?.overdue_count ?? 0, isAr)} />
          <Counter label={t('مستحق', 'Due')} value={<Num>{figure(totals?.due_amount ?? 0)}</Num>} note={instalmentsText(totals?.due_count ?? 0, isAr)} />
          <Counter label={t('المتبقي', 'Outstanding')} value={<Num>{figure(totals?.outstanding ?? 0)}</Num>}
            note={totals?.next_due_date ? `${t('الأقرب', 'Next')}: ${dayLine(totals.next_due_date, lang)}` : t('لا شيء مستحق', 'Nothing due')} />
          <Counter label={t('المحصّل', 'Collected')} value={<Num>{figure(totals?.paid ?? 0)}</Num>} note={<>{t('من', 'of')} <span className="coll-std__nowrap"><Num>{figure(totals?.scheduled ?? 0)}</Num></span></>} />
        </div>
        <ListControls
          // An unknown count is left out: ListControls draws `count` inside <Num>, which shows nothing for undefined.
          views={WINDOWS.map((w) => ({ key: w.key, label: isAr ? w.ar : w.en, count: viewCount(w.key) as number }))}
          activeView={window_}
          onViewChange={list.setView}
          search={list.search}
          onSearchChange={list.setSearch}
          searchLabel={t('بحث في الدفعات', 'Search instalments')}
          searchPlaceholder={t('العميل أو المشروع أو الوحدة', 'Client, project or unit')}
          quickFilters={[]}
          activeFilters={list.filters}
          onActiveFiltersChange={list.setFilters}
          extraFilters={extraFilters}
          moreFilters={moreFilters}
          moreFiltersLabel={data?.scope === 'own' ? t('المشروع', 'Project') : t('المشروع والمسؤول', 'Project and owner')}
          resultCount={tableRows.length}
          onClearFilters={list.clear}
        />
        {partial && q.trim() && <p className="coll-std__meta" role="note">
          {t(`البحث يشمل الدفعات المحمّلة فقط (${rows.length} من ${data!.total}). اعرض المزيد ليشمل الباقي.`,
            `The search covers the loaded instalments only (${rows.length} of ${data!.total}). Show more to include the rest.`)}</p>}
        <DataList rows={tableRows} columns={columns} rowActions={rowActions} rowActionsLabel={t('إجراءات', 'Actions')} onOpen={openRow}
          total={data && !q.trim() ? data.total : undefined}
          lateReason={(row) => (row.r.status === 'overdue' ? lateText(row.r.days_late, isAr) : undefined)}
          filtered={list.filtered} resetKey={`${window_}|${list.resetKey}`} limit={list.limit || undefined} onLimitChange={list.setLimit}
          sort={list.sort} onSortChange={list.setSort} empty={{ text: emptyText[window_] }} />
        {/* SR-UI-2: one way to see more. DataList shows the loaded rows first; once all of them show, this reads the
            next ones from the server, labelled with the true total. */}
        {partial && shownAll && <div className="coll-std__row">
          <Button tone="secondary" busy={loading} onClick={() => void loadMore()}>
            {t(`عرض المزيد (${rows.length} من ${data!.total})`, `Show more (${rows.length} of ${data!.total})`)}</Button>
        </div>}
        {error && data && <p className="coll-std__meta" role="alert">{error.text}</p>}
      </div>
    </ScreenState>

    <PaymentDialog row={paying} rules={data?.rules ?? null} open={paying !== null} onClose={() => setPaying(null)} onDone={(p) => void recorded(p)} />
    {notice && <div aria-hidden="true" className="coll-std__notice-space" style={{ height: noticeSpace || undefined }} />}
  </section>;
}
