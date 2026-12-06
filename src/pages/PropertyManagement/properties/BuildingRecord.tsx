/**
 * A building as its own page (prototype 2, change 2; SPEC L2), opened from «الأملاك» as ?building=<id> (?building=none:
 * the units with no building). A fixed header with the building's place and who is in charge and the same buttons in
 * the same place (its log, «تعديل المبنى», «إضافة وحدة»), then this month's collection, its units (each unit and tenant
 * a link), the owners summed up from the units' shares, open maintenance, and its papers and Ejar details. An empty
 * section stays in its place with a «لا…» line (S1). Every figure and every permission is the database's
 * (app_pm_building and its `can`); a name whose page the person cannot open is shown as text.
 * Places (owner decision 2026-12-06, docs/property-management.md): the owners list says which management agreement
 * covers each owner here and opens it over this page (pm.agreements.view); an owner without one gets «اتفاقية جديدة»
 * on its row for pm.agreements.manage, starting with that owner and their units here; the building's papers are found and attached here (RecordPapers, the keys that list them).
 */
import { Fragment, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, FileText, History, Pencil } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { DataList, type DataColumn, type DataRow } from '@/components/ui/standard/DataList';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { ListControls } from '@/components/ui/standard/ListControls';
import { money, number } from '@/components/ui/standard/format';
import { backIcon, icons } from '@/components/ui/standard/icons';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { Num } from '@/components/ui/standard/Num';
import { Overlay } from '@/components/ui/standard/Overlay';
import { PageTop } from '@/components/ui/standard/PageTop';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { ScreenState, type ScreenStatus } from '@/components/ui/standard/States';
import { openKeepingPlace, useBackWithState } from '@/components/ui/standard/useBackWithState';
import { AGREEMENT_STATUS, REQUEST_STATUS, word } from '@/lib/propertyManagement/labels';
import { useIsAr, useT } from '../parts';
import { EjarDetailsTask } from '../EjarDetailsTask';
import { RecordPapers } from '../EjarDetailsPapers';
import { usePlaceOpen, withExtras } from '../placeLinks';
import { BuildingsApiContext, pmLinks, type BuildingPage, type BuildingUnit } from './buildingsApi';
import { AR_UNITS, Tile, arCount, lateWords, moneyHiddenText } from './BuildingsList';
import { filterUnits, type UnitView } from './UnitPeek';
import { Card, DIMENSIONS, HistoryList, RecordLink, StateChip, dayWords, personName, useBackWords, useCameFrom, useReturnCrumb, useLoadWith, useOpenRecord, useRecordAccess, useRecordBack } from './pieces';

const URGENCY: Record<string, [string, string]> = { emergency: ['طارئ', 'Emergency'], high: ['عاجل', 'Urgent'], normal: ['عادي', 'Normal'], low: ['منخفض', 'Low'] };

/** The page's own last-save line on «تعديل المبنى» («حُفظ»), shown for a few seconds after the edit form returns (P5.1). */
export function useSavedFlag(saved: boolean): boolean {
  const [shown, setShown] = useState(saved);
  useEffect(() => {
    if (!saved) return undefined;
    setShown(true);
    const timer = window.setTimeout(() => setShown(false), 4000);
    return () => window.clearTimeout(timer);
  }, [saved]);
  return shown;
}

interface UnitRow extends DataRow { id: string; name: string; u: BuildingUnit }
type Owner = BuildingPage['owners'][number];
interface OwnerRow extends DataRow { id: string; name: string; o: Owner }
type Repair = NonNullable<BuildingPage['repairs']>[number];
interface RepairRow extends DataRow { id: string; name: string; r: Repair }


