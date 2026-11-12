/**
 * HR → «الموظفون» (People), a list on the design standard (SPEC L1): one record per employee. Who sees whom follows
 * hr.people.view (own: yourself; team: the people you manage). Salary, bank and ID show only with
 * hr.people.sensitive and health papers only with hr.people.health; a line manager never sees either, nor leave
 * reasons. An employee record never creates a sign-in, and linking one grants nothing.
 *
 * From the top: the title with the count and «إضافة موظف», the saved views by status with their counts, search and
 * a quick chip, then the list (cards on a phone, a table on a computer). A row opens the person's record
 * (`?hr-person=<id>`); add and edit are their own views (`hr-person=new`, `hr-mode=edit|sensitive`), and back
 * returns to the list with its view, search and loaded count (F5). PARITY.md (review job ds-p2-wave2/hr) lists
 * what is kept.
 */
import { useContext, useEffect, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { HrApiContext, requestKey, type Employee, type HrFileKind, type LeaveRequest, type Row } from '@/lib/hr/api';
import { CASE_KIND, CASE_REASON, CASE_STATUS, EMPLOYEE_STATUS, FILE_KIND, ID_TYPE, LEAVE_CATEGORY, LEAVE_STATUS, word } from '@/lib/hr/labels';
import { balanceText, daysText, paySplitText, riyadhToday } from '@/lib/hr/format';
import { hrError } from '@/lib/hr/errors';
import { useCanAccessPage } from '@/hooks/usePermission';
import { useAccessStore } from '@/lib/access/useAccess';
import { normalizePhone, telUrl } from '@/lib/phone';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip, type StatusTone } from '@/components/ui/standard/Chips';
import { DataList, type DataColumn, type DataRow, type DataStatus } from '@/components/ui/standard/DataList';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { ChoiceCards, FormRow, StandardForm, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { ListControls } from '@/components/ui/standard/ListControls';
import { Overlay } from '@/components/ui/standard/Overlay';
import { PageTop } from '@/components/ui/standard/PageTop';
import { ScreenState, type ScreenStatus } from '@/components/ui/standard/States';
import { canReturn } from '@/components/ui/standard/useBackWithState';
import { latinDigits, money, phone as formatPhone } from '@/components/ui/standard/format';
import { backIcon, icons } from '@/components/ui/standard/icons';
import { standardDirection, standardText } from '@/components/ui/standard/language';
import { Num } from '@/components/ui/standard/Num';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { useListState } from '@/components/ui/standard/useListState';
import { LEAVE_TONE } from './MyHrPage';
import {
  Code, Facts, FailureInView, HrChoice, HrFileAttach, HrFileLink, HrHistory, HrSection, OwnersLine, Quiet, ReasonConfirm,
  failedLine, hrDay, hrRange, isNoAccess, latin, personName, text, useHrData, useWords, type Lang,
} from './standard';

const PERSON = 'hr-person';
const MODE = 'hr-mode';
const NEW = 'new';
const STATUS_TONE: Record<string, StatusTone> = { joining: 'sand', active: 'success', leaving: 'sand', left: 'quiet' };
type View = 'current' | 'joining' | 'active' | 'leaving' | 'left';
const VIEWS: View[] = ['current', 'joining', 'active', 'leaving', 'left'];
const NO_SIGN_IN = 'no-sign-in';

/** The page's address with the person (and form) set or cleared, keeping the list's own parameters. */
function hrefWith(pathname: string, changes: Record<string, string | null>) {
  const params = new URLSearchParams(window.location.search);
  for (const [name, value] of Object.entries(changes)) {
    if (value) params.set(name, value); else params.delete(name);
  }
  const query = params.toString();
  return `${pathname}${query ? `?${query}` : ''}`;
}

/** Opening a record, a form or going back; back returns to where the person came from (F5). */
function usePeopleNavigation() {
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const params = new URLSearchParams(search);
  return {
    person: params.get(PERSON),
    mode: params.get(MODE),
    open: (person: string, mode: string | null = null) => navigate(hrefWith(pathname, { [PERSON]: person, [MODE]: mode })),
    back: (fallback: Record<string, string | null>) => {
      if (canReturn()) navigate(-1);
      else navigate(hrefWith(pathname, fallback), { replace: true });
    },
    replace: (changes: Record<string, string | null>) => navigate(hrefWith(pathname, changes), { replace: true }),
  };
}

export default function PeoplePage() {
  const nav = usePeopleNavigation();
  if (nav.person === NEW) return <PersonFormView nav={nav} />;
  if (nav.person && (nav.mode === 'edit' || nav.mode === 'sensitive')) return <PersonFormView nav={nav} id={nav.person} mode={nav.mode} />;
  if (nav.person) return <PersonRecord key={nav.person} id={nav.person} nav={nav} />;
  return <PeopleList nav={nav} />;
}

type Nav = ReturnType<typeof usePeopleNavigation>;

/** C2: the row last opened from the list, so coming back puts focus on its open button again. */
let lastOpened: { id: string; label: string } | null = null;

/** C2: a record or form view puts focus on its title when it opens, so a screen reader starts there. */
function useFocusTitle(ready: boolean) {
  useEffect(() => {
    if (!ready) return;
    const title = document.querySelector<HTMLElement>('.hr-screen .standard-page-top h1');
    if (!title) return;
    title.tabIndex = -1;
    title.focus({ preventScroll: true });
  }, [ready]);
}

interface PersonRow extends DataRow {
  id: string;
  name: string;
  number: string;
  job: string;
  manager: string;
  status: DataStatus;
  signIn: string;
}

function PeopleList({ nav }: { nav: Nav }) {
  const { lang, isAr, t } = useWords();
  const narrow = useNarrowScreen();
  // The section's own key (HRWorkspace's guard): read only to draw the no-access state (S4); it grants nothing.
  const canOpen = useCanAccessPage('hr_people');
  const accessReady = useAccessStore((s) => s.status === 'ready');
  const list = useListState('people', { view: 'current', pageSize: 50 });
  const view: View = (VIEWS as string[]).includes(list.view) ? list.view as View : 'current';
  // D1: one call for every status, so each saved view shows its count; the views filter it here.
  const { data, failure, reload } = useHrData((a) => a.people({ q: list.search, status: null, include_left: true }), [list.search]);
  const [closedFailure, setClosedFailure] = useState(0);
  const people = data?.people ?? [];
  const inView = (p: Employee, v: View) => (v === 'current' ? p.status !== 'left' : p.status === v);
  const counts = Object.fromEntries(VIEWS.map((v) => [v, people.filter((p) => inView(p, v)).length])) as Record<View, number>;
  const visible = people.filter((p) => inView(p, view) && (!list.filters.includes(NO_SIGN_IN) || !p.has_sign_in));
  const rows: PersonRow[] = visible.map((p) => ({
    id: p.id,
    name: personName(p, isAr),
    number: p.employee_number,
    job: [p.job_title, p.department].filter(Boolean).join(' · '),
    manager: p.manager ? personName(p.manager, isAr) : '',
    status: { label: word(EMPLOYEE_STATUS, p.status, isAr), tone: STATUS_TONE[p.status] ?? 'quiet' },
    signIn: p.has_sign_in ? t('مربوط بحساب دخول', 'Linked to a sign-in') : '',
  }));
  const canManage = Boolean(data?.can.manage);
  useEffect(() => {
    if (!data || !lastOpened) return;
    const target = [...document.querySelectorAll<HTMLElement>('.standard-data-list [aria-label]')].find((e) => e.getAttribute('aria-label') === lastOpened?.label);
    lastOpened = null;
    target?.focus({ preventScroll: true });
  }, [data]);
  const viewLabels: Record<View, string> = {
    current: t('الحاليون', 'Current'),
    joining: word(EMPLOYEE_STATUS, 'joining', isAr),
    active: word(EMPLOYEE_STATUS, 'active', isAr),
    leaving: word(EMPLOYEE_STATUS, 'leaving', isAr),
    left: word(EMPLOYEE_STATUS, 'left', isAr),
  };

  const status: ScreenStatus = isNoAccess(failure) || (accessReady && !canOpen) ? 'no-access'
    : !data ? (failure ? 'failed' : 'loading')
      : people.length === 0 && !list.search.trim() ? 'empty'
        : 'ready';
  const addButton = canManage && status === 'ready'
    ? <Button icon={<icons.plus />} fullWidth={narrow} onClick={() => nav.open(NEW)}>{t('إضافة موظف', 'Add an employee')}</Button>
    : undefined;

  const columns: DataColumn<PersonRow>[] = [
    {
      key: 'name', label: t('الموظف', 'Employee'), kind: 'text', primary: true, phone: 'title',
      render: (row) => <span className="hr-person-cell"><span>{row.name}</span><Code>{row.number}</Code></span>,
    },
    { key: 'job', label: t('المسمى والقسم', 'Title and department'), kind: 'text', phone: 'fact', render: (row) => <span>{row.job || '—'}</span> },
    { key: 'manager', label: t('المدير', 'Manager'), kind: 'text', phone: 'fact', render: (row) => <span>{row.manager || '—'}</span> },
    { key: 'status', label: t('الحالة', 'Status'), kind: 'status', phone: 'chip' },
    {
      key: 'signIn', label: t('حساب الدخول', 'Sign-in'), kind: 'text', phone: 'fact',
      render: (row) => (row.signIn ? <span className="whitespace-nowrap"><StatusChip tone="sand">{row.signIn}</StatusChip></span> : <span>—</span>),
    },
  ];

  return (
    <div className="hr-screen" dir={standardDirection(lang)}>
      <PageTop
        title={t('الموظفون', 'People')}
        count={status === 'ready' ? counts[view] : undefined}
        subtitle={t('سجل واحد لكل موظف. لا ينشئ السجل حساب دخول، وربط حساب لا يمنح أي صلاحية.', 'One record per employee. A record never creates a sign-in, and linking one grants nothing.')}
        action={addButton}
        phone={narrow}
      />
      <ScreenState
        status={status}
        loading={{ variant: 'list', label: t('جارٍ تحميل الموظفين…', 'Loading the employees…') }}
        empty={{
          message: [t('لا يوجد موظفون في هذا العرض.', 'No employees in this view.'), canManage ? t('أضف أول موظف ليظهر هنا.', 'Add the first employee to see them here.') : ''].filter(Boolean).join(' '),
          action: canManage ? { label: t('إضافة موظف', 'Add an employee'), icon: <icons.plus />, onClick: () => nav.open(NEW) } : undefined,
        }}
        failed={{ message: failedLine(failure?.message ?? '', lang), onRetry: reload, attempt: failure?.attempt }}
        noAccess={{ message: t('لا تفتح «الموظفون» لهذا الحساب.', 'People does not open for this account.') }}
      >
        <div className="hr-screen">
          {failure && data && failure.attempt !== closedFailure && (
            <FailureBanner message={failedLine(failure.message, lang)} attempt={failure.attempt} onRetry={reload} onClose={() => setClosedFailure(failure.attempt)} />
          )}
          <ListControls
            views={VIEWS.map((key) => ({ key, label: viewLabels[key], count: counts[key] }))}
            activeView={view}
            onViewChange={list.setView}
            search={list.search}
            onSearchChange={list.setSearch}
            searchLabel={t('بحث في الموظفين', 'Search people')}
            searchPlaceholder={t('بحث بالرقم أو الاسم أو المسمى', 'Search by number, name or title')}
            quickFilters={[{ key: NO_SIGN_IN, label: t('غير مربوط بحساب دخول', 'Not linked to a sign-in') }]}
            activeFilters={list.filters}
            onActiveFiltersChange={list.setFilters}
            resultCount={rows.length}
            onClearFilters={list.clear}
          />
          <div className="hr-toolbar">
            <Button tone="quiet" icon={<icons.retry />} onClick={() => reload().catch(() => undefined)}>{t('تحديث', 'Refresh')}</Button>
          </div>
          <DataList
            rows={rows}
            columns={columns}
            onOpen={(row) => { lastOpened = { id: row.id, label: `${isAr ? 'فتح' : 'Open'} ${row.name}` }; nav.open(row.id); }}
            quietRow={(row) => row.status.tone === 'quiet'}
            total={rows.length}
            filtered={list.filtered}
            resetKey={list.resetKey}
            limit={list.limit}
            onLimitChange={list.setLimit}
            sort={list.sort}
            onSortChange={list.setSort}
            empty={{ text: t('لا يوجد موظفون في هذا العرض.', 'No employees in this view.') }}
          />
        </div>
      </ScreenState>
      {narrow && addButton && (
        <>
          {/* Keeps the end of the list clear of the bottom main button (L1.2, P1.7). */}
          <div aria-hidden="true" className="hr-bottom-space" />
          <div className="standard-frame__bottom">
            <div className="standard-frame__phone-action">{addButton}</div>
          </div>
        </>
      )}
    </div>
  );
}

/** The top of a record or form view: back on a phone, the breadcrumb on a computer (F2, F3). */
function ViewTop({ title, subtitle, crumbs, onBack, toList }: { title: string; subtitle?: ReactNode; crumbs: string; onBack: () => void; toList: () => void }) {
  const { lang, t } = useWords();
  const narrow = useNarrowScreen();
  const Back = backIcon(standardDirection(lang));
  return (
    <>
      {narrow && <div><Button tone="quiet" icon={<Back />} onClick={onBack}>{crumbs}</Button></div>}
      <PageTop
        title={title}
        subtitle={subtitle}
        phone={narrow}
        breadcrumb={[{ label: t('الموظفون', 'People'), href: '#', onClick: toList }, ...(crumbs !== t('الموظفون', 'People') ? [{ label: crumbs, href: '#', onClick: onBack }] : []), { label: title }]}
      />
    </>
  );
}

function PersonRecord({ id, nav }: { id: string; nav: Nav }) {
  const { lang, isAr, t } = useWords();
  const narrow = useNarrowScreen();
  const api = useContext(HrApiContext);
  const { data: p, failure, reload } = useHrData((a) => a.person(id), [id]);
  const [sheet, setSheet] = useState<'leaving' | 'change' | 'paper' | null>(null);
  const [removing, setRemoving] = useState<Row | null>(null);
  const [closedFailure, setClosedFailure] = useState(0);
  const back = () => nav.back({ [PERSON]: null, [MODE]: null });
  const after = () => reload().catch(() => undefined);
  const status: ScreenStatus = isNoAccess(failure) ? 'no-access' : !p ? (failure ? 'failed' : 'loading') : 'ready';
  useFocusTitle(status === 'ready');
  const name = p ? personName(p, isAr) : t('الموظف', 'Employee');
  const can = (p?.can ?? {}) as Record<string, boolean>;
  const sens = p?.sensitive as Row | undefined;
  const files = (p?.files as Row[] | undefined) ?? [];
  const periods = (p?.periods as Row[] | undefined) ?? [];
  const assignments = (p?.assignments as Row[] | undefined) ?? [];
  const leave = (p?.leave as LeaveRequest[] | undefined) ?? [];
  const cases = Array.isArray(p?.cases) ? p!.cases as Row[] : [];
  const pStatus = String(p?.status ?? '');
  const phoneHref = p?.phone ? telUrl(normalizePhone(latinDigits(String(p.phone)))) : null;
  // P1.2: «تعديل» is the record's one main button; the rest are secondary.
  const actions = p && (can.edit || can.sensitive || can.cases) ? (
    <div className="hr-toolbar">
      {can.edit && <Button icon={<icons.settings />} fullWidth={narrow} onClick={() => nav.open(id, 'edit')}>{t('تعديل', 'Edit')}</Button>}
      {can.sensitive && <Button tone={can.edit ? 'secondary' : 'main'} icon={<icons.lock />} onClick={() => nav.open(id, 'sensitive')}>{t('الراتب والبنك والهوية', 'Salary, bank and ID')}</Button>}
      {can.cases && pStatus === 'active' && <Button tone="secondary" onClick={() => setSheet('leaving')}>{t('تسجيل مغادرة', 'Record leaving')}</Button>}
      {can.cases && ['active', 'leaving'].includes(pStatus) && <Button tone="secondary" onClick={() => setSheet('change')}>{t('تغيير الشروط أو جهة العمل', 'Change of terms or employer')}</Button>}
    </div>
  ) : null;
  const paperKinds: Array<{ kind: HrFileKind; type: 'document' | 'health' }> = [
    ...(can.sensitive ? (['identity', 'contract', 'document'] as HrFileKind[]).map((kind) => ({ kind, type: 'document' as const })) : []),
    ...(can.health ? [{ kind: 'health' as HrFileKind, type: 'health' as const }] : []),
  ];

  return (
    <div className="hr-screen" dir={standardDirection(lang)}>
      <ViewTop
        title={name}
        crumbs={t('الموظفون', 'People')}
        onBack={back}
        toList={back}
        subtitle={p ? <><Code>{text(p.employee_number)}</Code>{[p.job_title, p.department].filter(Boolean).length ? ` · ${[p.job_title, p.department].filter(Boolean).join(' · ')}` : ''}</> : undefined}
      />
      <ScreenState
        status={status}
        loading={{ variant: 'record', label: t('جارٍ تحميل السجل…', 'Loading the record…') }}
        failed={{ message: failedLine(failure?.message ?? '', lang), onRetry: reload, attempt: failure?.attempt }}
        noAccess={{ message: t('لا يفتح هذا السجل لهذا الحساب.', 'This record does not open for this account.') }}
      >
        {p && (
          <div className="hr-screen">
            <span className="hr-chips">
              <StatusChip tone={STATUS_TONE[pStatus] ?? 'quiet'}>{word(EMPLOYEE_STATUS, pStatus, isAr)}</StatusChip>
              {Boolean(p.has_sign_in) && <StatusChip tone="sand">{t('مربوط بحساب دخول', 'Linked to a sign-in')}</StatusChip>}
            </span>
            {failure && failure.attempt !== closedFailure && (
              <FailureBanner message={failedLine(failure.message, lang)} attempt={failure.attempt} onRetry={reload} onClose={() => setClosedFailure(failure.attempt)} />
            )}
            {actions}
            <div className="hr-panel">
              <Facts items={[
                { label: t('جهة العمل', 'Employer'), value: text(p.employer) || '—' },
                { label: t('بداية الخدمة', 'Service from'), value: <Num>{hrDay(p.service_start, lang)}</Num> },
                { label: t('رصيد الإجازة السنوية', 'Annual leave'), value: <Num>{latin(balanceText(p.balance as never, isAr))}</Num> },
                p.email ? { label: t('البريد', 'Email'), value: <bdi dir="ltr">{text(p.email)}</bdi> } : null,
                p.phone ? { label: t('الجوال', 'Mobile'), value: phoneHref
                  ? <a className="hr-link" href={phoneHref}><bdi dir="ltr">{formatPhone(String(p.phone))}</bdi></a>
                  : <bdi dir="ltr">{formatPhone(String(p.phone))}</bdi> } : null,
                can.edit ? { label: t('حساب الدخول', 'Sign-in'), value: p.sign_in ? personName(p.sign_in as Row, isAr) : t('غير مربوط', 'Not linked') } : null,
                p.notes ? { label: t('ملاحظات', 'Notes'), value: text(p.notes), wide: true } : null,
              ]} />
            </div>

            {sens && (
              <HrSection id="hr-person-sensitive" title={t('الراتب والبنك والهوية', 'Salary, bank and ID')}>
                <div className="hr-panel">
                  <Facts items={[
                    { label: t('الراتب الأساسي', 'Basic salary'), value: sens.basic_salary ? <Num>{amount(sens.basic_salary, lang)}</Num> : '—' },
                    { label: t('البدلات', 'Allowances'), value: ((sens.allowances as Row[]) ?? []).length
                      ? <Num>{((sens.allowances as Row[]) ?? []).map((a) => `${isAr ? a.name_ar ?? a.name_en : a.name_en ?? a.name_ar} ${amount(a.amount, lang)}`).join(isAr ? '، ' : ', ')}</Num> : '—' },
                    { label: t('البنك', 'Bank'), value: <>{text(sens.bank_name) || '—'} {sens.iban ? <Code>{text(sens.iban)}</Code> : null}</> },
                    { label: t('الهوية', 'ID'), value: <>{sens.id_type ? `${word(ID_TYPE, String(sens.id_type), isAr)} ` : ''}{sens.id_number ? <Code>{text(sens.id_number)}</Code> : '—'}</> },
                    { label: t('تنتهي في', 'Expires'), value: <Num>{hrDay(sens.id_expiry, lang)}</Num> },
                    { label: t('الجنسية', 'Nationality'), value: text(sens.nationality) || '—' },
                  ]} />
                  {((sens.terms as Row[]) ?? []).length > 0 && (
                    <ul className="hr-plain-list">
                      {(sens.terms as Row[]).map((tm) => (
                        <li key={String(tm.id)}>
                          <Num>{t('شروط التوظيف، النسخة', 'Employment terms, version')} {text(tm.version)} · {hrDay(tm.effective_from, lang)}</Num>
                          <HrFileLink fileId={String(tm.file_id)} name={t('فتح', 'Open')} />
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </HrSection>
            )}

            {(can.sensitive || can.health) && (
              <HrSection id="hr-person-papers" title={t('المستندات', 'Papers')} count={files.length} note={<OwnersLine />}
                actions={<Button tone="secondary" icon={<icons.upload />} onClick={() => setSheet('paper')}>{t('إضافة مستند', 'Add a paper')}</Button>}>
                {files.length === 0 ? <Quiet>{t('لا مستندات.', 'No papers.')}</Quiet> : (
                  <ul className="hr-list">
                    {files.map((f) => (
                      <li key={String(f.id)} className="hr-card hr-card--row">
                        <div className="hr-card__text">
                          <span><StatusChip tone={f.kind === 'health' ? 'sand' : 'quiet'}>{word(FILE_KIND, String(f.kind), isAr)}</StatusChip></span>
                          <HrFileLink fileId={String(f.file_id)} name={text(f.name)} />
                        </div>
                        <div className="hr-card__actions"><Button tone="quiet" onClick={() => setRemoving(f)}>{t('إزالة', 'Remove')}</Button></div>
                      </li>
                    ))}
                  </ul>
                )}
              </HrSection>
            )}

            {periods.length > 0 && (
              <HrSection id="hr-person-periods" title={t('فترات العمل', 'Employment periods')}>
                <ul className="hr-plain-list">{periods.map((pr) => (
                  <li key={String(pr.id)}><Num>{hrRange(pr.starts_on, pr.ends_on, lang, t('الآن', 'now'))}{pr.job ? ` · ${text((pr.job as Row).number)} ${text((pr.job as Row).title)}` : ''}</Num></li>
                ))}</ul>
              </HrSection>
            )}

            {assignments.length > 0 && (
              <HrSection id="hr-person-assignments" title={t('التعيينات على المشاريع', 'Project assignments')}>
                <ul className="hr-plain-list">{assignments.map((a) => (
                  <li key={String(a.id)}><Num>{text((a.project as Row | null)?.name ?? (a.building as Row | null)?.name)} · {text(a.role)} · {hrRange(a.from_date, a.to_date, lang, t('مفتوح', 'open'))}</Num></li>
                ))}</ul>
              </HrSection>
            )}

            <HrSection id="hr-person-leave" title={t('الإجازات', 'Leave')} count={leave.length}
              note={leave.every((r) => r.full) ? undefined : t('سبب الإجازة ونوعها ومستنداتها للموظف والموارد البشرية فقط.', 'The reason, type and papers of a leave are for the employee and HR only.')}>
              {leave.length === 0 ? <Quiet>{t('لا إجازات.', 'No leave.')}</Quiet> : (
                <ul className="hr-list">{leave.map((r) => (
                  <li key={r.id} className="hr-card">
                    <div className="hr-card__text">
                      <h3 className="hr-card__title">{r.full ? (isAr ? r.type_name_ar : r.type_name_en) : word(LEAVE_CATEGORY, r.category, isAr)}</h3>
                      <p className="hr-card__meta"><Num>{hrRange(r.starts_on, r.ends_on, lang)} · {latin(daysText(r.days, isAr))}</Num></p>
                      <span><StatusChip tone={LEAVE_TONE[r.status] ?? 'quiet'}>{word(LEAVE_STATUS, r.status, isAr)}</StatusChip></span>
                      {r.full && r.pay_split ? <p className="hr-card__meta"><Num>{latin(paySplitText(r.pay_split, isAr))}</Num></p> : null}
                    </div>
                  </li>
                ))}</ul>
              )}
            </HrSection>

            {cases.length > 0 && (
              <HrSection id="hr-person-cases" title={t('القوائم', 'Checklists')} note={t('تُدار القوائم من «الوظائف والانضمام».', 'Checklists are run from Jobs & joining.')}>
                <ul className="hr-plain-list">{cases.map((c) => (
                  <li key={String(c.id)}><Num>{word(CASE_KIND, String(c.kind), isAr)} · {hrDay(c.target_date, lang)} · {word(CASE_STATUS, String(c.status), isAr)}</Num></li>
                ))}</ul>
              </HrSection>
            )}

            {can.history && <HrSection id="hr-person-history" title={t('سجل التغييرات', 'Change history')}><HrHistory entity="employee" id={id} /></HrSection>}
          </div>
        )}
      </ScreenState>

      <OpenCase employee={id} kind={sheet === 'leaving' || sheet === 'change' ? sheet : null} onClose={() => setSheet(null)} onDone={() => { setSheet(null); void after(); }} />
      <Overlay open={sheet === 'paper'} onClose={() => setSheet(null)} title={t('إضافة مستند', 'Add a paper')}>
        {sheet === 'paper' && <AddPaper kinds={paperKinds} onAdd={async (kind, fileId) => { await api.addFile(id, kind, fileId); setSheet(null); void after(); }} />}
      </Overlay>
      <ReasonConfirm
        open={Boolean(removing)}
        onClose={() => setRemoving(null)}
        title={t('إزالة المستند', 'Remove the paper')}
        consequence={removing ? t(
          `يُزال «${text(removing.name)}» من مستندات ${name}، فلا يفتحه أحد من هنا بعد ذلك. يبقى في السجل من أزاله ولماذا، ولا يمكن إعادته من هذه الشاشة.`,
          `“${text(removing.name)}” is removed from ${name}'s papers and no one opens it from here afterwards. The history keeps who removed it and why; it cannot be brought back from this screen.`,
        ) : ''}
        reasonLabel={t('سبب الإزالة', 'Why is it removed?')}
        actionLabel={t('إزالة المستند', 'Remove the paper')}
        onConfirm={async (reason) => {
          if (!removing) return;
          await api.removeFile(String(removing.id), reason);
          void after();
        }}
      />
    </div>
  );
}

/** Money as the standard writes it (B6.2); a value that is not a number is shown as it came. */
function amount(value: unknown, lang: Lang): string {
  const n = Number(value);
  return Number.isFinite(n) ? money(n, lang) : text(value);
}

/** «إضافة مستند»: which paper it is, then the file; it is kept under that kind by HR's rules. */
function AddPaper({ kinds, onAdd }: { kinds: Array<{ kind: HrFileKind; type: 'document' | 'health' }>; onAdd: (kind: HrFileKind, fileId: string) => Promise<void> }) {
  const { isAr, t } = useWords();
  const [kind, setKind] = useState<HrFileKind>(kinds[0]?.kind ?? 'document');
  const chosen = kinds.find((k) => k.kind === kind) ?? kinds[0];
  return (
    <div className="hr-sheet">
      <HrChoice label={t('نوع المستند', 'Kind of paper')} options={kinds.map((k) => ({ value: k.kind, label: word(FILE_KIND, k.kind, isAr) }))} value={kind} onChange={(v) => setKind(v as HrFileKind)} recentKey="hr-paper-kind" />
      {chosen && <HrFileAttach key={chosen.kind} label={word(FILE_KIND, chosen.kind, isAr)} type={chosen.type} onUploaded={(fileId) => onAdd(chosen.kind, fileId)} />}
      <OwnersLine />
    </div>
  );
}

/** «تسجيل مغادرة» and «تغيير الشروط أو جهة العمل»: opens the checklist (four boxes, so a sheet: P3.7). */
function OpenCase({ employee, kind, onClose, onDone }: { employee: string; kind: 'leaving' | 'change' | null; onClose: () => void; onDone: () => void }) {
  const { lang, isAr, t } = useWords();
  const api = useContext(HrApiContext);
  const [shown, setShown] = useState<string | null>(null);
  const [key, setKey] = useState(requestKey);
  const [date, setDate] = useState(riyadhToday());
  const [reason, setReason] = useState('resignation');
  const [contested, setContested] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  if (kind && shown !== kind) {
    setShown(kind); setKey(requestKey()); setDate(riyadhToday()); setReason(kind === 'leaving' ? 'resignation' : 'terms_change');
    setContested(false); setNote(''); setFailure(null);
  }
  if (!kind && shown) setShown(null);
  const reasons = kind === 'leaving' ? ['resignation', 'termination', 'end_of_contract', 'retirement', 'other'] : ['terms_change', 'employer_change', 'other'];
  const send = async () => {
    if (!kind || busy) return;
    setBusy(true);
    try {
      await api.caseAction('open', { kind, employee_id: employee, target_date: date, reason, contested, note: note || null, request_key: key });
      onDone();
    } catch (e) {
      setFailure((c) => ({ message: `${hrError(e, isAr)} ${t('لم تُفتح القائمة. ما كتبته باقٍ هنا.', 'The checklist was not opened. What you typed is still here.')}`, attempt: (c?.attempt ?? 0) + 1 }));
    } finally { setBusy(false); }
  };
  return (
    <Overlay
      open={Boolean(kind)}
      onClose={() => { if (!busy) onClose(); }}
      title={kind === 'leaving' ? t('تسجيل مغادرة', 'Record leaving') : t('تغيير الشروط أو جهة العمل', 'Change of terms or employer')}
      closeBlocked={busy}
      primary={{ label: t('فتح القائمة', 'Open the checklist'), onClick: send, busy }}
      secondary={{ label: standardText[lang].cancel, onClick: onClose }}
    >
      {kind && (
        <div className="hr-sheet">
          {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onClose={() => setFailure(null)} />}
          <DatePicker label={kind === 'leaving' ? t('آخر يوم عمل', 'Last working day') : t('يسري من', 'Takes effect on')} value={date} allowPast onChange={(v) => setDate(v || riyadhToday())} />
          <HrChoice label={t('السبب', 'Reason')} options={reasons.map((r) => ({ value: r, label: word(CASE_REASON, r, isAr) }))} value={reason} onChange={setReason} recentKey="hr-case-reason" />
          {kind === 'leaving' && (
            <ChoiceCards
              label={t('هل المغادرة محل خلاف؟', 'Is the exit contested?')}
              options={[{ value: 'no', label: t('لا خلاف', 'Not contested') }, { value: 'yes', label: t('مغادرة محل خلاف (تُرسل الشروط للشؤون القانونية)', 'Contested exit (send the terms to Legal)') }]}
              value={contested ? 'yes' : 'no'}
              onChange={(v) => setContested(v === 'yes')}
            />
          )}
          <TextField label={t('ملاحظة', 'Note')} value={note} onChange={setNote} />
          {kind === 'leaving' && <p className="hr-note">{t('تبقى المغادرة مفتوحة حتى يُوقف الفريق والصلاحيات حساب الدخول ويُستلم حزمة رواتب آخر شهر.', 'Leaving stays open until Team & Access removes the sign-in and the last month\'s pay pack is received.')}</p>}
        </div>
      )}
    </Overlay>
  );
}

/** Add, edit, or salary/bank/ID: a form page (more than six boxes, P3.7; L4). */
function PersonFormView({ nav, id, mode }: { nav: Nav; id?: string; mode?: 'edit' | 'sensitive' }) {
  const { lang, isAr, t } = useWords();
  const loaded = useHrData((a) => (id ? a.person(id) : Promise.resolve(null)), [id]);
  const p = loaded.data as Row | null;
  const name = p ? personName(p, isAr) : '';
  const title = !id ? t('إضافة موظف', 'Add an employee') : mode === 'sensitive' ? t('الراتب والبنك والهوية', 'Salary, bank and ID') : t('تعديل', 'Edit');
  const back = () => nav.back(id ? { [PERSON]: id, [MODE]: null } : { [PERSON]: null, [MODE]: null });
  const status: ScreenStatus = isNoAccess(loaded.failure) ? 'no-access' : id && !p ? (loaded.failure ? 'failed' : 'loading') : 'ready';
  const can = (p?.can ?? {}) as Record<string, boolean>;
  const allowed = !id || (mode === 'sensitive' ? can.sensitive : can.edit);
  useFocusTitle(status === 'ready');
  return (
    <div className="hr-screen hr-screen--form" dir={standardDirection(lang)}>
      <ViewTop title={title} crumbs={name || t('الموظفون', 'People')} onBack={back} toList={() => nav.replace({ [PERSON]: null, [MODE]: null })} subtitle={p ? <><Code>{text(p.employee_number)}</Code></> : undefined} />
      <ScreenState
        status={status === 'ready' && !allowed ? 'no-access' : status}
        loading={{ variant: 'form', label: t('جارٍ تحميل السجل…', 'Loading the record…') }}
        failed={{ message: failedLine(loaded.failure?.message ?? '', lang), onRetry: loaded.reload, attempt: loaded.failure?.attempt }}
        noAccess={{ message: t('لا يفتح هذا النموذج لهذا الحساب.', 'This form does not open for this account.') }}
      >
        {status === 'ready' && allowed && (mode === 'sensitive' && id
          ? <SensitiveForm employee={id} sensitive={p?.sensitive as Row | undefined} onDone={() => nav.back({ [PERSON]: id, [MODE]: null })} onCancel={back} />
          : <PersonForm person={p ?? undefined} onDone={(saved) => (id ? nav.back({ [PERSON]: id, [MODE]: null }) : nav.replace({ [PERSON]: saved ?? null, [MODE]: null }))} onCancel={back} />)}
      </ScreenState>
    </div>
  );
}

function FormActions({ save, onCancel, cancelLabel, busy, saved, onSaved }: { save: () => void; onCancel: () => void; cancelLabel?: string; busy: boolean; saved: boolean; onSaved: () => void }) {
  const { t } = useWords();
  const narrow = useNarrowScreen();
  const button = <Button fullWidth={narrow} busy={busy} result={saved ? 'saved' : undefined} onResultEnd={onSaved} onClick={save}>{t('حفظ', 'Save')}</Button>;
  return (
    <>
      <div className="hr-form__actions">
        {!narrow && button}
        <Button tone="quiet" fullWidth={narrow} onClick={onCancel}>{cancelLabel ?? t('إلغاء', 'Cancel')}</Button>
      </div>
      {narrow && (
        <>
          {/* L4.3: on a phone the save is fixed at the bottom; the space keeps the last box clear of it. */}
          <div aria-hidden="true" className="hr-bottom-space" />
          <div className="standard-frame__bottom"><div className="standard-frame__phone-action">{button}</div></div>
        </>
      )}
    </>
  );
}

function PersonForm({ person, onDone, onCancel }: { person?: Row; onDone: (id?: string) => void; onCancel: () => void }) {
  const { isAr, t } = useWords();
  const api = useContext(HrApiContext);
  const staff = useHrData((a) => a.staff(), []);
  // The line managers to choose from: everyone not left (as the list's «الحاليون» shows them).
  const people = useHrData((a) => a.people({}), []);
  const [key] = useState(requestKey);
  const [f, setF] = useState(() => ({
    employee_number: text(person?.employee_number), name_ar: text(person?.name_ar), name_en: text(person?.name_en), employer: text(person?.employer),
    job_title: text(person?.job_title), department: text(person?.department), email: text(person?.email), phone: text(person?.phone),
    manager_id: text((person?.manager as Row | null)?.id), user_id: text((person?.sign_in as Row | null)?.id), service_start: text(person?.service_start),
    notes: text(person?.notes), status: 'joining', starts_on: '',
  }));
  const form = useStandardForm();
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));
  const numberMissing = !f.employee_number.trim();
  const startMissing = !person && f.status === 'active' && !f.starts_on;
  const save = async () => {
    setTried(true);
    const boxesValid = form.check();
    if (!boxesValid || numberMissing || startMissing || busy || saved) return false;
    setBusy(true);
    const payload: Row = { ...f, manager_id: f.manager_id || null, user_id: f.user_id || null, service_start: f.service_start || null };
    if (person) { delete payload.status; delete payload.starts_on; }
    try {
      const result = person ? await api.savePerson(String(person.id), Number(person.version), payload) : await api.savePerson(null, null, payload, key);
      setFailure(null);
      setSaved(String(result.id));
      return true;
    } catch (e) {
      setFailure((c) => ({ message: `${hrError(e, isAr)} ${t('لم يُحفظ. ما كتبته باقٍ هنا.', 'Not saved. What you typed is still here.')}`, attempt: (c?.attempt ?? 0) + 1 }));
      return false;
    } finally { setBusy(false); }
  };
  const retry = async () => { if (!(await save())) throw new Error('not saved'); };
  const box = (k: keyof typeof f, label: string, extra: Partial<Parameters<typeof TextField>[0]> = {}) => (
    <TextField label={label} value={f[k]} onChange={set(k)} disabled={Boolean(saved)} {...extra} />
  );
  const managers = (people.data?.people ?? []).filter((p) => p.id !== person?.id && p.status !== 'left');
  return (
    <StandardForm form={form} className="hr-form" onSubmit={() => { void save(); }}>
      {failure && <FailureInView failure={failure} onRetry={retry} onClose={() => setFailure(null)} />}
      <FormRow>
        {box('employee_number', t('رقم الموظف', 'Employee number'), { dir: 'ltr', required: true, validate: (v) => (v.trim() ? undefined : t('أدخل رقم الموظف.', 'Enter the employee number.')) })}
        {box('employer', t('جهة العمل', 'Employer'))}
      </FormRow>
      <FormRow>
        {box('name_ar', t('الاسم بالعربية', 'Name in Arabic'))}
        {box('name_en', t('الاسم بالإنجليزية', 'Name in English'), { dir: 'ltr' })}
      </FormRow>
      <FormRow>
        {box('job_title', t('المسمى الوظيفي', 'Job title'))}
        {box('department', t('القسم', 'Department'))}
      </FormRow>
      <FormRow>
        {box('email', t('البريد', 'Email'), { type: 'email', dir: 'ltr', autoComplete: 'off' })}
        {/* D3: saved as typed, as before (the standard phone box would save it as +9665…). */}
        {box('phone', t('الجوال', 'Mobile'), { type: 'tel', dir: 'ltr', inputMode: 'tel', autoComplete: 'off' })}
      </FormRow>
      <HrChoice
        label={t('المدير المباشر', 'Line manager')}
        options={[{ value: '', label: t('بدون مدير مباشر', 'No line manager') }, ...managers.map((p) => ({ value: p.id, label: `${personName(p, isAr)} · ${p.employee_number}` }))]}
        value={f.manager_id} onChange={set('manager_id')} recentKey="hr-person-manager" disabled={Boolean(saved)}
      />
      <HrChoice
        label={t('حساب الدخول (اختياري)', 'Sign-in (optional)')}
        options={[{ value: '', label: t('بدون حساب', 'No sign-in') }, ...(staff.data ?? []).filter((u) => !u.employee_id || u.employee_id === person?.id)
          .map((u) => ({ value: u.id, label: `${personName(u, isAr)}${u.email ? ` · ${u.email}` : ''}` }))]}
        value={f.user_id} onChange={set('user_id')} recentKey="hr-person-sign-in" disabled={Boolean(saved)}
      />
      <DatePicker label={t('بداية الخدمة المتصلة', 'Continuous service from')} value={f.service_start} allowPast optional onChange={set('service_start')} disabled={Boolean(saved)} />
      {!person && (
        <>
          <ChoiceCards
            label={t('الحالة', 'Status')}
            options={[{ value: 'joining', label: t('سينضم (قائمة انضمام)', 'Joining (with a checklist)') }, { value: 'active', label: t('يعمل لدينا مسبقاً', 'Already working here') }]}
            value={f.status} onChange={set('status')}
          />
          {f.status === 'active' && (
            <div>
              <DatePicker label={t('بدأ العمل في', 'Started on')} value={f.starts_on} allowPast max={riyadhToday()} onChange={set('starts_on')} disabled={Boolean(saved)} />
              {tried && startMissing && <p className="standard-field__error" role="alert">{t('اختر اليوم الذي بدأ فيه العمل.', 'Choose the day they started.')}</p>}
            </div>
          )}
        </>
      )}
      {box('notes', t('ملاحظات', 'Notes'), { textarea: true, rows: 3 })}
      <p className="hr-note hr-note--box">{t('ربط حساب دخول لا يمنح أي صلاحية. يُطلب الدخول من الفريق والصلاحيات عبر قائمة الانضمام.', 'Linking a sign-in grants nothing. App access is asked of Team & Access from the joining checklist.')}</p>
      <FormActions save={() => { void save(); }} onCancel={onCancel} busy={busy} saved={Boolean(saved)} onSaved={() => onDone(saved ?? undefined)} />
    </StandardForm>
  );
}

function SensitiveForm({ employee, sensitive, onDone, onCancel }: { employee: string; sensitive?: Row; onDone: () => void; onCancel: () => void }) {
  const { isAr, t } = useWords();
  const api = useContext(HrApiContext);
  const s = sensitive ?? {};
  const [f, setF] = useState(() => ({
    basic_salary: text(s.basic_salary), bank_name: text(s.bank_name), iban: text(s.iban), id_type: text(s.id_type), id_number: text(s.id_number),
    id_expiry: text(s.id_expiry), nationality: text(s.nationality),
  }));
  const [allowances, setAllowances] = useState<Row[]>(((s.allowances as Row[]) ?? []).map((a) => ({ ...a })));
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));
  const setAllowance = (i: number, k: string) => (v: string) => setAllowances((x) => x.map((y, j) => (j === i ? { ...y, [k]: v } : y)));
  const save = async () => {
    if (busy || saved) return false;
    setBusy(true);
    try {
      await api.saveSensitive(employee, Number(s.version ?? 0), { ...f, basic_salary: f.basic_salary || null, id_type: f.id_type || null,
        id_number: f.id_number || null, id_expiry: f.id_expiry || null, iban: f.iban || null, allowances: allowances.filter((a) => text(a.amount)) });
      setFailure(null);
      setSaved(true);
      return true;
    } catch (e) {
      setFailure((c) => ({ message: `${hrError(e, isAr)} ${t('لم يُحفظ. ما كتبته باقٍ هنا.', 'Not saved. What you typed is still here.')}`, attempt: (c?.attempt ?? 0) + 1 }));
      return false;
    } finally { setBusy(false); }
  };
  const retry = async () => { if (!(await save())) throw new Error('not saved'); };
  return (
    <div className="hr-form">
      <p className="hr-note hr-note--box">{t('تظهر هذه البيانات لحاملي صلاحية البيانات الحساسة فقط، ولا تُكتب قيمها في سجل التغييرات.', 'Only holders of the sensitive-details permission see these, and their values are never written in the change history.')}</p>
      {failure && <FailureInView failure={failure} onRetry={retry} onClose={() => setFailure(null)} />}
      <FormRow>
        {/* Brief rule 5: money stays a plain decimal box for now. */}
        <TextField label={t('الراتب الأساسي (ريال)', 'Basic salary (SAR)')} value={f.basic_salary} onChange={set('basic_salary')} inputMode="decimal" dir="ltr" />
        <TextField label={t('البنك', 'Bank')} value={f.bank_name} onChange={set('bank_name')} />
      </FormRow>
      <TextField label={t('الآيبان', 'IBAN')} value={f.iban} onChange={set('iban')} dir="ltr" hint={t('SA ويتبعه 22 رقماً', 'SA followed by 22 digits')} />
      <HrChoice label={t('نوع الهوية', 'ID type')} options={[{ value: '', label: t('غير محدد', 'Not set') }, ...Object.keys(ID_TYPE).map((k) => ({ value: k, label: word(ID_TYPE, k, isAr) }))]}
        value={f.id_type} onChange={set('id_type')} recentKey="hr-id-type" />
      <FormRow>
        <TextField label={t('رقم الهوية', 'ID number')} value={f.id_number} onChange={set('id_number')} dir="ltr" />
        <TextField label={t('الجنسية', 'Nationality')} value={f.nationality} onChange={set('nationality')} />
      </FormRow>
      <DatePicker label={t('تنتهي في', 'Expires on')} value={f.id_expiry} allowPast optional onChange={set('id_expiry')} />
      <fieldset className="hr-fieldset">
        <legend>{t('البدلات', 'Allowances')}</legend>
        {allowances.map((a, i) => (
          <div key={i} className="hr-allowance">
            <FormRow>
              <TextField label={t('الاسم بالعربية', 'Name in Arabic')} value={text(a.name_ar)} onChange={setAllowance(i, 'name_ar')} />
              <TextField label={t('الاسم بالإنجليزية', 'Name in English')} value={text(a.name_en)} onChange={setAllowance(i, 'name_en')} dir="ltr" />
            </FormRow>
            <div className="hr-allowance__amount">
              <TextField label={t('المبلغ', 'Amount')} value={text(a.amount)} onChange={setAllowance(i, 'amount')} inputMode="decimal" dir="ltr" />
              <Button tone="quiet" onClick={() => setAllowances((x) => x.filter((_, j) => j !== i))}>{t('حذف', 'Remove')}</Button>
            </div>
          </div>
        ))}
        <div><Button tone="secondary" icon={<icons.plus />} onClick={() => setAllowances((x) => [...x, { name_ar: '', name_en: '', amount: '' }])}>{t('بدل', 'Allowance')}</Button></div>
      </fieldset>
      <FormActions save={() => { void save(); }} onCancel={onCancel} cancelLabel={t('إغلاق', 'Close')} busy={busy} saved={saved} onSaved={onDone} />
    </div>
  );
}
