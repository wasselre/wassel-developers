/**
 * Sales → «الوسطاء» (docs/sales/brokers-and-collections.md, docs/sales/broker-portal.md): the
 * broker directory, the clients registered for a broker and a project, the requests a person
 * reviews, each broker's portal access, and the rules. Each part opens with its own
 * permission and the database enforces it (app_broker_directory, app_broker_registration_list,
 * app_broker_action, app_broker_review_list, app_broker_portal_admin).
 *
 * On the design standard (SPEC L1 lists, L5 sheets): the page title, the sections as tabs, each list with its views,
 * search and its one main button; forms open as sheets. PARITY.md in the job folder lists what is kept.
 */
import { useContext, useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip, type StatusTone } from '@/components/ui/standard/Chips';
import { DataList, type DataColumn, type DataRow, type DataRowAction } from '@/components/ui/standard/DataList';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { StandardForm, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { icons } from '@/components/ui/standard/icons';
import { standardDirection } from '@/components/ui/standard/language';
import { ListControls, type ActiveFilter } from '@/components/ui/standard/ListControls';
import { Overlay } from '@/components/ui/standard/Overlay';
import { PageTop } from '@/components/ui/standard/PageTop';
import { useNarrowPage, useNarrowScreen } from '@/components/ui/standard/responsive';
import { SearchPicker, type SearchOption } from '@/components/ui/standard/SearchPicker';
import { ScreenState, type ScreenStatus } from '@/components/ui/standard/States';
import { Tabs } from '@/components/ui/standard/Tabs';
import { searchMatches } from '@/components/ui/standard/search';
import { useListState } from '@/components/ui/standard/useListState';
import { useHas } from '@/lib/access/useAccess';
import {
  BROKER_STATUSES, BROKER_STATUS_LABEL, BrokersApiContext, COMMISSION_STATUS_LABEL, REGISTRATION_STATES, REGISTRATION_STATE_LABEL,
  type Broker, type BrokerInput, type BrokerStatus, type ClientHit, type Registration, type RegistrationList, type RegistrationState,
} from '@/lib/commerce/brokers';
import { commerceError } from '@/lib/commerce/errors';
import { normalizePhone, telUrl } from '@/lib/phone';
import { latinDigits, phone as phoneText } from '@/components/ui/standard/format';

/** U6: a broker's phone calls, as on the client screens (wave 1 rule 5): the number on a phone, «اتصال» on a computer. */
function callAction(raw: string | null, name: string, narrow: boolean, t: (ar: string, en: string) => string): DataRowAction[] {
  const href = raw ? telUrl(normalizePhone(latinDigits(raw))) : null;
  if (!href || !raw) return [];
  return [{ key: 'call', label: `${t('اتصال', 'Call')} ${name}`, text: narrow ? <bdi dir="ltr">{phoneText(raw)}</bdi> : t('اتصال', 'Call'), icon: <icons.phone />, href, next: true }];
}
import { ReviewApiContext } from '@/lib/commerce/brokerPortal';
import { BrokerRulesStandard } from './BrokerRules';
import { PortalPanel } from './PortalPanel';
import { RequestsPanel } from './RequestsPanel';
import {
  Choice, FailureInView, ListTools, MainAction, Note, Num, PhoneText, ReasonSheet, SavedViews, dayLabel, daysWords, nextFailure, percentText, readDecimal, refusalText, screenStatus,
  useLoad, useWords, type Failure,
} from './brokersStandard';

export type BrokersView = 'directory' | 'registrations' | 'requests' | 'portal' | 'rules';
type View = BrokersView;
const STATUS_TONE: Record<BrokerStatus, StatusTone> = { active: 'success', suspended: 'sand', inactive: 'quiet' };
const STATE_TONE: Record<RegistrationState, StatusTone> = { active: 'success', expired: 'sand', ended: 'quiet' };
/** One read of the registrations returns at most this many (supabaseBrokersApi p_limit). */
export const REGISTRATIONS_PAGE = 200;
/** The client search returns at most this many (app_broker_client_search LIMIT 20). */
export const CLIENT_SEARCH_LIMIT = 20;

/**
 * `only`: one part alone, as a section of the Brokers workspace (src/pages/Brokers/BrokersWorkspace.tsx), whose bar
 * names it and opens it by its own key; the page's title and its own tabs are then left out. Without it (the design
 * previews) the page shows every part the person holds, as tabs under its title.
 */
export default function BrokersPage({ only }: { only?: BrokersView } = {}) {
  const { lang, t } = useWords();
  const narrow = useNarrowScreen();
  const canDirectory = useHas('brokers', 'brokerage.directory.view');
  const canRegistrations = useHas('brokers', 'brokerage.registrations.view');
  const canRules = useHas('brokers', 'brokerage.settings');
  const canReview = useHas('brokers', 'brokerage.registrations.review');
  const canPortal = useHas('brokers', 'brokerage.portal.view');
  const views = useMemo(() => [
    canDirectory && { key: 'directory' as const, label: t('الدليل', 'Directory') },
    canRegistrations && { key: 'registrations' as const, label: t('التسجيلات', 'Registrations') },
    canReview && { key: 'requests' as const, label: t('الطلبات', 'Requests') },
    canPortal && { key: 'portal' as const, label: t('البوابة', 'Portal') },
    canRules && { key: 'rules' as const, label: t('القواعد', 'Rules') },
  ].filter((v): v is { key: View; label: string } => !!v), [canDirectory, canRegistrations, canReview, canPortal, canRules, lang]); // eslint-disable-line react-hooks/exhaustive-deps
  const [picked, setPicked] = useState<View | null>(() => {
    const asked = new URLSearchParams(window.location.search).get('brokers-section');
    return (asked as View | null) ?? null;
  });
  const view = picked && views.some((v) => v.key === picked) ? picked : views[0]?.key;
  const content = (key: View) => {
    if (key === 'directory') return <Directory />;
    if (key === 'registrations') return <Registrations />;
    if (key === 'requests') return <RequestsPanel />;
    if (key === 'portal') return <PortalPanel />;
    return <BrokerRulesStandard />;
  };

  if (only) {
    return (
      <div className={`brokers-screen${narrow ? ' brokers-screen--phone' : ''}`} dir={standardDirection(lang)}>
        {content(only)}
      </div>
    );
  }
  return (
    <div className={`brokers-screen${narrow ? ' brokers-screen--phone' : ''}`} dir={standardDirection(lang)} role="region" aria-label={t('الوسطاء', 'Brokers')}>
      <PageTop
        title={t('الوسطاء', 'Brokers')}
        help={{ topic: t('الوسطاء', 'Brokers'), content: <p>{t('دليل الوسطاء، وتسجيل عملائهم لكل مشروع، وبوابتهم. لا يصبح طلب الوسيط تسجيلاً إلا باعتماد شخص.', 'The broker directory, the clients registered for each project, and their portal. A broker’s request becomes a registration only when a person approves it.')}</p> }}
        phone={narrow}
      />
      {views.length > 1 && view
        ? <Tabs label={t('أقسام الوسطاء', 'Broker sections')} urlKey="brokers-section" selectedKey={view} onChange={(key) => setPicked(key as View)}
          items={views.map((v) => ({ key: v.key, label: v.label, content: v.key === view ? content(v.key) : null }))} />
        : view ? content(view)
          : <ScreenState status="no-access" loading={{ variant: 'list', label: '' }} failed={{ message: '', attempt: 1, onRetry: () => undefined }}>{null}</ScreenState>}
    </div>
  );
}

/** Narrower than this (a tablet, beside the side menu folded or open) the tables hide their rows' buttons: the rows are cards. */
const TABLE_WIDTH = 780;

interface BrokerRow extends DataRow { broker: Broker }

function Directory() {
  const { isAr, t } = useWords();
  const narrow = useNarrowScreen();
  const [pageRef, squeezed] = useNarrowPage(TABLE_WIDTH);
  const slim = squeezed > 0 && !narrow;
  const api = useContext(BrokersApiContext);
  const canManage = useHas('brokers', 'brokerage.directory.manage');
  const { data, failure, loading, reload } = useLoad(() => api.directory(), [api]);
  const list = useListState('brokers', { view: 'all', pageSize: 50 });
  const [editing, setEditing] = useState<Broker | 'new' | null>(null);
  const [closed, setClosed] = useState(0);
  const brokers = data?.brokers ?? [];
  const counts = Object.fromEntries(BROKER_STATUSES.map((s) => [s, brokers.filter((b) => b.status === s).length])) as Record<BrokerStatus, number>;
  const status = (BROKER_STATUSES as string[]).includes(list.view) ? list.view as BrokerStatus : '';
  const rows: BrokerRow[] = brokers
    .filter((b) => (!status || b.status === status) && (!list.search.trim() || searchMatches(list.search, b.name, b.company ?? '', b.phone, b.fal_licence ?? '')))
    .map((b) => ({ id: b.id, broker: b }));
  const screen: ScreenStatus = screenStatus(data, failure, brokers.length === 0);
  const columns: DataColumn<BrokerRow>[] = [
    { key: 'name', label: t('الوسيط', 'Broker'), kind: 'text', primary: true, phone: 'title', value: (r) => r.broker.name,
      render: (r) => <span className="brokers-cell"><span>{r.broker.name}</span><span className="brokers-cell__sub">{r.broker.company ?? t('بدون شركة', 'No company')}</span></span> },
    { key: 'phone', label: t('الجوال ورخصة فال', 'Phone and FAL licence'), kind: 'text', phone: 'fact', value: (r) => r.broker.phone,
      render: (r) => <span className="brokers-cell"><PhoneText value={r.broker.phone} /><span className="brokers-cell__sub">{t('رخصة فال', 'FAL licence')}: <bdi dir="ltr">{r.broker.fal_licence ?? '—'}</bdi></span></span> },
    { key: 'commission', label: t('العمولة', 'Commission'), kind: 'text', phone: 'fact', value: (r) => r.broker.commission_percent,
      render: (r) => <span className="brokers-cell">
        <Num>{r.broker.commission_percent === null ? `${percentText(data?.rules.default_commission_percent)} ${t('(الافتراضية)', '(default)')}` : percentText(r.broker.commission_percent)}</Num>
        <span className="brokers-cell__sub"><Num>{t(`تسجيلات سارية: ${r.broker.live_registrations}`, `${r.broker.live_registrations} live registration${r.broker.live_registrations === 1 ? '' : 's'}`)}</Num></span></span> },
    { key: 'status', label: t('الحالة', 'Status'), kind: 'status', phone: 'chip', value: (r) => ({ label: BROKER_STATUS_LABEL[r.broker.status][isAr ? 0 : 1], tone: STATUS_TONE[r.broker.status] }),
      render: (r) => <StatusChip tone={STATUS_TONE[r.broker.status]}>{BROKER_STATUS_LABEL[r.broker.status][isAr ? 0 : 1]}</StatusChip> },
  ];
  const rowActions = (r: BrokerRow): DataRowAction[] => [
    ...callAction(r.broker.phone, r.broker.name, narrow || slim, t),
    ...(canManage ? [{ key: 'edit', label: `${t('تعديل', 'Edit')} ${r.broker.name}`, text: t('تعديل', 'Edit'), icon: <icons.settings />, opensDialog: true, next: true, onClick: () => setEditing(r.broker) }] : []),
  ];
  const add = canManage ? <Button icon={<icons.plus />} fullWidth={narrow} aria-haspopup="dialog" onClick={() => setEditing('new')}>{t('وسيط جديد', 'New broker')}</Button> : null;

  return (
    <div ref={pageRef} className="brokers-screen">
      <ScreenState
        status={screen}
        loading={{ variant: 'list', label: t('جارٍ التحميل…', 'Loading…') }}
        empty={{ message: t('لا يوجد وسطاء بعد.', 'No brokers yet.'), action: canManage ? { label: t('وسيط جديد', 'New broker'), icon: <icons.plus />, onClick: () => setEditing('new') } : undefined }}
        failed={{ message: failure?.message ?? '', attempt: failure?.attempt ?? 1, onRetry: () => reload() }}
      >
        <div className="brokers-screen">
          <ListControls
            stacked={slim}
            views={[{ key: 'all', label: t('كل الحالات', 'All statuses'), count: brokers.length },
              ...BROKER_STATUSES.map((s) => ({ key: s, label: BROKER_STATUS_LABEL[s][isAr ? 0 : 1], count: counts[s] }))]}
            activeView={list.view || 'all'}
            onViewChange={list.setView}
            search={list.search}
            onSearchChange={list.setSearch}
            searchLabel={t('بحث في الوسطاء', 'Search brokers')}
            searchPlaceholder={t('ابحث بالاسم أو الشركة أو الجوال أو رقم الرخصة', 'Search name, company, phone or licence')}
            quickFilters={[]}
            activeFilters={list.filters}
            onActiveFiltersChange={list.setFilters}
            resultCount={rows.length}
            onClearFilters={list.clear}
          />
          <ListTools busy={loading} onRefresh={() => { void reload().catch(() => undefined); }} action={add} />
          {failure && data && failure.attempt !== closed && (
            <FailureBanner message={failure.message} attempt={failure.attempt} onRetry={() => reload()} onClose={() => setClosed(failure.attempt)} />
          )}
          <DataList
            cards={slim}
            rows={rows}
            columns={columns}
            rowActions={rowActions}
            rowActionsLabel={t('إجراءات', 'Actions')}
            total={rows.length}
            filtered={list.filtered || Boolean(status)}
            resetKey={list.resetKey}
            limit={list.limit}
            onLimitChange={list.setLimit}
            empty={{ text: t('لا وسطاء يطابقون هذا العرض.', 'No brokers match this view.') }}
          />
        </div>
      </ScreenState>
      {narrow && add && screen === 'ready' && <MainAction>{add}</MainAction>}
      {editing && <BrokerSheet broker={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void reload().catch(() => undefined); }} />}
    </div>
  );
}

