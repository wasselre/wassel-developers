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
import { FileText } from 'lucide-react';
import { StatusChip } from '@/components/ui/standard/Chips';
import { EmptyLine } from '@/components/ui/standard/EmptyLine';
import { KeyFigures, type KeyFigureItem } from '@/components/ui/standard/KeyFigure';
import { ShortList } from '@/components/ui/standard/ShortList';
import { Button } from '@/components/ui/standard/Button';
import { DataList, type DataColumn, type DataRow } from '../PmDataList';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { ListControls } from '@/components/ui/standard/ListControls';
import { amountOnly, money, number } from '@/components/ui/standard/format';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { Num } from '@/components/ui/standard/Num';
import { Overlay } from '@/components/ui/standard/Overlay';
import { usePmCards } from '../pmRoom';
import { ScreenState, type ScreenStatus } from '@/components/ui/standard/States';
import { openKeepingPlace, useBackWithState } from '@/components/ui/standard/useBackWithState';
import { AGREEMENT_STATUS, REQUEST_STATUS, word } from '@/lib/propertyManagement/labels';
import { useIsAr, useT } from '../parts';
import { EJAR_DETAILS_INTRO, EjarDetailsTask } from '../EjarDetailsTask';
import { HelpButton } from '@/components/ui/standard/HelpButton';
import { RecordPapers } from '../EjarDetailsPapers';
import { usePlaceOpen, withExtras } from '../placeLinks';
import { BuildingsApiContext, pmLinks, type BuildingPage, type BuildingUnit } from './buildingsApi';
import { AR_UNITS, arCount, lateWords, moneyHiddenText } from './BuildingsList';
import { PropsHeader } from './PropsHeader';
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
type Repair = NonNullable<BuildingPage['repairs']>[number];
interface RepairRow extends DataRow { id: string; name: string; r: Repair }


