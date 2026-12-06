/**
 * «الأملاك» opens on the buildings (prototype 2, change 1): the portfolio's four numbers, then one row per building with
 * its units, occupied, vacant and late rent, buildings with a problem first (late rent, urgent repair, a lease with no
 * Ejar number, a unit being prepared), and a last row for the units with no building, so none goes missing. «كل
 * الوحدات» stays the second view (PropertiesPage's units list). Every count and amount is the database's
 * (app_pm_buildings_overview); money shows only to whoever may see rent, with the reason when it is hidden.
 */
import { useContext, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Building2, List, RefreshCw, Upload } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { DataList, type DataColumn, type DataRow } from '@/components/ui/standard/DataList';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { money, number } from '@/components/ui/standard/format';
import { icons } from '@/components/ui/standard/icons';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { Num } from '@/components/ui/standard/Num';
import { PageTop } from '@/components/ui/standard/PageTop';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { ScreenState, type ScreenStatus } from '@/components/ui/standard/States';
import { Tabs } from '@/components/ui/standard/Tabs';
import { openKeepingPlace, useBackWithState } from '@/components/ui/standard/useBackWithState';
import { useIsAr, useT } from '../parts';
import { useCanAccessPage } from '@/hooks/usePermission';
import { usePlaceChange, usePlaceOpen } from '../placeLinks';
import { BuildingsApiContext, type BuildingRow, type BuildingsOverview, type Late, type MoneyHidden } from './buildingsApi';
import { useLoadWith, useRecordAccess } from './pieces';
import { UnitPeek } from './UnitPeek';

export type PropertiesView = 'buildings' | 'units';
/** The list state that keeps the chosen view in the URL as pm-props-view (F5). */
export const VIEW_LIST_KEY = 'pm-props';

/** The two views of «الأملاك» as tabs, right under the title; the chosen view's content below them. */
export function ViewTabs({ view, onChange, counts, children }: { view: PropertiesView; onChange: (v: PropertiesView) => void; counts?: { buildings?: number; units?: number }; children: ReactNode }) {
  const t = useT();
  return <Tabs label={t('عرض الأملاك', 'Properties view')} selectedKey={view} onChange={(key) => onChange(key === 'units' ? 'units' : 'buildings')}
    items={[
      { key: 'buildings', label: t('المباني', 'Buildings'), count: counts?.buildings, content: view === 'buildings' ? children : null },
      { key: 'units', label: t('كل الوحدات', 'All units'), count: counts?.units, content: view === 'units' ? children : null },
    ]} />;
}

/** Why an amount is not shown, in the person's words. */
export function moneyHiddenText(reason: MoneyHidden, isAr: boolean): string {
  if (reason === 'rent_off') return isAr ? 'لم يُفعَّل تسجيل الإيجار بعد.' : 'Rent is not switched on yet.';
  // Two role settings open amounts here; naming both lets a manager fix the right one (BW-R1-05).
  return isAr ? 'تظهر المبالغ لمن يملك في دوره «عرض الإيجار» و«عرض الإيجار المستحق والمحصّل والمتأخر».'
    : 'Amounts show to roles with both "See rent" and "See rent due, collected and late".';
}

/** An Arabic count with its noun: «مبنى واحد»، «مبنيان»، «3 مبانٍ»، «11 مبنى» (and «لا …» for none). */
export function arCount(n: number, [one, two, few, many, none]: [string, string, string, string, string]): string {
  if (n === 0) return none;
  if (n === 1) return one;
  if (n === 2) return two;
  return `${number(n)} ${n % 100 >= 3 && n % 100 <= 10 ? few : many}`;
}
export const AR_UNITS: [string, string, string, string, string] = ['وحدة واحدة', 'وحدتان', 'وحدات', 'وحدة', 'لا وحدات'];
export const AR_BUILDINGS: [string, string, string, string, string] = ['مبنى واحد', 'مبنيان', 'مبانٍ', 'مبنى', 'لا مبانٍ بعد'];

/** Late rent as one line: «17,325 ريال · عقدان · متأخر 35 يوماً». */
export function lateWords(late: Late, isAr: boolean): string {
  const leases = isAr ? (late.leases === 1 ? 'عقد واحد' : `${number(late.leases)} عقود`) : `${number(late.leases)} ${late.leases === 1 ? 'lease' : 'leases'}`;
  const days = late.days > 0 ? (isAr ? `متأخر ${number(late.days)} يوماً` : `${number(late.days)} days late`) : '';
  return [money(Number(late.amount), isAr ? 'ar' : 'en'), leases, days].filter(Boolean).join(' · ');
}