export default function BuildingRecord({ id, fallbackHref, backLabel, saved, onEdit, onAddUnit, onOpenUnit }: {
  /** A building's id, or 'none' for the units with no building. */
  id: string;
  fallbackHref: string;
  backLabel: string;
  /** The edit form has just saved this building: «تعديل المبنى» says «حُفظ» for a moment. */
  saved: boolean;
  onEdit: () => void;
  onAddUnit: () => void;
  onOpenUnit: (unitId: string) => void;
}) {
  const t = useT();
  const isAr = useIsAr();
  const language = useStandardLanguage();
  const narrow = useNarrowScreen();
  const navigate = useNavigate();
  const api = useContext(BuildingsApiContext);
  const access = useRecordAccess();
  const none = id === 'none';
  const load = useLoadWith(api, (a) => a.building(none ? (null as unknown as string) : id), `building|${id}`);
  const b: BuildingPage | null = load.data;
  const { back } = useBackWithState({ fallbackHref, navigate, ready: Boolean(b) || Boolean(load.error) });
  // Opened from another record (a tenant, a lease…): Back returns there, by the shared return contract (owner finding 2).
  const cameFrom = useCameFrom();
  const recordBack = useRecordBack(back);
  const openRecord = useOpenRecord();
  const placeOpen = usePlaceOpen();
  const backText = useBackWords(backLabel);
  const returnCrumb = useReturnCrumb(recordBack);
  const [search, setSearch] = useState('');
  const [view, setView] = useState<UnitView>('all');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [ejarOpen, setEjarOpen] = useState(false);
  const [dismissed, setDismissed] = useState(0);
  const savedShown = useSavedFlag(saved);
  const status: ScreenStatus = b ? 'ready' : load.code === 'permission_required' || load.code === 'building_not_found' ? 'no-access' : load.error ? 'failed' : 'loading';
  const Back = backIcon(standardDirection(language));
  const title = none ? t('وحدات بلا مبنى', 'Units with no building') : b ? ((isAr ? b.name : b.name_en || b.name) ?? '—') : t('المبنى', 'Building');
  const subtitle = b && !none ? [b.city, b.district, b.number ? t(`مبنى ${b.number}`, `Building ${b.number}`) : '',
    b.manager ? t(`المسؤول: ${personName(b.manager, true)}`, `In charge: ${personName(b.manager, false)}`) : t('بلا مسؤول', 'Nobody in charge')].filter(Boolean).join(' · ') : undefined;

  // One main button: «إضافة وحدة»; the edit and the log keep their places beside it (fixed buttons).
  const actions = b ? <div className="pm-props__top-tools">
    {b.can.history && <Button tone="quiet" icon={<History aria-hidden="true" />} aria-haspopup="dialog" onClick={() => setHistoryOpen(true)}>{t('سجل المبنى', 'Building log')}</Button>}
    {b.can.edit && <Button tone="secondary" icon={savedShown ? <Check aria-hidden="true" /> : <Pencil aria-hidden="true" />} onClick={onEdit}>
      {savedShown ? t('حُفظ', 'Saved') : t('تعديل المبنى', 'Edit building')}</Button>}
    {b.can.add_unit && <Button icon={<icons.plus />} fullWidth={narrow} onClick={onAddUnit}>{t('إضافة وحدة', 'Add a unit')}</Button>}
  </div> : undefined;

  const occupied = (b?.units ?? []).filter((u) => u.occupancy === 'occupied').length;
  const allUnits = b?.units ?? [];
  const shown = useMemo(() => filterUnits(allUnits, search, view), [allUnits, search, view]);
  const rows: UnitRow[] = shown.map((u) => ({ id: u.id, name: u.label, u }));
  const filtered = Boolean(search.trim()) || view !== 'all';
  const columns: DataColumn<UnitRow>[] = [
    { key: 'name', label: t('الوحدة', 'Unit'), kind: 'text', primary: true, phone: 'title', value: (r) => r.name },
    { key: 'occupancy', label: t('الإشغال', 'Occupancy'), kind: 'status', phone: 'chip', value: (r) => word(DIMENSIONS.occupancy, r.u.occupancy, isAr),
      render: (r) => <StateChip dimension="occupancy" code={r.u.occupancy} /> },
    ...(b?.can.tenancy ? [
      { key: 'tenant', label: t('المستأجر', 'Tenant'), kind: 'text' as const, phone: 'fact' as const, value: (r: UnitRow) => r.u.lease?.tenant?.name ?? '—',
        // A phone card is one open control: a link inside it could not be reached, so there the name is text (UI-R1-01).
        render: (r: UnitRow) => (r.u.lease?.tenant ? <RecordLink href={pmLinks.person(r.u.lease.tenant.id, 'tenant')} allowed={access.person && !narrow}>{r.u.lease.tenant.name ?? '—'}</RecordLink> : <span>—</span>) },
      { key: 'ends', label: t('ينتهي العقد', 'Lease ends'), kind: 'date' as const, phone: 'fact' as const, value: (r: UnitRow) => r.u.lease?.ends_on ?? '',
        render: (r: UnitRow) => (r.u.lease ? <RecordLink href={pmLinks.lease(r.u.lease.id)} allowed={access.lease && !narrow}><Num>{dayWords(r.u.lease.ends_on, isAr)}</Num></RecordLink> : <span>—</span>) },
    ] : []),
    ...(b?.can.tenancy && b?.can.money ? [{ key: 'rent', label: t('الإيجار السنوي', 'Annual rent'), kind: 'money' as const, phone: 'fact' as const,
      value: (r: UnitRow) => Number(r.u.lease?.annual_rent ?? 0),
      render: (r: UnitRow) => (r.u.lease?.annual_rent != null ? <Num>{money(Number(r.u.lease.annual_rent), isAr ? 'ar' : 'en')}</Num> : <span>—</span>) }] : []),
  ];
  const lateOf = (r: UnitRow) => (r.u.late && Number(r.u.late.amount) > 0 ? t(`إيجار متأخر ${number(r.u.late.days)} يوماً`, `Rent ${number(r.u.late.days)} days late`) : undefined);

  // Owners as a list (owner finding 4): name as a link, how many units, and the share.
  const ownerRows: OwnerRow[] = (b?.owners ?? []).map((o) => ({ id: o.party_id, name: o.name ?? '—', o }));
  const agreementsOf = (o: Owner) => (b?.agreements ?? []).filter((a) => a.owner.id === o.party_id);
  const shareOf = (o: Owner) => (new Set(o.labels.map((x) => Number(x.share))).size === 1 ? `${number(Number(o.labels[0]?.share ?? 0))}%` : t('حصص مختلفة', 'Mixed shares'));
  const ownerColumns: DataColumn<OwnerRow>[] = [
    { key: 'name', label: t('المالك', 'Owner'), kind: 'text', primary: true, phone: 'title', value: (r) => r.name,
      render: (r) => <RecordLink href={pmLinks.person(r.o.party_id, 'owner')} allowed={access.person}>{r.name}</RecordLink> },
    { key: 'units', label: t('الوحدات', 'Units'), kind: 'text', phone: 'fact', value: (r) => r.o.units,
      render: (r) => <Num>{r.o.units === 1 ? (r.o.labels[0]?.label ?? t('وحدة واحدة', 'One unit')) : t(arCount(r.o.units, AR_UNITS), `${number(r.o.units)} units`)}</Num> },
    { key: 'share', label: t('الحصة', 'Share'), kind: 'text', phone: 'fact', value: (r) => shareOf(r.o), render: (r) => <Num>{shareOf(r.o)}</Num> },
    // The agreements on this building's units, for a holder of pm.agreements.view (null otherwise): each opens over this page.
    ...(b?.agreements ? [{ key: 'agreement', label: t('اتفاقية الإدارة', 'Management agreement'), kind: 'text' as const, phone: 'fact' as const,
      value: (r: OwnerRow) => agreementsOf(r.o).map((a) => a.number).join(' '),
      render: (r: OwnerRow) => {
        const mine = agreementsOf(r.o);
        if (!mine.length) return <span className="pm-props__quiet">{t('بلا اتفاقية', 'No agreement')}</span>;
        return <span>{mine.map((a, i) => <Fragment key={a.id}>{i > 0 && (isAr ? '، ' : ', ')}<RecordLink allowed href={withExtras([], { 'pm-agreements-x-record': a.id })}>
          <Num>{a.number}</Num>{a.status === 'draft' ? ` · ${word(AGREEMENT_STATUS, 'draft', isAr)}` : a.pending_terms > 0 ? t(' · شروط بانتظار الاعتماد', ' · Terms waiting for approval') : ''}</RecordLink></Fragment>)}</span>;
      } }] : []),
  ];
  // Maintenance as counts and rows (owner finding 4): status, urgency and unit, each opening its repair.
  const repairRows: RepairRow[] = (b?.repairs ?? []).map((r) => ({ id: r.id, name: r.title, r }));
  const urgentRepairs = (b?.repairs ?? []).filter((r) => r.urgency === 'emergency' || r.urgency === 'high').length;
  const repairColumns: DataColumn<RepairRow>[] = [
    { key: 'title', label: t('الطلب', 'Request'), kind: 'text', primary: true, phone: 'title', value: (r) => r.name },
    { key: 'status', label: t('الحالة', 'Status'), kind: 'status', phone: 'chip', value: (r) => word(REQUEST_STATUS, r.r.status, isAr) },
    { key: 'urgency', label: t('الأولوية', 'Urgency'), kind: 'text', phone: 'fact', value: (r) => word(URGENCY, r.r.urgency, isAr),
      render: (r) => <span className={r.r.urgency === 'emergency' || r.r.urgency === 'high' ? 'pm-props__danger-text' : undefined}>{word(URGENCY, r.r.urgency, isAr)}</span> },
    { key: 'unit', label: t('الوحدة', 'Unit'), kind: 'text', phone: 'fact', value: (r) => r.r.unit ?? '—' },
    { key: 'opened', label: t('فُتح', 'Opened'), kind: 'date', phone: 'fact', value: (r) => r.r.created_at, render: (r) => <Num>{dayWords(r.r.created_at, isAr)}</Num> },
  ];

  const c = b?.collection;
  const share = c && Number(c.due) > 0 ? Math.round((Number(c.collected) / Number(c.due)) * 100) : null;
  const none_ = (text: string) => <p className="pm-props__quiet">{text}</p>;

  return <div className="pm-props pm-props--record" dir={standardDirection(language)}>
    {(narrow || cameFrom) && <div><Button tone="quiet" icon={<Back />} onClick={recordBack}>{backText}</Button></div>}
    <PageTop title={title} phone={narrow} subtitle={subtitle}
      breadcrumb={[returnCrumb ?? { label: t('الأملاك', 'Properties'), href: fallbackHref, onClick: cameFrom ? () => openKeepingPlace(fallbackHref, navigate) : back }, { label: title }]}
      action={!narrow ? actions : undefined} />
    {narrow && actions}
    <ScreenState status={status} loading={{ variant: 'record', label: t('جارٍ التحميل…', 'Loading…') }}
      failed={{ message: load.error, onRetry: async () => { if (!await load.reload()) throw new Error(load.error); } }}
      noAccess={{ message: t('هذا المبنى غير متاح لك.', 'This building is not available to you.') }}>
      {b && <div className="pm-props__record-body">
        {load.error && load.attempt !== dismissed && <FailureBanner message={load.error} attempt={load.attempt}
          onRetry={async () => { if (!await load.reload()) throw new Error(load.error); }} onClose={() => setDismissed(load.attempt)} />}
        <div className="pm-props__tiles" role="group" aria-label={t('أرقام هذا الشهر', 'This month\'s numbers')}>
          <Tile label={t('الوحدات', 'Units')} value={number(b.units.length)} line={t(`${number(occupied)} مشغولة`, `${number(occupied)} occupied`)} />
          {c ? <>
            <Tile label={t('المستحق هذا الشهر', 'Due this month')} value={money(Number(c.due), isAr ? 'ar' : 'en')} />
            <Tile label={t('المحصّل', 'Collected')} value={money(Number(c.collected), isAr ? 'ar' : 'en')} line={share !== null ? `${number(share)}%` : undefined} />
            <Tile label={t('المتأخر', 'Late')} value={money(Number(c.late.amount), isAr ? 'ar' : 'en')} danger={Number(c.late.amount) > 0}
              line={Number(c.late.amount) > 0 ? lateWords({ ...c.late, amount: Number(c.late.amount) }, isAr).split(' · ').slice(1).join(' · ') : t('لا متأخرات', 'Nothing late')} />
          </> : <Tile label={t('التحصيل', 'Collection')} value="—" line={moneyHiddenText(b.can.money_hidden_reason, isAr)} />}
        </div>
        <Card title={none ? t('الوحدات', 'Units') : t('وحدات المبنى', 'Units in the building')} id="pm-building-units">
          {allUnits.length > 0 && <ListControls
            views={[
              { key: 'all', label: t('الكل', 'All'), count: allUnits.length },
              { key: 'occupied', label: t('المشغولة', 'Occupied'), count: occupied },
              { key: 'vacant', label: t('الشاغرة', 'Vacant'), count: allUnits.filter((u) => u.occupancy === 'vacant').length },
            ]}
            activeView={view} onViewChange={(key) => setView(key as UnitView)}
            search={search} onSearchChange={setSearch}
            searchLabel={t('بحث في وحدات المبنى', 'Search the building\'s units')}
            searchPlaceholder={t('بحث بالوحدة أو المستأجر', 'Search unit or tenant')}
            quickFilters={[]} activeFilters={[]} onActiveFiltersChange={() => undefined}
            resultCount={rows.length} onClearFilters={() => { setSearch(''); setView('all'); }} />}
          <DataList rows={rows} columns={columns} onOpen={(r) => onOpenUnit(r.id)} lateReason={lateOf} total={rows.length} filtered={filtered}
            resetKey={`${search}|${view}`}
            empty={{ text: none ? t('كل الوحدات مرتبطة بمبانٍ.', 'Every unit belongs to a building.') : t('لا وحدات في هذا المبنى بعد.', 'No units in this building yet.') }} />
        </Card>
        <Card title={none ? t('ملاك هذه الوحدات', 'Owners of these units') : t('ملاك المبنى', 'Owners in the building')} id="pm-building-owners">
          {/* An owner here with no agreement gets «اتفاقية جديدة» on its own row, the editor starting with that owner and
              their units here (pm.agreements.manage; the database decides the save). */}
          <DataList rows={ownerRows} columns={ownerColumns} total={ownerRows.length}
            rowActions={b.agreements && b.can.agreements_manage ? (r) => agreementsOf(r.o).length ? [] : [{ key: 'new-agreement', label: `${t('اتفاقية جديدة', 'New agreement')} · ${r.name}`, text: t('اتفاقية جديدة', 'New agreement'), next: true,
              onClick: () => placeOpen('pm-agreements-x-adding', 'new', { agreementStart: { owner: r.o.party_id, ownerLabel: r.name, units: r.o.labels.map((x) => ({ id: x.id, label: x.label })) } }) }] : undefined}
            empty={{ text: t('لا ملاك مسجلين لوحداته.', 'No owners recorded for its units.') }} />
        </Card>
        <Card title={t('الصيانة', 'Maintenance')} id="pm-building-repairs">
          {!b.repairs ? none_(t('طلبات الصيانة تظهر لمن يملك صلاحية عرضها.', 'Repairs show to people who may see maintenance.'))
            : <>
              {b.repairs.length > 0 && <div className="pm-props__tiles pm-props__tiles--small" role="group" aria-label={t('طلبات الصيانة المفتوحة', 'Open maintenance requests')}>
                <Tile label={t('مفتوحة', 'Open')} value={number(b.repairs.length)} />
                <Tile label={t('طارئة أو عاجلة', 'Emergency or urgent')} value={number(urgentRepairs)} danger={urgentRepairs > 0} />
                <Tile label={t('قيد التنفيذ', 'In progress')} value={number(b.repairs.filter((r) => r.status === 'in_progress' || r.status === 'scheduled').length)} />
              </div>}
              <DataList rows={repairRows} columns={repairColumns} total={repairRows.length}
                onOpen={access.repair ? (r) => openRecord(pmLinks.repair(r.id)) : undefined}
                empty={{ text: t('لا طلبات صيانة مفتوحة.', 'No open maintenance requests.') }} />
            </>}
        </Card>
        {!none && <Card title={t('الأوراق وبيانات إيجار', 'Papers and Ejar details')} id="pm-building-papers"
          actions={<Button tone="quiet" icon={<FileText aria-hidden="true" />} onClick={() => setEjarOpen(true)}>{t('بيانات إيجار للمبنى', 'The building\'s Ejar details')}</Button>}>
          <PapersLines b={b} />
        </Card>}
      </div>}
    </ScreenState>
    {b && !none && <Overlay open={historyOpen} onClose={() => setHistoryOpen(false)} title={t('سجل تغييرات المبنى', 'The building\'s change history')}>
      {historyOpen && <HistoryList entity="building" id={b.id} />}
    </Overlay>}
    {b && !none && ejarOpen && <EjarDetailsTask entity="building" id={b.id} name={title} onClose={() => setEjarOpen(false)} />}
  </div>;
}

function PapersLines({ b }: { b: BuildingPage }): ReactNode {
  const t = useT();
  // Found, opened and attached here (places, 2026-12-06): the record papers list, for the keys that list them (`files`).
  return <div className="pm-props__stack">
    {b.files === null ? <p>{t('أوراق المبنى تظهر لمن يملك صلاحية عرض الأوراق.', 'The building\'s papers show to people who may see papers.')}</p>
      : <RecordPapers entity="building" id={b.id} />}
    {b.ejar && <p>{b.ejar.leases === 0 ? t('لا عقود جارية في المبنى.', 'No running leases in the building.')
      : t(`${number(b.ejar.with_number)} من ${number(b.ejar.leases)} عقود لها رقم إيجار.`, `${number(b.ejar.with_number)} of ${number(b.ejar.leases)} leases have an Ejar number.`)}</p>}
  </div>;
}