export default function BuildingRecord({ id, fallbackHref, backLabel, saved, onEdit, onAddUnit, onOpenUnit, notice }: {
  /** A building's id, or 'none' for the units with no building. */
  id: string;
  fallbackHref: string;
  backLabel: string;
  /** The edit form has just saved this building: «تعديل المبنى» says «حُفظ» for a moment. */
  saved: boolean;
  onEdit: () => void;
  onAddUnit: () => void;
  onOpenUnit: (unitId: string) => void;
  /** What a save that opened this building said (BW-5: «مبنى جديد» opens the new building with its message). */
  notice?: ReactNode;
}) {
  const t = useT();
  const isAr = useIsAr();
  const language = useStandardLanguage();
  const narrow = usePmCards();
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
  const title = none ? t('وحدات بلا مبنى', 'Units with no building') : b ? ((isAr ? b.name : b.name_en || b.name) ?? '—') : t('المبنى', 'Building');
  // What the line under the name held (place, number, who is in charge) is the side details card now (P13.S2.1, P13.K1).
  const details: Array<[string, ReactNode]> = b && !none ? [
    [t('المدينة', 'City'), b.city || '—'],
    [t('الحي', 'District'), b.district || '—'],
    [t('رقم المبنى', 'Building number'), <Num>{b.number || '—'}</Num>],
    [t('المسؤول', 'In charge'), b.manager ? personName(b.manager, isAr) : t('بلا مسؤول', 'Nobody in charge')],
  ] : [];

  const occupied = (b?.units ?? []).filter((u) => u.occupancy === 'occupied').length;
  const allUnits = b?.units ?? [];
  const shown = useMemo(() => filterUnits(allUnits, search, view), [allUnits, search, view]);
  const rows: UnitRow[] = shown.map((u) => ({ id: u.id, name: u.label, u }));
  const filtered = Boolean(search.trim()) || view !== 'all';
  const tenancyLine = (r: UnitRow) => (r.u.lease ? [r.u.lease.tenant?.name ?? '—', ...(b?.can.money && r.u.lease.annual_rent != null ? [money(Number(r.u.lease.annual_rent), isAr ? 'ar' : 'en')] : [])].join(' · ') : t('بلا عقد', 'No lease'));
  const columns: DataColumn<UnitRow>[] = [
    { key: 'name', label: t('الوحدة', 'Unit'), kind: 'text', primary: true, phone: 'title', value: (r) => r.name },
    { key: 'occupancy', label: t('الإشغال', 'Occupancy'), kind: 'status', phone: 'chip', value: (r) => word(DIMENSIONS.occupancy, r.u.occupancy, isAr),
      render: (r) => <StateChip dimension="occupancy" code={r.u.occupancy} /> },
    ...(b?.can.tenancy ? [
      { key: 'tenant', label: t('المستأجر', 'Tenant'), kind: 'text' as const, phone: narrow ? false as const : 'fact' as const, value: (r: UnitRow) => r.u.lease?.tenant?.name ?? '—',
        // A phone card is one open control: a link inside it could not be reached, so there the name is text (UI-R1-01).
        render: (r: UnitRow) => (r.u.lease?.tenant ? <RecordLink href={pmLinks.person(r.u.lease.tenant.id, 'tenant')} allowed={access.person && !narrow}>{r.u.lease.tenant.name ?? '—'}</RecordLink> : <span>—</span>) },
      // P13.S9.4 (UI-SP-02): a phone card keeps the tenant and the rent; the lease's end is on the opened unit.
      { key: 'ends', label: t('ينتهي العقد', 'Lease ends'), kind: 'date' as const, phone: false as const, value: (r: UnitRow) => r.u.lease?.ends_on ?? '',
        render: (r: UnitRow) => (r.u.lease ? <RecordLink href={pmLinks.lease(r.u.lease.id)} allowed={access.lease && !narrow}><Num>{dayWords(r.u.lease.ends_on, isAr)}</Num></RecordLink> : <span>—</span>) },
    ] : []),
    ...(b?.can.tenancy && b?.can.money ? [{ key: 'rent', label: t('الإيجار السنوي', 'Annual rent'), kind: 'money' as const, phone: narrow ? false as const : 'fact' as const,
      value: (r: UnitRow) => Number(r.u.lease?.annual_rent ?? 0),
      render: (r: UnitRow) => (r.u.lease?.annual_rent != null ? <Num>{money(Number(r.u.lease.annual_rent), isAr ? 'ar' : 'en')}</Num> : <span>—</span>) }] : []),
    // A phone card says the tenant and the rent as one unlabelled fact, «الاسم · 40,000 ر.س», so they share a line (UI-SP-02-R2).
    ...(narrow && b?.can.tenancy ? [{ key: 'tenancy', label: '', kind: 'text' as const, phone: 'fact' as const, value: (r: UnitRow) => tenancyLine(r),
      // The name alone is isolated, so English reads «name · SAR 54,000.00» whatever script the name is in (UI-PB-02).
      render: (r: UnitRow) => (r.u.lease ? <span><bdi>{r.u.lease.tenant?.name ?? '—'}</bdi>{b?.can.money && r.u.lease.annual_rent != null
        ? <> · <Num>{money(Number(r.u.lease.annual_rent), isAr ? 'ar' : 'en')}</Num></> : null}</span> : <span>{t('بلا عقد', 'No lease')}</span>) }] : []),
  ];
  const lateOf = (r: UnitRow) => (r.u.late && Number(r.u.late.amount) > 0 ? t(`إيجار متأخر ${number(r.u.late.days)} يوماً`, `Rent ${number(r.u.late.days)} days late`) : undefined);

  // Owners as a short side list (P13.S4.3): name as a link, how many units, the share, and the management agreement
  // that covers them here (pm.agreements.view), or «اتفاقية جديدة» for pm.agreements.manage when there is none.
  const agreementsOf = (o: Owner) => (b?.agreements ?? []).filter((a) => a.owner.id === o.party_id);
  const shareOf = (o: Owner) => (new Set(o.labels.map((x) => Number(x.share))).size === 1 ? `${number(Number(o.labels[0]?.share ?? 0))}%` : t('حصص مختلفة', 'Mixed shares'));
  const ownerLine = (o: Owner) => {
    const name = o.name ?? '—';
    const mine = agreementsOf(o);
    return <div className="pm-props__owner-row">
      <span className="pm-props__owner-line">
        <strong><RecordLink href={pmLinks.person(o.party_id, 'owner')} allowed={access.person}>{name}</RecordLink></strong>
        <span className="pm-props__quiet"> · <Num>{o.units === 1 ? (o.labels[0]?.label ?? t('وحدة واحدة', 'One unit')) : t(arCount(o.units, AR_UNITS), `${number(o.units)} units`)}</Num> · <Num>{shareOf(o)}</Num></span>
      </span>
      {b?.agreements && <span className="pm-props__owner-agreement">
        <span className="pm-props__quiet">{t('اتفاقية الإدارة', 'Management agreement')}: </span>
        {mine.length ? mine.map((a, i) => <Fragment key={a.id}>{i > 0 && (isAr ? '، ' : ', ')}<RecordLink allowed href={withExtras([], { 'pm-agreements-x-record': a.id })}>
          <Num>{a.number}</Num>{a.status === 'draft' ? ` · ${word(AGREEMENT_STATUS, 'draft', isAr)}` : a.pending_terms > 0 ? t(' · شروط بانتظار الاعتماد', ' · Terms waiting for approval') : ''}</RecordLink></Fragment>)
          : <span className="pm-props__quiet">{t('بلا اتفاقية', 'No agreement')}</span>}
      </span>}
      {b?.agreements && b.can.agreements_manage && !mine.length && <Button tone="secondary" aria-label={`${t('اتفاقية جديدة', 'New agreement')} · ${name}`}
        onClick={() => placeOpen('pm-agreements-x-adding', 'new', { agreementStart: { owner: o.party_id, ownerLabel: name, units: o.labels.map((x) => ({ id: x.id, label: x.label })) } })}>
        {t('اتفاقية جديدة', 'New agreement')}</Button>}
    </div>;
  };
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
  const inProgress = (b?.repairs ?? []).filter((r) => r.status === 'in_progress' || r.status === 'scheduled').length;
  const vacant = allUnits.filter((u) => u.occupancy === 'vacant').length;
  // Four boxes (P13.S3): units, and this month's due, collected and late, «ر.س» in the label (P13.S3.3).
  const figures: KeyFigureItem[] = b ? [
    { key: 'units', label: t('الوحدات', 'Units'), value: number(b.units.length),
      hint: t(`${number(occupied)} مشغولة · ${number(vacant)} شاغرة`, `${number(occupied)} occupied · ${number(vacant)} vacant`) },
    ...(c ? [
      { key: 'due', label: t('المستحق هذا الشهر (ر.س)', 'Due this month (SAR)'), value: amountOnly(Number(c.due)) },
      { key: 'collected', label: t('المحصّل (ر.س)', 'Collected (SAR)'), value: amountOnly(Number(c.collected)), hint: share !== null ? `${number(share)}%` : undefined },
      { key: 'late', label: t('المتأخر (ر.س)', 'Late (SAR)'), value: amountOnly(Number(c.late.amount)), tone: Number(c.late.amount) > 0 ? 'danger' as const : 'default' as const,
        hint: Number(c.late.amount) > 0 ? lateWords({ ...c.late, amount: Number(c.late.amount) }, isAr).split(' · ').slice(1).join(' · ') : t('لا متأخرات', 'Nothing late') },
    ] : [{ key: 'collection', label: t('التحصيل', 'Collection'), value: '—', hint: moneyHiddenText(b.can.money_hidden_reason, isAr) }]),
  ] : [];
  const repairTags = b?.repairs && b.repairs.length > 0 ? <span className="pm-props__tags">
    <StatusChip tone="quiet">{t(`مفتوحة · ${number(b.repairs.length)}`, `Open · ${number(b.repairs.length)}`)}</StatusChip>
    {urgentRepairs > 0 && <StatusChip tone="danger">{t(`طارئة أو عاجلة · ${number(urgentRepairs)}`, `Emergency or urgent · ${number(urgentRepairs)}`)}</StatusChip>}
    {inProgress > 0 && <StatusChip tone="sand">{t(`قيد التنفيذ · ${number(inProgress)}`, `In progress · ${number(inProgress)}`)}</StatusChip>}
  </span> : undefined;

  return <div className="pm-props pm-props--record" dir={standardDirection(language)}>
    <PropsHeader title={title} kind={none ? undefined : t('مبنى', 'Building')} back={{ label: backText, onClick: recordBack }}
      breadcrumb={[returnCrumb ?? { label: t('الأملاك', 'Properties'), href: fallbackHref, onClick: cameFrom ? () => openKeepingPlace(fallbackHref, navigate) : back }, { label: title }]}
      main={b?.can.add_unit ? { key: 'add-unit', label: t('إضافة وحدة', 'Add a unit'), onClick: onAddUnit } : null}
      secondary={b?.can.edit ? { key: 'edit', label: t('تعديل المبنى', 'Edit building'), saved: savedShown, onClick: onEdit } : null}
      more={b && !none && b.can.history ? [{ key: 'history', label: t('سجل المبنى', 'Building log'), onClick: () => setHistoryOpen(true) }] : []} />
    {notice}
    <ScreenState status={status} loading={{ variant: 'record', label: t('جارٍ التحميل…', 'Loading…') }}
      failed={{ message: load.error, onRetry: async () => { if (!await load.reload()) throw new Error(load.error); } }}
      noAccess={{ message: t('هذا المبنى غير متاح لك.', 'This building is not available to you.') }}>
      {b && <div className="pm-props__record-body">
        {load.error && load.attempt !== dismissed && <FailureBanner message={load.error} attempt={load.attempt}
          onRetry={async () => { if (!await load.reload()) throw new Error(load.error); }} onClose={() => setDismissed(load.attempt)} />}
        <KeyFigures label={t('أرقام هذا الشهر', 'This month\'s numbers')} items={figures} />
        <div className="pm-props__columns">
          <div className="pm-props__main">
            <Card title={none ? t('الوحدات', 'Units') : t('وحدات المبنى', 'Units in the building')} id="pm-building-units">
              {allUnits.length > 0 && <ListControls
                views={[
                  { key: 'all', label: t('الكل', 'All') },
                  { key: 'occupied', label: t('المشغولة', 'Occupied') },
                  { key: 'vacant', label: t('الشاغرة', 'Vacant') },
                ]}
                activeView={view} onViewChange={(key) => setView(key as UnitView)}
                search={search} onSearchChange={setSearch}
                searchLabel={t('بحث في وحدات المبنى', 'Search the building\'s units')}
                searchPlaceholder={t('بحث بالوحدة أو المستأجر', 'Search unit or tenant')}
                quickFilters={[]} activeFilters={[]} onActiveFiltersChange={() => undefined}
                totalShownElsewhere
                resultCount={rows.length} onClearFilters={() => { setSearch(''); setView('all'); }} />}
              {allUnits.length === 0 ? <EmptyLine message={none ? t('كل الوحدات مرتبطة بمبانٍ.', 'Every unit belongs to a building.') : t('لا وحدات في هذا المبنى بعد.', 'No units in this building yet.')}
                action={b.can.add_unit ? { label: t('إضافة وحدة', 'Add a unit'), onClick: onAddUnit } : undefined} />
                : <DataList rows={rows} columns={columns} onOpen={(r) => onOpenUnit(r.id)} lateReason={lateOf} total={rows.length} filtered={filtered}
                  resetKey={`${search}|${view}`} autoMore={false} openCue totalShownElsewhere
                  empty={{ text: t('لا وحدات في هذا المبنى بعد.', 'No units in this building yet.') }} />}
            </Card>
            <Card title={t('الصيانة', 'Repairs')} id="pm-building-repairs" actions={repairTags}>
              {!b.repairs ? <p className="pm-props__quiet">{t('طلبات الصيانة تظهر لمن يملك صلاحية عرضها.', 'Repairs show to people who may see maintenance.')}</p>
                : b.repairs.length === 0 ? <EmptyLine message={t('لا طلبات صيانة مفتوحة.', 'No open maintenance requests.')} />
                  : <DataList rows={repairRows} columns={repairColumns} total={repairRows.length} autoMore={false} openCue
                    // «مفتوحة · n» in the card head already counts them (P13.S2.2).
                    totalShownElsewhere
                    onOpen={access.repair ? (r) => openRecord(pmLinks.repair(r.id)) : undefined}
                    empty={{ text: t('لا طلبات صيانة مفتوحة.', 'No open maintenance requests.') }} />}
            </Card>
            {/* Papers are a table that needs the width (P13.S4.1), so they stay in the main column. */}
            {!none && <PapersCard b={b} onEjar={() => setEjarOpen(true)} />}
          </div>
          <div className="pm-props__side">
            {!none && <Card title={t('تفاصيل المبنى', 'Building details')} id="pm-building-details">
              <dl className="pm-props__facts pm-props__facts--two">{details.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
            </Card>}
            <Card title={none ? t('ملاك هذه الوحدات', 'Owners of these units') : t('ملاك المبنى', 'Owners in the building')} id="pm-building-owners">
              <ShortList label={none ? t('ملاك هذه الوحدات', 'Owners of these units') : t('ملاك المبنى', 'Owners in the building')} items={b.owners}
                itemKey={(o) => o.party_id} renderItem={ownerLine}
                empty={<EmptyLine message={t('لا ملاك مسجلين لوحداته.', 'No owners recorded for its units.')} />} />
            </Card>
          </div>
        </div>
      </div>}
    </ScreenState>
    {b && !none && <Overlay open={historyOpen} onClose={() => setHistoryOpen(false)} title={t('سجل تغييرات المبنى', 'The building\'s change history')}>
      {historyOpen && <HistoryList entity="building" id={b.id} />}
    </Overlay>}
    {b && !none && ejarOpen && <EjarDetailsTask entity="building" id={b.id} name={title} onClose={() => setEjarOpen(false)} />}
  </div>;
}

/**
 * The building's papers and Ejar details in one card (UI-SP-06, P13.S4.4/S4.5): «بيانات إيجار للمبنى» and «إرفاق ورقة»
 * in its head, how many running leases have an Ejar number behind its ⓘ with what the Ejar details hold, and no papers
 * as one quiet line ending in «إرفاق ورقة». Found, opened and attached here (places, 2026-12-06), for the keys that list
 * them (`files`).
 */
function PapersCard({ b, onEjar }: { b: BuildingPage; onEjar: () => void }): ReactNode {
  const t = useT();
  const coverage = b.ejar && (b.ejar.leases === 0 ? t('لا عقود جارية في المبنى.', 'No running leases in the building.')
    : t(`${number(b.ejar.with_number)} من ${number(b.ejar.leases)} عقود لها رقم إيجار.`, `${number(b.ejar.with_number)} of ${number(b.ejar.leases)} leases have an Ejar number.`));
  const head = (attach: ReactNode, hint: string | null) => <>
    <HelpButton topic={t('بيانات إيجار', 'Ejar details')}><p>{t(...EJAR_DETAILS_INTRO.building)}</p>{coverage && <p>{coverage}</p>}{hint && <p>{hint}</p>}</HelpButton>
    <Button tone="secondary" icon={<FileText aria-hidden="true" />} onClick={onEjar}>{t('بيانات إيجار للمبنى', 'The building\'s Ejar details')}</Button>
    {attach}
  </>;
  const card = (attach: ReactNode, body: ReactNode, hint: string | null = null) => <Card title={t('الأوراق وبيانات إيجار', 'Papers and Ejar details')} id="pm-building-papers" actions={head(attach, hint)}>{body}</Card>;
  if (b.files === null) return card(null, <p className="pm-props__quiet">{t('أوراق المبنى تظهر لمن يملك صلاحية عرض الأوراق.', 'The building\'s papers show to people who may see papers.')}</p>);
  return <RecordPapers entity="building" id={b.id} frame={({ attach, body, hint }) => card(attach, body, hint)} />;
}
