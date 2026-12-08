/**
 * Property management → «لوحة المؤشرات» (owner, 8 Dec 2026; docs/pm-dashboard.md): read-only figures and charts on the
 * whole of property management. Today stays the list of what to do now; this place shows the state and the trends.
 * One read (app_pm_dashboard) brings every section the person may see; a section the database leaves out is hidden,
 * never shown as zero. Page kind P13.K3 (home): one header row, the key-figure boxes, then a grid of cards.
 */
import { useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { KeyFigures, withOpen, type KeyFigureItem } from '@/components/ui/standard/KeyFigure';
import { BarList, ColumnChart, LineChart, StackedBar, type ChartCategory } from '@/components/ui/standard/Charts';
import { DataList, type DataColumn } from '@/components/ui/standard/DataList';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { ScreenState } from '@/components/ui/standard/States';
import { RevealedFailureBanner } from '@/components/ui/standard/FailureBanner';
import { ViewSwitch } from '@/components/ui/standard/ViewSwitch';
import { HelpButton } from '@/components/ui/standard/HelpButton';
import { Num, moneyShort, number } from '@/components/ui/standard/format';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { useCanAccessPage } from '@/hooks/usePermission';
import { MARKETING, READINESS, REQUEST_STATUS, URGENCY, word } from '@/lib/propertyManagement/labels';
import { rentLeaseHref } from '../lease/links';
import { PmCard, PmTop, pmDay, pmMoment, usePmText } from '../standardPm';
import { DashboardApiContext, moneyOn, num, type BuildingName, type Dashboard, type DashboardMonths, type LateRow } from './dashboardApi';
import './dashboard.css';

const SWITCH = 'pm-dashboard-period';
const PANEL = 'pm-dashboard-panel';
const MONTHS: readonly DashboardMonths[] = [3, 6, 12];

type T = (ar: string, en: string) => string;

/** A whole amount for a chart or a box; the unit is in the label. */
const amount = (value: number) => number(Math.round(value), 0);
/** A share as a whole percent; a small share above zero reads «<1%», never a false 0%. */
const percent = (part: number, whole: number): string | null => {
  if (whole <= 0) return null;
  const value = Math.round((part / whole) * 100);
  return value === 0 && part > 0 ? '<1' : String(value);
};

function buildingName(building: BuildingName | null | undefined, isAr: boolean, t: T) {
  if (!building?.id) return t('بلا مبنى', 'No building');
  return (isAr ? building.name_ar ?? building.name_en : building.name_en ?? building.name_ar) ?? t('مبنى', 'Building');
}

/** Month columns: the short name under the column, the full name (with another year's number, B6.4) in the table. */
function monthCategories(months: readonly string[], language: 'ar' | 'en', today: string): ChartCategory[] {
  const year = today.slice(0, 4);
  const locale = language === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-GB';
  return months.map((month) => {
    const date = new Date(`${month.slice(0, 10)}T12:00:00Z`);
    const name = new Intl.DateTimeFormat(locale, { month: language === 'ar' ? 'long' : 'short', timeZone: 'UTC' }).format(date);
    const full = new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC' }).format(date) + (month.slice(0, 4) === year ? '' : ` ${month.slice(0, 4)}`);
    return { key: month.slice(0, 7), label: name, fullLabel: full };
  });
}

/** Label–value pairs in two columns (P13.S4.3). */
function Facts({ items }: { items: readonly (readonly [string, ReactNode] | null | false)[] }) {
  const shown = items.filter((item): item is readonly [string, ReactNode] => !!item);
  return <dl className="pm-dashboard__facts">{shown.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}

function useDashboard(months: DashboardMonths, building: string | null, owner: string | null) {
  const api = useContext(DashboardApiContext);
  const { t } = usePmText();
  const [state, setState] = useState<{ data: Dashboard | null; error: string; loading: boolean }>({ data: null, error: '', loading: true });
  const ticket = useRef(0);
  // t is a new function on each render; read it through a ref so the read runs only when the query changes.
  const text = useRef(t);
  text.current = t;
  const load = useCallback(async () => {
    const mine = ++ticket.current;
    setState((old) => ({ ...old, loading: true }));
    try {
      const data = await api.read({ months, building, owner });
      if (mine === ticket.current) setState({ data, error: '', loading: false });
    } catch {
      if (mine === ticket.current) setState((old) => ({ data: old.data, error: text.current('تعذّرت قراءة لوحة المؤشرات.', 'The dashboard could not be read.'), loading: false }));
    }
  }, [api, months, building, owner]);
  useEffect(() => { void load(); return () => { ticket.current++; }; }, [load]);
  return { ...state, reload: load };
}

export default function DashboardPage() {
  const { t, isAr, language } = usePmText();
  const phone = useNarrowScreen();
  const navigate = useNavigate();
  const [months, setMonths] = useState<DashboardMonths>(12);
  const [building, setBuilding] = useState<string | null>(null);
  const [owner, setOwner] = useState<string | null>(null);
  const read = useDashboard(months, building, owner);
  const d = read.data;
  const access = {
    properties: useCanAccessPage('pm_properties'), leasing: useCanAccessPage('pm_leasing'), rent: useCanAccessPage('pm_rent'),
    finance: useCanAccessPage('pm_finance'), maintenance: useCanAccessPage('pm_maintenance'),
  };
  const open = (section: string, label: string, allowed: boolean) => allowed
    ? { href: `/property-management/${section}`, onOpen: () => navigate(`/property-management/${section}`), openLabel: label } : null;

  const sections = d ? [d.portfolio, d.leasing, d.collections, d.owner_money, d.maintenance, d.agreements].filter(Boolean).length : 0;
  const empty = !!d && sections > 0 && (!d.portfolio || num(d.portfolio.units) === 0) && (!d.leasing || num(d.leasing.active) === 0)
    && (!d.maintenance || num(d.maintenance.open) + num(d.maintenance.closed) === 0) && (!d.agreements || num(d.agreements.active) === 0)
    && !building && !owner;
  const status = !d ? (read.error ? 'failed' : 'loading') : sections === 0 ? 'no-access' : empty ? 'empty' : 'ready';

  const help = <>
    <p>{t('أرقام إدارة الأملاك ورسومها البيانية: المحفظة والتأجير والتحصيل وأموال الملاك والصيانة والاتفاقيات.', 'Property management in figures and charts: portfolio, leasing, collections, owner money, maintenance and agreements.')}</p>
    <p>{t('للقراءة فقط. ما يحتاج إلى عمل الآن في صفحة «اليوم».', 'Read only. What needs doing now is on Today.')}</p>
    <p>{t('يظهر كل قسم لمن يملك صلاحية مكانه، وضمن ما يخصه من الوحدات.', 'Each section shows to whoever may open its place, within the units they look after.')}</p>
    {d && <p>{t('كما في', 'As of')}: {pmMoment(d.as_of, language)}</p>}
  </>;

  const views = <ViewSwitch id={SWITCH} panelId={PANEL} label={t('الفترة', 'Period')} value={String(months)} onChange={(key) => setMonths(Number(key) as DashboardMonths)}
    items={MONTHS.map((value) => ({ key: String(value), label: value === 3 ? t('3 أشهر', '3 months') : value === 6 ? t('6 أشهر', '6 months') : t('12 شهراً', '12 months') }))} />;

  const buildingOptions = [{ value: '', label: t('كل المباني', 'All buildings') }, ...(d?.options.buildings ?? []).map((b) => ({ value: b.id ?? '', label: buildingName(b, isAr, t) })).sort((a, b) => a.label.localeCompare(b.label, language))];
  const ownerOptions = d?.options.owners ? [{ value: '', label: t('كل الملاك', 'All owners') }, ...d.options.owners.map((o) => ({ value: o.id, label: o.name ?? '—' }))] : null;
  const filters = d && (d.options.buildings.length > 1 || building || (ownerOptions && ownerOptions.length > 2) || owner) ? <div className="pm-dashboard__filters">
    {(d.options.buildings.length > 1 || building) && <SearchPicker label={t('المبنى', 'Building')} value={building ?? ''} noRecent options={buildingOptions}
      valueLabel={buildingOptions.find((o) => o.value === (building ?? ''))?.label} onChange={(value) => setBuilding(value || null)} />}
    {ownerOptions && (ownerOptions.length > 2 || owner) && <SearchPicker label={t('المالك', 'Owner')} value={owner ?? ''} noRecent options={ownerOptions}
      valueLabel={ownerOptions.find((o) => o.value === (owner ?? ''))?.label} onChange={(value) => setOwner(value || null)} />}
  </div> : null;

  const figures: KeyFigureItem[] = [];
  if (d?.portfolio) {
    const p = d.portfolio, rate = percent(num(p.occupancy.occupied), num(p.units));
    figures.push(withOpen({ key: 'occupancy', label: t('نسبة الإشغال', 'Occupancy'), value: rate === null ? '—' : <Num>{`${rate}%`}</Num>, hint: <>{t('مشغولة', 'Occupied')} <Num>{`${num(p.occupancy.occupied)} / ${num(p.units)}`}</Num></> }, open('properties', t('فتح الأملاك', 'Open Properties'), access.properties)));
  }
  if (d?.leasing) figures.push(withOpen({ key: 'leases', label: t('عقود سارية', 'Active leases'), value: num(d.leasing.active), hint: <>{t('تنتهي في 90 يوماً', 'Ending in 90 days')}: <Num>{num(d.leasing.expiring.d90)}</Num></> }, open('leasing', t('فتح التأجير والعقود', 'Open Leasing'), access.leasing)));
  if (d && moneyOn(d.collections)) {
    const c = d.collections, rate = percent(num(c.collected_month), num(c.due_month));
    figures.push(withOpen({ key: 'collection', label: t('تحصيل الشهر', 'Collected this month'), value: rate === null ? '—' : <Num>{`${rate}%`}</Num>, hint: <>{t('متأخر (ريال)', 'Late (SAR)')}: <Num>{moneyShort(num(c.late_total), language)}</Num></>, tone: num(c.late_total) > 0 ? 'danger' : 'default' }, open('rent', t('فتح التحصيل', 'Open Collections'), access.rent)));
  }
  if (d?.maintenance) figures.push(withOpen({ key: 'repairs', label: t('صيانة مفتوحة', 'Open repairs'), value: num(d.maintenance.open), hint: <>{t('طارئ وعاجل', 'Emergency and high')}: <Num>{num(d.maintenance.by_urgency.emergency) + num(d.maintenance.by_urgency.high)}</Num></> }, open('maintenance', t('فتح الصيانة', 'Open Maintenance'), access.maintenance)));

  return <section className="pm-standard pm-dashboard">
    <PmTop phone={phone} title={t('لوحة المؤشرات', 'Dashboard')} help={{ topic: t('لوحة المؤشرات', 'Dashboard'), content: help }} views={views} refresh={{ busy: read.loading, onClick: () => { void read.reload(); } }} />
    {read.error && d && <RevealedFailureBanner placement="in-place" message={read.error + t(' آخر قراءة ظاهرة.', ' The last read is shown.')} attempt={1} onRetry={read.reload} />}
    <div role="tabpanel" id={PANEL} aria-labelledby={`${SWITCH}-tab-${months}`} className="pm-dashboard__panel">
      {status === 'ready' && filters}
      <ScreenState status={status} loading={{ variant: 'cards', label: t('جارٍ تحميل لوحة المؤشرات', 'Loading the dashboard') }}
        failed={{ message: read.error, onRetry: read.reload }}
        empty={{ message: t('لا توجد وحدات أو عقود أو صيانة بعد؛ تظهر الأرقام هنا عند إضافتها.', 'No units, leases or repairs yet; the figures appear here once they are added.'),
          action: access.properties ? { label: t('افتح الأملاك', 'Open Properties'), onClick: () => navigate('/property-management/properties') } : undefined }}
        noAccess={{ message: t('لا تملك صلاحية أي قسم تعرضه لوحة المؤشرات.', 'You may not open any section the dashboard shows.') }}>
        {d && <>
          <KeyFigures label={t('أرقام إدارة الأملاك', 'Property management figures')} items={figures} />
          <div className="pm-dashboard__grid">
            {d.portfolio && <PortfolioCards d={d} t={t} isAr={isAr} />}
            {d.leasing && <LeasingCards d={d} t={t} language={language} />}
            <MoneyOffLine d={d} t={t} />
            {moneyOn(d.collections) && <CollectionsCards d={d} t={t} language={language} canOpen={access.rent} onOpen={(row) => navigate(rentLeaseHref(row.lease_id))} />}
            {moneyOn(d.owner_money) && <OwnerMoneyCard d={d} t={t} language={language} />}
            {d.maintenance && <MaintenanceCards d={d} t={t} isAr={isAr} language={language} />}
            {d.agreements && <AgreementsCard d={d} t={t} />}
          </div>
        </>}
      </ScreenState>
    </div>
  </section>;
}

/** Collections and owner money while rent is off: one quiet line (P13.S4.5), never zeros. */
function MoneyOffLine({ d, t }: { d: Dashboard; t: T }) {
  const off = [d.collections, d.owner_money].some((part) => part && !part.rent_enabled);
  if (!off) return null;
  return <PmCard title={t('التحصيل وأموال الملاك', 'Collections and owner money')} size="small">
    <p className="pm-dashboard__quiet">{t('متوقفة حتى يعتمد المحاسب القواعد.', 'Off until the accountant approves the rules.')}</p>
  </PmCard>;
}

function PortfolioCards({ d, t, isAr }: { d: Dashboard; t: T; isAr: boolean }) {
  const p = d.portfolio!;
  const readiness = ['ready', 'inspection_required', 'repair', 'cleaning', 'blocked'];
  const marketing = ['published', 'approved', 'paused', 'not_authorised', 'withdrawn'];
  const byBuilding = p.by_building.slice(0, 8);
  return <>
    <PmCard title={t('المحفظة', 'Portfolio')}>
      <Facts items={[[t('المباني', 'Buildings'), <Num>{num(p.buildings)}</Num>], [t('الوحدات', 'Units'), <Num>{num(p.units)}</Num>]]} />
      <StackedBar label={t('الإشغال (وحدات)', 'Occupancy (units)')} parts={[
        { key: 'occupied', label: t('مشغولة', 'Occupied'), value: num(p.occupancy.occupied), tone: 'success' },
        { key: 'vacant', label: t('شاغرة', 'Vacant'), value: num(p.occupancy.vacant), tone: 'earth' },
        { key: 'unknown', label: t('غير معروف', 'Unknown'), value: num(p.occupancy.unknown), tone: 'quiet' }]} />
      <div className="pm-dashboard__pair">
        <BarList label={t('الجاهزية (وحدات)', 'Readiness (units)')} items={readiness.map((key) => ({ key, label: word(READINESS, key, isAr), value: num(p.readiness[key]), tone: key === 'ready' ? 'success' : key === 'blocked' ? 'danger' : 'earth' }))} />
        <BarList label={t('التسويق (وحدات)', 'Marketing (units)')} items={marketing.map((key) => ({ key, label: word(MARKETING, key, isAr), value: num(p.marketing[key]), tone: key === 'published' ? 'success' : 'earth' }))} />
      </div>
    </PmCard>
    <PmCard title={t('الشواغر حسب المبنى', 'Vacancy by building')}>
      {byBuilding.length === 0 ? <p className="pm-dashboard__quiet">{t('لا توجد وحدات في هذه القراءة.', 'No units in this read.')}</p>
        : <BarList label={t('وحدات شاغرة', 'Vacant units')} max={Math.max(1, ...byBuilding.map((b) => num(b.units)))}
          items={byBuilding.map((b) => ({ key: b.id ?? 'none', label: buildingName(b, isAr, t), value: num(b.vacant), tone: 'earth', hint: <>{t('من', 'of')} <Num>{num(b.units)}</Num></> }))} />}
      {p.by_building.length > byBuilding.length && <p className="pm-dashboard__quiet">{t('وغيرها', 'And')} <Num>{p.by_building.length - byBuilding.length}</Num> {t('مبانٍ بشواغر أقل.', 'more buildings with fewer vacancies.')}</p>}
    </PmCard>
  </>;
}

function LeasingCards({ d, t, language }: { d: Dashboard; t: T; language: 'ar' | 'en' }) {
  const l = d.leasing!;
  const categories = monthCategories(l.new_by_month.map((m) => m.month), language, d.today);
  return <>
    <PmCard title={t('التأجير', 'Leasing')}>
      <Facts items={[
        [t('عقود سارية', 'Active leases'), <Num>{num(l.active)}</Num>],
        [t('تجديدات في الفترة', 'Renewals in the period'), <Num>{num(l.renewals)}</Num>],
        [t('متوسط الإيجار السنوي (ريال)', 'Average annual rent (SAR)'), l.average_annual_rent === null ? '—' : <Num>{amount(num(l.average_annual_rent))}</Num>]]} />
      <BarList label={t('عقود تنتهي (عقود)', 'Leases ending (leases)')} max={Math.max(1, num(l.expiring.d90))} items={[
        { key: 'd30', label: t('خلال 30 يوماً', 'Within 30 days'), value: num(l.expiring.d30), tone: 'danger' },
        { key: 'd60', label: t('خلال 60 يوماً', 'Within 60 days'), value: num(l.expiring.d60), tone: 'earth' },
        { key: 'd90', label: t('خلال 90 يوماً', 'Within 90 days'), value: num(l.expiring.d90), tone: 'sand' }]} />
    </PmCard>
    <PmCard title={t('عقود جديدة شهرياً', 'New leases per month')}>
      <ColumnChart label={t('عقود بدأت (عقود)', 'Leases started (leases)')} categories={categories} series={[{ key: 'count', label: t('عقود', 'Leases'), tone: 'earth' }]}
        values={Object.fromEntries(l.new_by_month.map((m) => [m.month.slice(0, 7), { count: num(m.count) }]))} format={(value) => number(value, 0)} />
    </PmCard>
  </>;
}

const BANDS: Record<string, [string, string]> = { '0_30': ['حتى 30 يوماً', 'Up to 30 days'], '31_60': ['31–60 يوماً', '31–60 days'], '61_90': ['61–90 يوماً', '61–90 days'], '90_plus': ['أكثر من 90 يوماً', 'Over 90 days'] };

function CollectionsCards({ d, t, language, canOpen, onOpen }: { d: Dashboard; t: T; language: 'ar' | 'en'; canOpen: boolean; onOpen: (row: LateRow & { id: string }) => void }) {
  const c = d.collections as Extract<Dashboard['collections'], { rent_enabled: true }>;
  const categories = monthCategories(c.by_month.map((m) => m.month), language, d.today);
  const values = Object.fromEntries(c.by_month.map((m) => [m.month.slice(0, 7), { collected: num(m.collected), left: Math.max(0, num(m.due) - num(m.collected)) }]));
  const rates = c.by_month.map((m, index) => ({ ...categories[index]!, value: num(m.due) > 0 ? Math.round((num(m.collected) / num(m.due)) * 100) : null }));
  const short = (value: number) => moneyShort(value, language);
  const rows = c.top_late.map((row) => ({ ...row, id: row.lease_id }));
  const columns: DataColumn<LateRow & { id: string }>[] = [
    { key: 'tenant', label: t('المستأجر', 'Tenant'), kind: 'text', primary: true, phone: 'title', value: (row) => row.tenant?.name ?? row.number },
    { key: 'unit', label: t('الوحدة', 'Unit'), kind: 'text', phone: 'fact', value: (row) => row.unit?.label ?? '—' },
    { key: 'overdue', label: t('المتأخر (ريال)', 'Late (SAR)'), kind: 'number', phone: 'number', value: (row) => num(row.overdue), render: (row) => <Num>{amount(num(row.overdue))}</Num> },
    { key: 'since', label: t('متأخر منذ', 'Late since'), kind: 'date', phone: 'fact', value: (row) => row.since, render: (row) => pmDay(row.since, language) }];
  return <>
    <PmCard title={t('التحصيل الشهري', 'Collections by month')} size="full">
      <div className="pm-dashboard__pair pm-dashboard__pair--wide">
        <ColumnChart label={t('المستحق والمحصّل (ريال)', 'Due and collected (SAR)')} categories={categories} values={values} format={short}
          series={[{ key: 'collected', label: t('محصّل', 'Collected'), tone: 'success' }, { key: 'left', label: t('غير محصّل', 'Not collected'), tone: 'sand' }]} />
        <LineChart label={t('نسبة التحصيل (%)', 'Collection rate (%)')} points={rates} max={100} format={(value) => `${number(value, 0)}%`} />
      </div>
    </PmCard>
    <PmCard title={t('أعلى المتأخرين', 'Most late tenants')} size="full">
      {rows.length === 0 ? <p className="pm-dashboard__quiet">{t('لا يوجد إيجار متأخر.', 'No rent is late.')}</p>
        : <DataList rows={rows} columns={columns} onOpen={canOpen ? onOpen : undefined} />}
    </PmCard>
    <PmCard title={t('الإيجار المتأخر حسب العمر', 'Late rent by age')}>
      <Facts items={[[t('المتأخر (ريال)', 'Late (SAR)'), <Num>{amount(num(c.late_total))}</Num>], [t('عقود متأخرة', 'Leases late'), <Num>{num(c.late_leases)}</Num>]]} />
      <BarList label={t('المتأخر حسب العمر (ريال)', 'Late by age (SAR)')} format={amount}
        items={c.late_by_age.map((band) => ({ key: band.band, label: t(...BANDS[band.band]!), value: num(band.amount), tone: band.band === '0_30' ? 'earth' : 'danger', hint: <><Num>{num(band.leases)}</Num> {t('عقود', 'leases')}</> }))} />
    </PmCard>
  </>;
}

function OwnerMoneyCard({ d, t, language }: { d: Dashboard; t: T; language: 'ar' | 'en' }) {
  const o = d.owner_money as Extract<Dashboard['owner_money'], { rent_enabled: true }>;
  const categories = monthCategories(o.paid_by_month.map((m) => m.month), language, d.today);
  return <PmCard title={t('أموال الملاك', 'Owner money')}>
    <Facts items={[
      [t('مستحق للملاك (ريال)', 'Due to owners (SAR)'), <Num>{amount(num(o.due_to_owners))}</Num>],
      [t('كشوف صدرت في الفترة', 'Statements issued in the period'), <Num>{num(o.statements_issued)}</Num>],
      [t('دفعات بانتظار الاعتماد', 'Payments awaiting approval'), <><Num>{num(o.awaiting_approval.count)}</Num> · <Num>{amount(num(o.awaiting_approval.amount))}</Num> {t('ريال', 'SAR')}</>],
      [t('دفعات معتمدة بانتظار التحويل', 'Approved, awaiting transfer'), <><Num>{num(o.awaiting_transfer.count)}</Num> · <Num>{amount(num(o.awaiting_transfer.amount))}</Num> {t('ريال', 'SAR')}</>]]} />
    <ColumnChart label={t('المدفوع للملاك شهرياً (ريال)', 'Paid to owners per month (SAR)')} categories={categories} series={[{ key: 'amount', label: t('مدفوع', 'Paid'), tone: 'earth' }]}
      values={Object.fromEntries(o.paid_by_month.map((m) => [m.month.slice(0, 7), { amount: num(m.amount) }]))} format={(value) => moneyShort(value, language)} />
  </PmCard>;
}

function MaintenanceCards({ d, t, isAr, language }: { d: Dashboard; t: T; isAr: boolean; language: 'ar' | 'en' }) {
  const m = d.maintenance!;
  const statuses = ['new', 'triaged', 'quoting', 'awaiting_approval', 'approved', 'scheduled', 'in_progress'];
  const spend = m.spend;
  const spendChart = useMemo(() => {
    if (!spend) return null;
    // The three buildings with the most spend each get a colour; the rest are one «others» part.
    const tones = ['earth', 'success', 'sand'] as const;
    const top = spend.buildings.slice(0, 3);
    const series = [...top.map((b, index) => ({ key: b.id ?? 'none', label: buildingName(b, isAr, t), tone: tones[index]! })),
      ...(spend.buildings.length > 3 ? [{ key: 'others', label: t('مبانٍ أخرى', 'Other buildings'), tone: 'quiet' as const }] : [])];
    const keys = new Set(top.map((b) => b.id ?? 'none'));
    const values = Object.fromEntries(spend.by_month.map((month) => {
      const row: Record<string, number> = {};
      for (const part of month.buildings) {
        const key = keys.has(part.building ?? 'none') ? part.building ?? 'none' : 'others';
        row[key] = (row[key] ?? 0) + num(part.amount);
      }
      return [month.month.slice(0, 7), row];
    }));
    return { series, values, categories: monthCategories(spend.by_month.map((month) => month.month), language, d.today) };
  }, [spend, isAr, t, language, d.today]);
  return <>
    <PmCard title={t('الصيانة المفتوحة', 'Open repairs')}>
      <Facts items={[
        [t('مفتوحة', 'Open'), <Num>{num(m.open)}</Num>],
        [t('أُغلقت في الفترة', 'Closed in the period'), <Num>{num(m.closed)}</Num>],
        [t('متوسط مدة الإغلاق (أيام)', 'Average time to close (days)'), m.average_days_to_close === null ? '—' : <Num>{number(num(m.average_days_to_close), 1)}</Num>]]} />
      {num(m.open) === 0 ? <p className="pm-dashboard__quiet">{t('لا توجد صيانة مفتوحة.', 'No open repairs.')}</p> : <>
        <StackedBar label={t('حسب الأولوية (طلبات)', 'By urgency (requests)')} parts={(['emergency', 'high', 'normal', 'low'] as const).map((key) => ({
          key, label: word(URGENCY, key, isAr), value: num(m.by_urgency[key]), tone: key === 'emergency' ? 'danger' : key === 'high' ? 'earth' : key === 'normal' ? 'sand' : 'quiet' }))} />
        <BarList label={t('حسب الحالة (طلبات)', 'By status (requests)')} items={statuses.filter((key) => num(m.by_status[key]) > 0).map((key) => ({ key, label: word(REQUEST_STATUS, key, isAr), value: num(m.by_status[key]) }))} />
      </>}
    </PmCard>
    {spend && spendChart && <PmCard title={t('الإنفاق على الصيانة', 'Repair spend')}>
      <Facts items={[[t('الإنفاق في الفترة (ريال)', 'Spend in the period (SAR)'), <Num>{amount(num(spend.total))}</Num>]]} />
      {num(spend.total) === 0 ? <p className="pm-dashboard__quiet">{t('لا فواتير صيانة في هذه الفترة.', 'No repair bills in this period.')}</p>
        : <ColumnChart label={t('الإنفاق شهرياً حسب المبنى (ريال)', 'Spend per month by building (SAR)')} categories={spendChart.categories} series={spendChart.series} values={spendChart.values} format={(value) => moneyShort(value, language)} />}
    </PmCard>}
  </>;
}

function AgreementsCard({ d, t }: { d: Dashboard; t: T }) {
  const a = d.agreements!;
  const help = a.papers ? <HelpButton topic={t('الاتفاقيات والأوراق', 'Agreements and papers')}><p>{t('لا تحمل الأوراق تاريخ انتهاء في النظام، فتُعدّ الناقصة فقط.', 'Papers carry no expiry date in the app, so only missing ones are counted.')}</p></HelpButton> : undefined;
  return <PmCard title={t('الاتفاقيات والأوراق', 'Agreements and papers')} actions={help}>
    <Facts items={[
      [t('اتفاقيات سارية', 'Active agreements'), <Num>{num(a.active)}</Num>],
      [t('بلا تاريخ انتهاء', 'With no end date'), <Num>{num(a.open_ended)}</Num>],
      a.papers ? [t('اتفاقيات بلا نسخة موقّعة', 'Agreements with no signed copy'), <Num>{num(a.papers.agreements_unsigned)}</Num>] : null,
      a.papers && a.papers.leases_without_contract !== null ? [t('عقود سارية بلا ورقة العقد', 'Active leases with no contract paper'), <Num>{num(a.papers.leases_without_contract)}</Num>] : null]} />
    <BarList label={t('اتفاقيات تنتهي (اتفاقيات)', 'Agreements ending (agreements)')} max={Math.max(1, num(a.expiring.d90))} items={[
      { key: 'd30', label: t('خلال 30 يوماً', 'Within 30 days'), value: num(a.expiring.d30), tone: 'danger' },
      { key: 'd60', label: t('خلال 60 يوماً', 'Within 60 days'), value: num(a.expiring.d60), tone: 'earth' },
      { key: 'd90', label: t('خلال 90 يوماً', 'Within 90 days'), value: num(a.expiring.d90), tone: 'sand' }]} />
  </PmCard>;
}