function BrokerSheet({ broker, onClose, onSaved }: { broker: Broker | null; onClose: () => void; onSaved: () => void }) {
  const { isAr, t } = useWords();
  const api = useContext(BrokersApiContext);
  const form = useStandardForm();
  const [value, setValue] = useState<BrokerInput>({
    id: broker?.id, name: broker?.name ?? '', company: broker?.company ?? '', phone: broker?.phone ?? '', fal_licence: broker?.fal_licence ?? '',
    status: broker?.status ?? 'active', commission_percent: broker?.commission_percent === null || broker?.commission_percent === undefined ? '' : String(Number(broker.commission_percent)),
    expected_version: broker?.version,
  });
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const set = (patch: Partial<BrokerInput>) => setValue((f) => ({ ...f, ...patch }));
  const percent = readDecimal(value.commission_percent, { max: 100, decimals: 3, isAr });
  const submit = async () => {
    if (!form.check() || busy) return;
    setBusy(true);
    try {
      await api.saveBroker({ ...value, commission_percent: percent.value });
      setFailure(null);
      onSaved();
    } catch (error) {
      setFailure((c) => nextFailure(c, refusalText(error, isAr)));
    } finally { setBusy(false); }
  };
  return (
    <Overlay open onClose={() => { if (!busy) onClose(); }} title={broker ? t('تعديل وسيط', 'Edit broker') : t('وسيط جديد', 'New broker')} closeBlocked={busy}
      phonePresentation="full-screen"
      primary={{ label: t('حفظ', 'Save'), busy, onClick: () => submit() }}
      secondary={{ label: t('إلغاء', 'Cancel'), onClick: () => { if (!busy) onClose(); } }}>
      <StandardForm form={form} className="brokers-sheet" onSubmit={() => { void submit(); }}>
        {failure && <FailureInView failure={failure} onClose={() => setFailure(null)} />}
        <TextField label={t('الاسم', 'Name')} value={value.name} required maxLength={160} onChange={(v) => set({ name: v })} dir="auto" />
        <TextField label={t('الشركة', 'Company')} value={value.company} maxLength={160} onChange={(v) => set({ company: v })} dir="auto" />
        <TextField label={t('الجوال', 'Phone')} type="tel" inputMode="tel" dir="ltr" value={value.phone} required onChange={(v) => set({ phone: v })} />
        <TextField label={t('رقم رخصة فال', 'FAL licence number')} dir="ltr" value={value.fal_licence} maxLength={40} onChange={(v) => set({ fal_licence: v })} />
        <Choice label={t('الحالة', 'Status')} value={value.status} onChange={(v) => set({ status: v as BrokerStatus })}
          options={BROKER_STATUSES.map((s) => ({ value: s, label: BROKER_STATUS_LABEL[s][isAr ? 0 : 1] }))} />
        <TextField label={t('العمولة الافتراضية للوسيط (%)', 'Broker’s default commission (%)')} inputMode="decimal" dir="ltr" value={value.commission_percent}
          hint={t('فارغة تتبع إعدادات المساحة.', 'Empty follows the workspace setting.')}
          onChange={(v) => set({ commission_percent: v })} validate={() => percent.error} />
      </StandardForm>
    </Overlay>
  );
}