/** One of the four portfolio numbers; a number that opens its list is a link-like button (prototype: "Clicking a number opens the matching list"). */
export function Tile({ label, value, line, danger, onOpen, href }: { label: string; value: ReactNode; line?: ReactNode; danger?: boolean; onOpen?: () => void; href?: string }) {
  const body = <>
    <span className="pm-props__tile-label">{label}</span>
    <Num className={`pm-props__tile-value${danger ? ' pm-props__tile-value--danger' : ''}`}>{value}</Num>
    {line && <span className="pm-props__tile-line">{line}</span>}
  </>;
  if (href) return <a className="pm-props__tile pm-props__tile--open" href={href} onClick={(e) => { if (onOpen && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey) { e.preventDefault(); onOpen(); } }}>{body}</a>;
  if (onOpen) return <button type="button" className="pm-props__tile pm-props__tile--open" onClick={onOpen}>{body}</button>;
  return <div className="pm-props__tile">{body}</div>;
}

interface Row extends DataRow { id: string; name: string; b: BuildingRow }

export function BuildingsList({ fallbackHref, notice, onAdd, onOpenUnits, onOpenBuilding, onOpenUnit, switchView }: {
  fallbackHref: string;
  notice: ReactNode;
  onAdd: (kind: 'building' | 'unit') => void;
  /** Opens «كل الوحدات», on one occupancy view when given. */
  onOpenUnits: (occupancy?: 'occupied' | 'vacant') => void;
  onOpenBuilding: (id: string) => void;
  /** A unit opened from the units peek. */
  onOpenUnit: (id: string) => void;
  switchView: (v: PropertiesView) => void;
}) {
  const t = useT();
  const isAr = useIsAr();
  const language = useStandardLanguage();
  const narrow = useNarrowScreen();
  const navigate = useNavigate();
  const api = useContext(BuildingsApiContext);
  const access = useRecordAccess();
  const load = useLoadWith(api, (a) => a.overview(), 'overview');
  const data: BuildingsOverview | null = load.data;
  const [dismissed, setDismissed] = useState(0);
  // The building whose units are open in the peek panel (owner finding 3), or null.
  const [peek, setPeek] = useState<{ id: string; name: string } | null>(null);
  // F5: the list's scroll comes back with its history entry once the buildings have loaded.
  useBackWithState({ fallbackHref, navigate, ready: Boolean(data) });
  const status: ScreenStatus = data ? (data.totals.units === 0 && data.buildings.length === 0 ? 'empty' : 'ready')
    : load.code === 'permission_required' ? 'no-access' : load.error ? 'failed' : 'loading';
  const canManage = Boolean(data?.can.manage);
  // Import left the section bar (places, 2026-12-06): «استيراد» opens the portfolio import over this list (pm.import).
  const mayImport = useCanAccessPage('pm_imports');
  const placeOpen = usePlaceOpen();
  // An import applied over this list (or any change made over a place) reads the buildings again.
  usePlaceChange(() => { void load.reload(); });
  const realBuildings = (data?.buildings ?? []).filter((b) => b.id !== null).length;

  const name = (b: BuildingRow) => (b.id === null ? t('وحدات بلا مبنى', 'Units with no building') : (isAr ? b.name : b.name_en ?? b.name) ?? '—');
  const place = (b: BuildingRow) => [b.district, b.city].filter(Boolean).join(isAr ? '، ' : ', ');
  // «الأولوية للمشكلات»: what makes a building come first, in the order it matters (L1.3).
  const problems = (b: BuildingRow) => [
    b.late && Number(b.late.amount) > 0 ? (isAr ? `إيجار متأخر ${b.late.days > 0 ? `${number(b.late.days)} يوماً` : ''}`.trim() : `Rent late${b.late.days > 0 ? ` ${number(b.late.days)} days` : ''}`) : '',
    b.urgent ? (isAr ? (b.urgent === 1 ? 'صيانة عاجلة مفتوحة' : `${number(b.urgent)} طلبات صيانة عاجلة`) : (b.urgent === 1 ? 'Urgent maintenance open' : `${number(b.urgent)} urgent repairs open`)) : '',
    b.ejar_missing ? (isAr ? (b.ejar_missing === 1 ? 'عقد بلا رقم إيجار' : `${number(b.ejar_missing)} عقود بلا رقم إيجار`) : `${number(b.ejar_missing)} ${b.ejar_missing === 1 ? 'lease' : 'leases'} with no Ejar number`) : '',
    b.preparing ? (isAr ? (b.preparing === 1 ? 'وحدة قيد التجهيز' : `${number(b.preparing)} وحدات قيد التجهيز`) : `${number(b.preparing)} ${b.preparing === 1 ? 'unit' : 'units'} being prepared`) : '',
  ].filter(Boolean);
  // Worst problem first: late rent (most days, then largest amount), urgent repairs, missing Ejar numbers, units being
  // prepared; then the database's order. The units with no building stay last. Order only; no figure changes.
  const rank = (b: BuildingRow): number[] => [
    b.id === null ? 1 : 0,
    b.late && Number(b.late.amount) > 0 ? 0 : b.urgent ? 1 : b.ejar_missing ? 2 : b.preparing ? 3 : 4,
    -(b.late && Number(b.late.amount) > 0 ? b.late.days : 0), -Number(b.late?.amount ?? 0), -(b.urgent ?? 0), -(b.ejar_missing ?? 0), -b.preparing,
  ];
  const byRank = (x: BuildingRow, y: BuildingRow) => { const a = rank(x); const c = rank(y); for (let i = 0; i < a.length; i += 1) { const d = (a[i] ?? 0) - (c[i] ?? 0); if (d !== 0) return d; } return 0; };
  const rows: Row[] = [...(data?.buildings ?? [])].sort(byRank).map((b) => ({ id: b.id ?? 'none', name: name(b), b }));
  const columns: DataColumn<Row>[] = [
    { key: 'name', label: t('المبنى', 'Building'), kind: 'text', primary: true, phone: 'title', value: (r) => r.name,
      render: (r) => <span className="pm-props__unit-cell">
        <span className="pm-props__unit-name"><bdi>{r.name}</bdi></span>
        {place(r.b) && <span className="pm-props__unit-context"><bdi>{place(r.b)}</bdi></span>}
      </span> },
    { key: 'units', label: t('الوحدات', 'Units'), kind: 'number', phone: 'fact', value: (r) => r.b.units },
    { key: 'occupied', label: t('المشغولة', 'Occupied'), kind: 'number', phone: 'fact', value: (r) => r.b.occupied },
    { key: 'vacant', label: t('الشاغرة', 'Vacant'), kind: 'number', phone: 'fact', value: (r) => r.b.vacant },
    // On a phone card late rent is the card's number: the amount that put the building first (UI-R1-10).
    ...(data?.can.money ? [{ key: 'late', label: t('الإيجار المتأخر', 'Late rent'), kind: 'money' as const, phone: 'number' as const,
      value: (r: Row) => Number(r.b.late?.amount ?? 0),
      // A phone card's number is the amount alone (its days are in the red reason line), and nothing when none is late.
      render: (r: Row) => (r.b.late && Number(r.b.late.amount) > 0
        ? <span className="pm-props__danger-text"><Num>{narrow ? money(Number(r.b.late.amount), isAr ? 'ar' : 'en') : lateWords(r.b.late, isAr)}</Num></span>
        : narrow ? null : <span>—</span>) }] : []),
  ];

  const late = data?.totals.late;
  const occupancy = data && data.totals.units > 0 ? Math.round((data.totals.occupied / data.totals.units) * 100) : 0;
  const rentHref = access.rent ? '/property-management/rent' : undefined;
  const addUnit = canManage && status === 'ready' ? <Button icon={<icons.plus />} fullWidth={narrow} onClick={() => onAdd('unit')}>{t('إضافة وحدة', 'Add a unit')}</Button> : undefined;
  const tools = <div className="pm-props__top-tools">
    <Button tone="quiet" icon={<RefreshCw aria-hidden="true" />} busy={load.loading && Boolean(data)} onClick={() => { void load.reload(); }}>{t('تحديث', 'Refresh')}</Button>
    {canManage && <Button tone="secondary" icon={<Building2 aria-hidden="true" />} onClick={() => onAdd('building')}>{t('إضافة مبنى', 'Add a building')}</Button>}
    {mayImport && <Button tone="secondary" icon={<Upload aria-hidden="true" />} onClick={() => placeOpen('pm-import-x-new', '1')}>{t('استيراد', 'Import')}</Button>}
    {!narrow && addUnit}
  </div>;
  const subtitle = data ? t(`${arCount(realBuildings, AR_BUILDINGS)} · ${arCount(data.totals.units, AR_UNITS)}`, `${number(realBuildings)} ${realBuildings === 1 ? 'building' : 'buildings'} · ${number(data.totals.units)} units`) : undefined;

  return <div className="pm-props" dir={standardDirection(language)}>
    <PageTop title={t('الأملاك', 'Properties')} phone={narrow} subtitle={subtitle} action={status === 'ready' || status === 'empty' ? tools : undefined} />
    {narrow && (status === 'ready' || status === 'empty') && tools}
    {notice}
    <ViewTabs view="buildings" onChange={switchView} counts={{ buildings: data ? realBuildings : undefined, units: data?.totals.units }}>
      <ScreenState
        status={status}
        loading={{ variant: 'list', label: t('جارٍ التحميل…', 'Loading…') }}
        empty={{
          message: canManage ? t('ستظهر هنا المباني ووحداتها. ابدأ بإضافة مبنى أو وحدة.', 'Buildings and their units will appear here. Start by adding a building or a unit.')
            : t('ستظهر هنا المباني ووحداتها.', 'Buildings and their units will appear here.'),
          action: canManage ? { label: t('إضافة وحدة', 'Add a unit'), icon: <icons.plus />, onClick: () => onAdd('unit') } : undefined,
        }}
        failed={{ message: load.error, onRetry: async () => { if (!await load.reload()) throw new Error(load.error); } }}
        noAccess={{ message: t('لا تملك صلاحية عرض المباني.', 'You do not have access to the buildings.') }}
      >
        {data && <div className="pm-props__list">
          {load.error && load.attempt !== dismissed && <FailureBanner message={load.error} attempt={load.attempt}
            onRetry={async () => { if (!await load.reload()) throw new Error(load.error); }} onClose={() => setDismissed(load.attempt)} />}
          <div className="pm-props__tiles" role="group" aria-label={t('أرقام المحفظة', 'Portfolio numbers')}>
            <Tile label={t('الوحدات', 'Units')} value={number(data.totals.units)} line={t(`${number(data.totals.occupied)} مشغولة`, `${number(data.totals.occupied)} occupied`)} onOpen={() => onOpenUnits()} />
            <Tile label={t('نسبة الإشغال', 'Occupancy')} value={`${number(occupancy)}%`} line={t(`${number(data.totals.occupied)} من ${number(data.totals.units)}`, `${number(data.totals.occupied)} of ${number(data.totals.units)}`)} onOpen={() => onOpenUnits('occupied')} />
            <Tile label={t('الشاغرة', 'Vacant')} value={number(data.totals.vacant)}
              line={data.totals.preparing ? t(`و${number(data.totals.preparing)} قيد التجهيز`, `and ${number(data.totals.preparing)} being prepared`) : undefined} onOpen={() => onOpenUnits('vacant')} />
            {data.can.money && late
              ? <Tile label={t('الإيجار المتأخر', 'Late rent')} value={money(Number(late.amount), isAr ? 'ar' : 'en')} danger={Number(late.amount) > 0}
                line={Number(late.amount) > 0 ? lateWords({ ...late, amount: Number(late.amount) }, isAr).split(' · ').slice(1).join(' · ') : t('لا متأخرات', 'Nothing late')}
                href={rentHref} onOpen={rentHref ? () => openKeepingPlace(rentHref, navigate) : undefined} />
              : <Tile label={t('الإيجار المتأخر', 'Late rent')} value="—" line={moneyHiddenText(data.can.money_hidden_reason, isAr)} />}
          </div>
          <DataList
            rows={rows}
            columns={columns}
            onOpen={(r) => onOpenBuilding(r.id)}
            rowActions={(r) => (r.b.units > 0 ? [{ key: 'peek', label: r.b.id === null ? t('عرض الوحدات بلا مبنى', 'Show the units with no building') : t(`عرض وحدات ${r.name}`, `Show the units in ${r.name}`), text: t('عرض الوحدات', 'Show units'),
              icon: <List aria-hidden="true" />, opensDialog: true, onClick: () => setPeek({ id: r.id, name: r.name }) }] : [])}
            rowActionsLabel={t('الوحدات', 'Units')}
            // The units with no building stay the last row (so none goes missing), never moved up as a problem.
            lateReason={(r) => { if (r.b.id === null) return undefined; const p = problems(r.b); return p.length ? p.join(' · ') : undefined; }}
            total={realBuildings}
            empty={{ text: t('لا توجد مبانٍ بعد.', 'No buildings yet.') }}
          />
        </div>}
      </ScreenState>
    </ViewTabs>
    {peek && <UnitPeek id={peek.id} name={peek.name} onClose={() => setPeek(null)}
      onOpenUnit={(unitId) => { setPeek(null); onOpenUnit(unitId); }}
      onOpenBuilding={() => { const target = peek.id; setPeek(null); onOpenBuilding(target); }} />}
    {narrow && addUnit && <>
      <div aria-hidden="true" className="pm-props__bottom-space" />
      <div className="standard-frame__bottom"><div className="standard-frame__phone-action">{addUnit}</div></div>
    </>}
  </div>;
}
