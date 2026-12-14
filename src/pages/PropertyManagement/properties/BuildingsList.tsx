/**
 * «الأملاك» opens on the buildings (prototype 2, change 1): the portfolio's four numbers, then one row per building with
 * its units, occupied, vacant and late rent, buildings with a problem first (late rent, urgent repair, a lease with no
 * Ejar number, a unit being prepared), and a last row for the units with no building, so none goes missing. «كل
 * الوحدات» stays the second view (PropertiesPage's units list). Every count and amount is the database's
 * (app_pm_buildings_overview); money shows only to whoever may see rent, with the reason when it is hidden.
 */
import { useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { List } from 'lucide-react';
import type { ActionsMenuItem } from '@/components/ui/standard/ActionsMenu';
import { StatusChip } from '@/components/ui/standard/Chips';
import { DataList, type DataColumn, type DataRow } from '../PmDataList';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { amountOnly, money, number } from '@/components/ui/standard/format';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { Num } from '@/components/ui/standard/Num';
import { usePmCards } from '../pmRoom';
import { ScreenState, type ScreenStatus } from '@/components/ui/standard/States';
import { ViewSwitch, viewSwitchTabId } from '@/components/ui/standard/ViewSwitch';
import { openKeepingPlace, useBackWithState } from '@/components/ui/standard/useBackWithState';
import { useIsAr, useT } from '../parts';
import { useCanAccessPage } from '@/hooks/usePermission';
import { usePlaceChange, usePlaceOpen } from '../placeLinks';
import { BuildingsApiContext, type BuildingRow, type BuildingsOverview, type Late, type MoneyHidden } from './buildingsApi';
import { useLoadWith, useRecordAccess } from './pieces';
import { KeyFigures, withOpen, type KeyFigureItem } from '@/components/ui/standard/KeyFigure';
import { PropsHeader } from './PropsHeader';
import { UnitPeek } from './UnitPeek';

export type PropertiesView = 'buildings' | 'units';
/** The list state that keeps the chosen view in the URL as pm-props-view (F5). */
export const VIEW_LIST_KEY = 'pm-props';

/** The switch's id; the chosen view is drawn below it in the panel PROPS_PANEL (P13.S1.6). */
const PROPS_SWITCH = 'pm-props-view';
const PROPS_PANEL = 'pm-props-panel';

/** The two views of «الأملاك» as a compact switch in the header row (P13.S1.6); the counts stay off it, since a box and the result count already show them (P13.S2.2). */
export function PropsViewSwitch({ view, onChange }: { view: PropertiesView; onChange: (v: PropertiesView) => void }) {
  const t = useT();
  return <ViewSwitch id={PROPS_SWITCH} panelId={PROPS_PANEL} label={t('عرض الأملاك', 'Properties view')} value={view}
    onChange={(key) => onChange(key === 'units' ? 'units' : 'buildings')}
    items={[{ key: 'buildings', label: t('المباني', 'Buildings') }, { key: 'units', label: t('كل الوحدات', 'All units') }]} />;
}

/** The chosen view's content, labelled by its tab in the switch. */
export function PropsViewPanel({ view, children }: { view: PropertiesView; children: ReactNode }) {
  return <div role="tabpanel" id={PROPS_PANEL} aria-labelledby={viewSwitchTabId(PROPS_SWITCH, view)} className="pm-props__list">{children}</div>;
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

/** Late rent as one line: «17,325 ر.س · عقدان · متأخر 35 يوماً». */
export function lateWords(late: Late, isAr: boolean): string {
  const leases = isAr ? (late.leases === 1 ? 'عقد واحد' : `${number(late.leases)} عقود`) : `${number(late.leases)} ${late.leases === 1 ? 'lease' : 'leases'}`;
  const days = late.days > 0 ? (isAr ? `متأخر ${number(late.days)} يوماً` : `${number(late.days)} days late`) : '';
  return [money(Number(late.amount), isAr ? 'ar' : 'en'), leases, days].filter(Boolean).join(' · ');
}

interface Row extends DataRow { id: string; name: string; b: BuildingRow }

export function BuildingsList({ fallbackHref, notice, onAdd, onOpenUnits, onOpenBuilding, onOpenUnit, switchView, focusBuilding = null }: {
  fallbackHref: string;
  notice: ReactNode;
  onAdd: (kind: 'building' | 'unit') => void;
  /** Opens «كل الوحدات», on one occupancy view when given. */
  onOpenUnits: (occupancy?: 'occupied' | 'vacant') => void;
  onOpenBuilding: (id: string) => void;
  /** A unit opened from the units peek. */
  onOpenUnit: (id: string) => void;
  switchView: (v: PropertiesView) => void;
  /** The building last opened from this list: its open control takes focus again on the way back. */
  focusBuilding?: string | null;
}) {
  const t = useT();
  const isAr = useIsAr();
  const language = useStandardLanguage();
  const narrow = usePmCards();
  const navigate = useNavigate();
  const api = useContext(BuildingsApiContext);
  const access = useRecordAccess();
  const load = useLoadWith(api, (a) => a.overview(), 'overview');
  const data: BuildingsOverview | null = load.data;
  const [dismissed, setDismissed] = useState(0);
  // Back from a building puts the focus on its card or row again, without moving the kept scroll (as C2 does for units).
  const [returning] = useState(focusBuilding);
  const refocused = useRef(false);
  useEffect(() => {
    if (refocused.current || !data || !returning) return;
    refocused.current = true;
    const key = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(returning) : returning;
    document.querySelector<HTMLElement>(`.standard-data-list__row-open[data-row-key="${key}"], .standard-data-list__card-open[data-row-key="${key}"]`)?.focus({ preventScroll: true });
  }, [data, returning]);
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
  // P13.S5.2: the late days get a tag of their own; urgent repairs, leases with no Ejar number and units being prepared
  // are short tags in their own column (noun · count), the same facts the red reason line held.
  const reasonTags = (b: BuildingRow) => [
    b.urgent ? { key: 'urgent', tone: 'danger' as const, label: t(`صيانة عاجلة · ${number(b.urgent)}`, `Urgent repairs · ${number(b.urgent)}`) } : null,
    b.ejar_missing ? { key: 'ejar', tone: 'sand' as const, label: t(`بلا رقم إيجار · ${number(b.ejar_missing)}`, `No Ejar number · ${number(b.ejar_missing)}`) } : null,
    b.preparing ? { key: 'preparing', tone: 'quiet' as const, label: t(`قيد التجهيز · ${number(b.preparing)}`, `Being prepared · ${number(b.preparing)}`) } : null,
  ].filter(Boolean) as Array<{ key: string; tone: 'danger' | 'sand' | 'quiet'; label: string }>;
  const lateOn = (b: BuildingRow) => Boolean(b.late && Number(b.late.amount) > 0);
  const leasesWords = (n: number) => (isAr ? (n === 1 ? 'عقد واحد' : `${number(n)} عقود`) : `${number(n)} ${n === 1 ? 'lease' : 'leases'}`);
  const columns: DataColumn<Row>[] = [
    { key: 'name', label: t('المبنى', 'Building'), kind: 'text', primary: true, phone: 'title', value: (r) => r.name,
      render: (r) => <span className="pm-props__unit-cell pm-props__unit-cell--inline">
        <span className="pm-props__unit-name"><bdi>{r.name}</bdi></span>
        {/* UI-SP-02 (P13.S9.4): a phone card is at most three lines (name and late amount; reasons and units), so the
            place shows on computers and on the building's own page. */}
        {!narrow && place(r.b) && <span className="pm-props__unit-context" title={place(r.b)}><bdi>{place(r.b)}</bdi></span>}
      </span> },
    { key: 'units', label: t('الوحدات', 'Units'), kind: 'number', phone: 'fact', value: (r) => r.b.units },
    // P13.S9.4: a phone card keeps the name, the late amount, the units count and the reason line; occupied and vacant
    // open with the building (its units box says «n مشغولة · n شاغرة»).
    { key: 'occupied', label: t('المشغولة', 'Occupied'), kind: 'number', phone: false, value: (r) => r.b.occupied },
    { key: 'vacant', label: t('الشاغرة', 'Vacant'), kind: 'number', phone: false, value: (r) => r.b.vacant },
    // «ر.س» is the column's unit (P13.S5.4); on a phone card late rent is the card's number (UI-R1-10).
    // RV-SP-D1 (8 Dec): on a computer the lateness (days and leases) sits under the amount in the same cell instead of a
    // column of its own, so TEST-length rows fit the list's 970 px; the column still sorts by the amount, and the list's
    // own order already puts the most days late first.
    ...(data?.can.money ? [{ key: 'late', label: t('المتأخر (ر.س)', 'Late (SAR)'), kind: 'money' as const, phone: 'number' as const,
      value: (r: Row) => Number(r.b.late?.amount ?? 0),
      render: (r: Row) => (lateOn(r.b)
        ? (narrow ? <span className="pm-props__danger-text"><Num>{money(Number(r.b.late!.amount), language)}</Num></span>
          : <span className="pm-props__late-cell">
            <span className="pm-props__danger-text"><Num>{amountOnly(Number(r.b.late!.amount))}</Num></span>
            <span className="pm-props__tags">
              {r.b.late!.days > 0 && <StatusChip tone="danger">{t(`متأخر ${number(r.b.late!.days)} يوماً`, `${number(r.b.late!.days)} days late`)}</StatusChip>}
              <span className="pm-props__quiet">{leasesWords(r.b.late!.leases)}</span>
            </span>
          </span>)
        : narrow ? null : <span>—</span>) }] : []),
    { key: 'reasons', label: t('تنبيهات', 'Alerts'), kind: 'text', phone: false, value: (r) => reasonTags(r.b).map((x) => x.label).join(' · '),
      render: (r) => { const tags = r.b.id === null ? [] : reasonTags(r.b); return tags.length ? <span className="pm-props__tags">{tags.map((x) => <StatusChip key={x.key} tone={x.tone}>{x.label}</StatusChip>)}</span> : <span>—</span>; } },
  ];

  const late = data?.totals.late;
  const occupancy = data && data.totals.units > 0 ? Math.round((data.totals.occupied / data.totals.units) * 100) : 0;
  const rentHref = access.rent ? '/property-management/rent' : undefined;
  const ready = status === 'ready' || status === 'empty';
  // One main («إضافة وحدة»), one secondary («إضافة مبنى»), and «استيراد» in the one menu (P13.S1.2); refresh is a quiet icon.
  const more: ActionsMenuItem[] = ready && mayImport ? [{ key: 'import', label: t('استيراد', 'Import'), onClick: () => placeOpen('pm-import-x-new', '1') }] : [];
  const figures: KeyFigureItem[] = data ? [
    { key: 'units', label: t('الوحدات', 'Units'), value: number(data.totals.units), hint: t(`${number(data.totals.occupied)} مشغولة`, `${number(data.totals.occupied)} occupied`),
      openLabel: t('عرض كل الوحدات', 'Show all units'), onOpen: () => onOpenUnits() },
    { key: 'occupancy', label: t('نسبة الإشغال', 'Occupancy'), value: `${number(occupancy)}%`, hint: t(`${number(data.totals.occupied)} من ${number(data.totals.units)}`, `${number(data.totals.occupied)} of ${number(data.totals.units)}`),
      openLabel: t('عرض الوحدات المشغولة', 'Show the occupied units'), onOpen: () => onOpenUnits('occupied') },
    { key: 'vacant', label: t('الشاغرة', 'Vacant'), value: number(data.totals.vacant),
      hint: data.totals.preparing ? t(`و${number(data.totals.preparing)} قيد التجهيز`, `and ${number(data.totals.preparing)} being prepared`) : undefined,
      openLabel: t('عرض الوحدات الشاغرة', 'Show the vacant units'), onOpen: () => onOpenUnits('vacant') },
    data.can.money && late
      ? withOpen({ key: 'late', label: t('المتأخر (ر.س)', 'Late (SAR)'), value: amountOnly(Number(late.amount)), tone: Number(late.amount) > 0 ? 'danger' as const : 'default' as const,
        hint: Number(late.amount) > 0 ? [leasesWords(late.leases), late.days > 0 ? t(`أقدمها متأخر ${number(late.days)} يوماً`, `oldest ${number(late.days)} days late`) : ''].filter(Boolean).join(' · ') : t('لا متأخرات', 'Nothing late'),
      }, rentHref ? { openLabel: t('فتح التحصيل', 'Open collection'), href: rentHref, onOpen: () => openKeepingPlace(rentHref, navigate) } : null)
      : { key: 'late', label: t('المتأخر', 'Late'), value: '—', hint: moneyHiddenText(data.can.money_hidden_reason, isAr) },
  ] : [];

  return <div className="pm-props" dir={standardDirection(language)}>
    <PropsHeader title={t('الأملاك', 'Properties')}
      views={<PropsViewSwitch view="buildings" onChange={switchView} />}
      refresh={ready ? { busy: load.loading && Boolean(data), onClick: () => { void load.reload(); } } : undefined}
      // With nothing yet, the empty line's one main button is «إضافة مبنى», the usual first step, in sight on a phone
      // too; «إضافة وحدة» is the header's secondary action (the bottom bar's menu on a phone) (BW-SP-04, UI-SP-10).
      main={canManage && status === 'ready' ? { key: 'add-unit', label: t('إضافة وحدة', 'Add a unit'), onClick: () => onAdd('unit') } : null}
      secondary={!canManage ? null : status === 'ready' ? { key: 'add-building', label: t('إضافة مبنى', 'Add a building'), onClick: () => onAdd('building') }
        : status === 'empty' ? { key: 'add-unit', label: t('إضافة وحدة', 'Add a unit'), onClick: () => onAdd('unit') } : null}
      more={more} />
    {notice}
    <PropsViewPanel view="buildings">
      <ScreenState
        status={status}
        loading={{ variant: 'list', label: t('جارٍ التحميل…', 'Loading…') }}
        empty={{
          message: canManage ? t('ستظهر هنا المباني ووحداتها. ابدأ بإضافة مبنى أو وحدة.', 'Buildings and their units will appear here. Start by adding a building or a unit.')
            : t('ستظهر هنا المباني ووحداتها.', 'Buildings and their units will appear here.'),
          action: canManage ? { label: t('إضافة مبنى', 'Add a building'), onClick: () => onAdd('building') } : undefined,
        }}
        failed={{ message: load.error, onRetry: async () => { if (!await load.reload()) throw new Error(load.error); } }}
        noAccess={{ message: t('لا تملك صلاحية عرض المباني.', 'You do not have access to the buildings.') }}
      >
        {data && <div className="pm-props__list pm-props__list--buildings">
          {load.error && load.attempt !== dismissed && <FailureBanner message={load.error} attempt={load.attempt}
            onRetry={async () => { if (!await load.reload()) throw new Error(load.error); }} onClose={() => setDismissed(load.attempt)} />}
          <KeyFigures label={t('أرقام المحفظة', 'Portfolio numbers')} items={figures} />
          <DataList
            rows={rows}
            columns={columns}
            keepPlace="pm-buildings"
            onOpen={(r) => onOpenBuilding(r.id)}
            // The units peek is the owner's own request (6 Dec, item 3), so phone cards keep it in the shared card's
            // action row; UI-SP-02's three lines are the card's text (P13.S9.4).
            rowActions={(r) => (r.b.units > 0 ? [{ key: 'peek', label: r.b.id === null ? t('عرض الوحدات بلا مبنى', 'Show the units with no building') : t(`عرض وحدات ${r.name}`, `Show the units in ${r.name}`), text: t('عرض الوحدات', 'Show units'),
              icon: <List aria-hidden="true" />, opensDialog: true, onClick: () => setPeek({ id: r.id, name: r.name }) }] : [])}
            rowActionsLabel={t('عرض الوحدات', 'Show units')}
            // The units with no building stay the last row (so none goes missing), never moved up as a problem.
            // UI-SP-02 (P13.S9.4): a phone card names the first problem and counts the rest; all of them show on the
            // building's page and in the computer's columns.
            lateReason={(r) => { if (r.b.id === null) return undefined; const p = problems(r.b); return !p.length ? undefined : narrow && p.length > 1 ? `${p[0]} · \u2066+${number(p.length - 1)}\u2069` : p.join(' · '); }}
            total={realBuildings}
            // On a computer the reasons show as their own columns («التأخير», «تنبيهات»), so the line under the name is
            // hidden; the red edge, problems first and the open control's description stay (P13.S5.2). A phone card has
            // no such columns, so it keeps the line. Rows show the open chevron (S5.8).
            lateReasonLine={narrow}
            openCue
            empty={{ text: t('لا توجد مبانٍ بعد.', 'No buildings yet.') }}
          />
        </div>}
      </ScreenState>
    </PropsViewPanel>
    {peek && <UnitPeek id={peek.id} name={peek.name} onClose={() => setPeek(null)}
      onOpenUnit={(unitId) => { setPeek(null); onOpenUnit(unitId); }}
      onOpenBuilding={() => { const target = peek.id; setPeek(null); onOpenBuilding(target); }} />}
  </div>;
}