interface RegistrationRow extends DataRow { registration: Registration }

function Registrations() {
  const { lang, isAr, t } = useWords();
  const narrow = useNarrowScreen();
  const [pageRef, squeezed] = useNarrowPage(TABLE_WIDTH);
  const slim = squeezed > 0 && !narrow;
  const api = useContext(BrokersApiContext);
  const canManage = useHas('brokers', 'brokerage.registrations.manage');
  // Every loaded registration is drawn: the server's own «عرض المزيد» below loads the next 200 (R5).
  const list = useListState('registrations', { view: 'all', extras: ['broker', 'project'], pageSize: 1000 });
  const filters = { broker: list.extras.broker ?? '', project: list.extras.project ?? '', state: ((REGISTRATION_STATES as string[]).includes(list.view) ? list.view : '') as '' | RegistrationState };
  const [pages, setPages] = useState<Registration[]>([]);
  const [more, setMore] = useState<{ busy: boolean; failure: Failure | null }>({ busy: false, failure: null });
  const { data, failure, loading, reload } = useLoad(async () => { const next = await api.registrations(filters, 0); setPages([]); return next; },
    [api, filters.broker, filters.project, filters.state]);
  const [adding, setAdding] = useState(false);
  const [done, setDone] = useState('');
  // BW-7: a result line belongs to the view and filters it was said in, and goes when the next action starts.
  useEffect(() => { setDone(''); }, [list.resetKey]);
  const [ending, setEnding] = useState<Registration | null>(null);
  const [closed, setClosed] = useState(0);
  const all = [...(data?.registrations ?? []), ...pages];
  const shown = all.filter((r) => !list.search.trim() || searchMatches(list.search, r.client.name ?? '', r.client.phone ?? '', r.project.name ?? '', r.broker.name, r.broker.company ?? ''));
  const rows: RegistrationRow[] = shown.map((r) => ({ id: r.id, registration: r }));
  const total = data?.total ?? 0;
  const screen: ScreenStatus = screenStatus(data, failure);
  const loadMore = async () => {
    setMore({ busy: true, failure: more.failure });
    try {
      const next = await api.registrations(filters, all.length);
      setPages((old) => [...old, ...next.registrations]);
      setMore({ busy: false, failure: null });
    } catch (error) {
      setMore({ busy: false, failure: nextFailure(more.failure, refusalText(error, isAr, 'load')) });
    }
  };
  const brokerOptions: SearchOption[] = (data?.brokers ?? []).map((b) => ({ value: b.id, label: b.name, description: b.company ?? undefined }));
  const projectOptions: SearchOption[] = (data?.projects ?? []).map((p) => ({ value: p.id, label: p.name ?? p.id }));
  const extraFilters: ActiveFilter[] = [
    filters.broker && { key: 'broker', label: `${t('الوسيط', 'Broker')}: ${brokerOptions.find((b) => b.value === filters.broker)?.label ?? ''}`, onRemove: () => list.setExtra('broker', '') },
    filters.project && { key: 'project', label: `${t('المشروع', 'Project')}: ${projectOptions.find((p) => p.value === filters.project)?.label ?? ''}`, onRemove: () => list.setExtra('project', '') },
  ].filter((f): f is ActiveFilter => Boolean(f));
  const columns: DataColumn<RegistrationRow>[] = [
    { key: 'client', label: t('العميل', 'Client'), kind: 'text', primary: true, phone: 'title', value: (r) => r.registration.client.name ?? t('عميل', 'Client'),
      render: (r) => <span className="brokers-cell"><span>{r.registration.client.name ?? t('عميل', 'Client')}</span>
        <span className="brokers-cell__sub">{[r.registration.project.name, r.registration.broker.name, r.registration.broker.company].filter(Boolean).join(' · ')}</span>
        {r.registration.end_reason && <span className="brokers-cell__sub">{t('سبب الإنهاء', 'Ended because')}: {r.registration.end_reason === 'expired' ? t('انتهت المدة', 'it expired') : r.registration.end_reason}</span>}</span> },
    { key: 'dates', label: t('سُجّل · حتى', 'Registered · until'), kind: 'text', phone: 'fact', value: (r) => r.registration.registered_at,
      render: (r) => <span className="brokers-cell"><Num>{`${t('سُجّل', 'Registered')}: ${dayLabel(r.registration.registered_at, lang)}`}</Num>
        <span className="brokers-cell__sub"><Num>{`${t('حتى', 'Until')}: ${dayLabel(r.registration.expires_at, lang)}`}</Num></span></span> },
    { key: 'commission', label: t('العمولة', 'Commission'), kind: 'text', phone: 'fact', value: (r) => (r.registration.commission_status ? COMMISSION_STATUS_LABEL[r.registration.commission_status][isAr ? 0 : 1] : '—') },
    { key: 'state', label: t('الحالة', 'Status'), kind: 'status', phone: 'chip', value: (r) => ({ label: REGISTRATION_STATE_LABEL[r.registration.state][isAr ? 0 : 1], tone: STATE_TONE[r.registration.state] }),
      render: (r) => <StatusChip tone={STATE_TONE[r.registration.state]}>{REGISTRATION_STATE_LABEL[r.registration.state][isAr ? 0 : 1]}</StatusChip> },
  ];
  const rowActions = (r: RegistrationRow): DataRowAction[] => (canManage && r.registration.state !== 'ended'
    ? [{ key: 'end', label: `${t('إنهاء', 'End')} ${r.registration.client.name ?? ''}`.trim(), text: t('إنهاء', 'End'), opensDialog: true, onClick: () => { setDone(''); setEnding(r.registration); } }]
    : []);
  const add = canManage && data ? <Button icon={<icons.plus />} fullWidth={narrow} aria-haspopup="dialog" onClick={() => { setDone(''); setAdding(true); }}>{t('تسجيل عميل', 'Register a client')}</Button> : null;

  return (
    <div ref={pageRef} className="brokers-screen">
      <ScreenState
        status={screen}
        loading={{ variant: 'list', label: t('جارٍ التحميل…', 'Loading…') }}
        failed={{ message: failure?.message ?? '', attempt: failure?.attempt ?? 1, onRetry: () => reload() }}
      >
        <div className="brokers-screen">
          <SavedViews active={list.view || 'all'} onChange={list.setView}
            views={[{ key: 'all', label: t('كل الحالات', 'All statuses'), count: filters.state ? null : String(total) },
              ...REGISTRATION_STATES.map((s) => ({ key: s, label: REGISTRATION_STATE_LABEL[s][isAr ? 0 : 1], count: filters.state === s ? String(total) : null }))]} />
          <ListControls
            stacked={slim}
            views={[]}
            activeView={list.view || 'all'}
            onViewChange={list.setView}
            search={list.search}
            onSearchChange={list.setSearch}
            searchLabel={t('بحث في التسجيلات المحمّلة', 'Search the loaded registrations')}
            searchPlaceholder={t('العميل أو الجوال أو المشروع أو الوسيط', 'Client, phone, project or broker')}
            quickFilters={[]}
            activeFilters={list.filters}
            onActiveFiltersChange={list.setFilters}
            extraFilters={extraFilters}
            moreFiltersLabel={t('الوسيط والمشروع', 'Broker and project')}
            moreFilters={<div className="brokers-sheet">
              <SearchPicker label={t('الوسيط', 'Broker')} options={[{ value: '', label: t('كل الوسطاء', 'All brokers') }, ...brokerOptions]} value={filters.broker} recentKey="sales-brokers-broker" onChange={(v) => list.setExtra('broker', v)} />
              <SearchPicker label={t('المشروع', 'Project')} options={[{ value: '', label: t('كل المشاريع', 'All projects') }, ...projectOptions]} value={filters.project} recentKey="sales-brokers-project" onChange={(v) => list.setExtra('project', v)} />
            </div>}
            resultCount={rows.length}
            onClearFilters={list.clear}
          />
          <ListTools busy={loading} onRefresh={() => { void reload().catch(() => undefined); }} action={add} />
          {done && <p role="status" className="brokers-note brokers-note--success">{done}</p>}
          {all.length < total && <Note>{t(`البحث يشمل التسجيلات المحمّلة فقط (${all.length} من ${total}). حمّل المزيد أو اختر وسيطاً أو مشروعاً لتضييق العرض.`,
            `Search covers only the loaded registrations (${all.length} of ${total}). Load more, or choose a broker or project to narrow the view.`)}</Note>}
          {failure && data && failure.attempt !== closed && (
            <FailureBanner message={failure.message} attempt={failure.attempt} onRetry={() => reload()} onClose={() => setClosed(failure.attempt)} />
          )}
          <DataList
            cards={slim}
            rows={rows}
            columns={columns}
            rowActions={canManage ? rowActions : undefined}
            rowActionsLabel={t('إجراءات', 'Actions')}
            total={rows.length}
            filtered={list.filtered || Boolean(filters.state)}
            resetKey={list.resetKey}
            limit={list.limit}
            onLimitChange={list.setLimit}
            pageSize={1000}
            quietRow={(r) => r.registration.state === 'ended'}
            empty={{ text: t('لا توجد تسجيلات في هذا العرض.', 'No registrations in this view.') }}
          />
          {more.failure && <FailureBanner message={more.failure.message} attempt={more.failure.attempt} onRetry={loadMore} onClose={() => setMore({ ...more, failure: null })} />}
          {all.length < total && <div className="brokers-toolbar">
            <Button tone="secondary" busy={more.busy} onClick={() => { void loadMore(); }}>
              <Num>{t(`عرض المزيد (${all.length} من ${total})`, `Show more (${all.length} of ${total})`)}</Num></Button>
          </div>}
        </div>
      </ScreenState>
      {narrow && add && <MainAction>{add}</MainAction>}
      {adding && data && <RegistrationSheet list={data} onClose={() => setAdding(false)} onSaved={(message) => { setAdding(false); setDone(message); void reload().catch(() => undefined); }} />}
      <ReasonSheet open={Boolean(ending)} title={`${t('إنهاء التسجيل', 'End the registration')} · ${ending?.client.name ?? ''}`}
        label={t('سبب إنهاء التسجيل', 'Why is this registration ending?')} action={t('إنهاء التسجيل', 'End the registration')}
        consequence={t('ينتهي هذا التسجيل الآن ولا يُعاد فتحه؛ يبقى في السجل مع السبب.', 'This registration ends now and cannot be reopened; it stays on record with the reason.')}
        onSubmit={async (reason) => { if (!ending) return; await api.endRegistration(ending.id, reason); setDone(t('أُنهي التسجيل.', 'The registration was ended.')); await reload().catch(() => undefined); }}
        onClose={() => setEnding(null)} />
    </div>
  );
}

function RegistrationSheet({ list, onClose, onSaved }: { list: RegistrationList; onClose: () => void; onSaved: (message: string) => void }) {
  const { lang, isAr, t } = useWords();
  const api = useContext(BrokersApiContext);
  const reviewApi = useContext(ReviewApiContext);
  const form = useStandardForm();
  const [broker, setBroker] = useState('');
  const [project, setProject] = useState('');
  const [note, setNote] = useState('');
  const [hits, setHits] = useState<ClientHit[]>([]);
  const [asked, setAsked] = useState('');
  const [client, setClient] = useState<ClientHit | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [conflict, setConflict] = useState(false);
  const [conflictOpen, setConflictOpen] = useState(false);
  const search = async (query: string) => {
    const q = query.trim();
    setAsked(q);
    if (q.length < 2) { setHits([]); return; }
    try { setHits(await api.searchClients(q)); }
    catch (error) { throw new Error(refusalText(error, isAr, 'load')); }
  };
  const clientOptions: SearchOption[] = [...(client ? [client] : []), ...hits.filter((h) => h.id !== client?.id)]
    .map((h) => ({ value: h.id, label: h.name ?? t('عميل', 'Client'), description: h.phone ?? undefined, keywords: `${h.phone ?? ''} ${asked}` }));
  const submit = async () => {
    if (!client) { setFailure((c) => nextFailure(c, t('اختر عميلاً موجوداً.', 'Choose an existing client.'))); return; }
    if (!broker || !project || busy) { setFailure((c) => nextFailure(c, t('اختر الوسيط والمشروع.', 'Choose the broker and the project.'))); return; }
    if (!form.check()) return;
    setBusy(true); setConflict(false);
    try { await api.register({ broker_id: broker, client_id: client.id, project_id: project, note }); setFailure(null); onSaved(t('سُجّل العميل للوسيط.', 'The client was registered for the broker.')); }
    catch (error) {
      setFailure((c) => nextFailure(c, refusalText(error, isAr)));
      setConflict(error instanceof Error && error.message.startsWith('client_has_broker'));
    } finally { setBusy(false); }
  };
  const days = list.rules.registration_valid_days;
  return (
    <>
      <Overlay open onClose={() => { if (!busy) onClose(); }} title={t('تسجيل عميل لوسيط', 'Register a client for a broker')} closeBlocked={busy}
        phonePresentation="full-screen"
        primary={{ label: t('تسجيل', 'Register'), busy, onClick: () => submit() }}
        secondary={{ label: t('إلغاء', 'Cancel'), onClick: () => { if (!busy) onClose(); } }}>
        <StandardForm form={form} className="brokers-sheet" onSubmit={() => { void submit(); }}>
          {failure && <FailureInView failure={failure} onClose={() => setFailure(null)} />}
          {conflict && client && <div className="brokers-toolbar">
            <Button tone="secondary" aria-haspopup="dialog" onClick={() => setConflictOpen(true)}>{t('إرسال التعارض للمراجعة', 'Send the conflict for review')}</Button>
          </div>}
          <SearchPicker label={t('الوسيط', 'Broker')} value={broker} recentKey="sales-brokers-broker" onChange={(v) => { setBroker(v); setConflict(false); }}
            options={list.brokers.map((b) => ({ value: b.id, label: [b.name, b.company].filter(Boolean).join(' · ') }))} placeholder={t('اختر الوسيط', 'Choose the broker')} />
          <SearchPicker label={t('المشروع', 'Project')} value={project} recentKey="sales-brokers-project" onChange={(v) => { setProject(v); setConflict(false); }}
            options={list.projects.map((p) => ({ value: p.id, label: p.name ?? p.id }))} placeholder={t('اختر المشروع', 'Choose the project')} />
          <SearchPicker label={t('العميل', 'Client')} value={client?.id ?? ''} options={clientOptions} onSearch={search}
            placeholder={t('ابحث بالاسم أو الجوال', 'Search by name or phone')} searchPlaceholder={t('ابحث بالاسم أو الجوال', 'Search by name or phone')}
            onChange={(v) => { setClient(hits.find((h) => h.id === v) ?? client); setConflict(false); }} />
          {asked.length >= 2 && hits.length === 0 && !client && <Note>{t('لا يوجد عميل مطابق ضمن عملائك.', 'No matching client among those you can register.')}</Note>}
          {hits.length >= CLIENT_SEARCH_LIMIT && <Note>{t(`يظهر أول ${CLIENT_SEARCH_LIMIT} عميلاً مطابقاً فقط؛ اكتب أكثر لتضييق البحث.`, `Only the first ${CLIENT_SEARCH_LIMIT} matching clients show; type more to narrow the search.`)}</Note>}
          <TextField label={t('ملاحظة', 'Note')} value={note} maxLength={500} onChange={setNote} dir="auto" />
          <Note>{t(`يبقى التسجيل سارياً ${daysWords(days, lang)}.`, `The registration stays valid for ${daysWords(days, lang)}.`)} {list.rules.multiple_brokers ? t('يمكن أن يكون للعميل أكثر من وسيط.', 'A client can have more than one broker.') : t('للعميل وسيط واحد فقط.', 'A client has one broker only.')}</Note>
        </StandardForm>
        <ConflictSheet open={conflictOpen && Boolean(client)} onClose={() => setConflictOpen(false)}
          onSubmit={async (reason) => { if (!client) return; await reviewApi.requestAction('request_file', { broker_id: broker, client_id: client.id, project_id: project, reason }); onSaved(t('أُرسل التعارض للمراجعة؛ يظهر في الطلبات حتى يقرر فيه مراجع.', 'The conflict was sent for review; it shows in Requests until a reviewer decides.')); }} />
      </Overlay>
    </>
  );
}

/** R8: when both brokers may have a claim, the conflict goes to a reviewer with a reason (not a refusal). */
function ConflictSheet({ open, onClose, onSubmit }: { open: boolean; onClose: () => void; onSubmit: (reason: string) => Promise<unknown> }) {
  const { t } = useWords();
  return <ReasonSheet open={open} danger={false} replace title={t('إرسال التعارض للمراجعة', 'Send the conflict for review')}
    label={t('إن كان للوسيطين حق، اكتب السبب وأرسل التعارض للمراجعة', 'If both brokers may have a claim, write why and send the conflict for review')}
    action={t('إرسال للمراجعة', 'Send for review')} onSubmit={onSubmit} onClose={onClose} />;
}

/** One reason, one button: ending, cancelling, waiving and reversing all ask the same. Kept as it was for
 * Collections/DealSchedule.tsx (another session's screen); the broker screens use ReasonSheet. */
export function ReasonForm({ isAr, label, action, onSubmit, onClose }: { isAr: boolean; label: string; action: string; onSubmit: (reason: string) => Promise<void>; onClose: () => void }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return <form className="flex flex-wrap items-end gap-2 rounded-lg bg-cream/40 p-2" onSubmit={(e) => {
    e.preventDefault(); setBusy(true); setError('');
    onSubmit(reason.trim()).catch((err: unknown) => { setError(commerceError(err, isAr)); setBusy(false); });
  }}>
    {error && <p role="alert" className="w-full text-xs text-red-700">{error}</p>}
    <label className="grid min-w-[200px] flex-1 gap-1 text-xs">{label}<input className="form-input w-full text-xs" value={reason} maxLength={500} required onChange={(e) => setReason(e.target.value)} /></label>
    <button type="submit" disabled={busy || !reason.trim()} className="app-secondary">{action}</button>
    <button type="button" className="app-secondary" onClick={onClose}>{isAr ? 'تراجع' : 'Back'}</button>
  </form>;
}
