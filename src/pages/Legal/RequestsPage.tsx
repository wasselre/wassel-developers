/**
 * Legal → «الطلبات»: anyone holding legal.requests.create asks Legal; a requester follows their
 * own requests and reads only what Legal released (the summary, and the decision on the
 * agreement Legal made from it). Legal staff see the private side: notes, everyone's files,
 * the handoff a request came from.
 *
 * On the design standard as a list (SPEC L1): the title with its count and «طلب جديد» (in the title row on a
 * computer, the bottom button on a phone), the saved views (which requests), search and status chips, then the list
 * with late requests first. `?open=<id>` opens one request in the section's place, with «الطلبات» back to the list as
 * it was (F5); `?new=1` opens the new-request form. PARITY.md in the job folder lists what is kept.
 */
import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/standard/Button';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { StatusChip } from '@/components/ui/standard/Chips';
import { DataList, type DataColumn, type DataRow } from '@/components/ui/standard/DataList';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { StandardForm, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { backIcon, icons } from '@/components/ui/standard/icons';
import { standardDirection } from '@/components/ui/standard/language';
import { ListControls } from '@/components/ui/standard/ListControls';
import { Num } from '@/components/ui/standard/Num';
import { Overlay } from '@/components/ui/standard/Overlay';
import { PageTop } from '@/components/ui/standard/PageTop';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { ScreenState, type ScreenStatus } from '@/components/ui/standard/States';
import { useListState } from '@/components/ui/standard/useListState';
import { useCanAccessPage } from '@/hooks/usePermission';
import { useAccessStore } from '@/lib/access/useAccess';
import { LegalApiContext, requestKey, type LegalRequest, type LegalRequestDetail, type RequestStatus } from '@/lib/legal/api';
import { DECISION, HISTORY_ACTION, ORIGIN, REQUEST_KIND, REQUEST_STATUS, legalError, personName, riyadhToday, word } from '@/lib/legal/labels';
import { refusalCode } from '@/lib/parties/errors';
import HrTermsPanel from './HrTermsPanel';
import { useLegalLoad } from './parts';
import {
  Code, LegalCard, REQUESTS_LIMIT, SavedViews, countLabel, readReturnState, useSettledValue, LegalFileAdder, LegalFileRows, OPEN_REQUEST, ReviewerChoice, TextSheet, agreementTone, dayText, daysLate, lateText, momentText,
  requestTone, useLegalAction, useLegalText, type Failure,
} from './legalStandard';

export const REQUEST_VIEWS = ['all', 'mine', 'assigned', 'unassigned'] as const;
export type RequestView = (typeof REQUEST_VIEWS)[number];
const STATUSES = Object.keys(REQUEST_STATUS) as RequestStatus[];

/** How many requests each saved view holds, read from «كل ما أراه» with the same rules as the server's scopes. */
export function viewCounts(rows: LegalRequest[]): Record<RequestView, number> {
  return {
    all: rows.length,
    mine: rows.filter((r) => r.mine).length,
    assigned: rows.filter((r) => r.assigned_to_me).length,
    unassigned: rows.filter((r) => !r.assigned_to && r.status !== 'closed' && r.status !== 'withdrawn').length,
  };
}

/** The view to show: one the person may not use (no staff or no triage) falls back to «كل ما أراه». */
export function effectiveView(requested: string, can: { staff: boolean; triage: boolean } | undefined): RequestView {
  const view = (REQUEST_VIEWS as readonly string[]).includes(requested) ? requested as RequestView : 'all';
  if (view === 'assigned' && can && !can.staff) return 'all';
  if (view === 'unassigned' && can && !can.triage) return 'all';
  return view;
}

export type RequestSheet = 'ask_info' | 'reply' | 'release' | 'agreement' | 'note' | 'close' | 'withdraw';

/** P1.2: the one main action on an open request is the person's next step. */
export function mainRequestAction(r: Pick<LegalRequestDetail, 'can' | 'assigned_to'>): 'reply' | 'assign' | 'release' | null {
  if (r.can.reply) return 'reply';
  if (r.can.assign && !r.assigned_to) return 'assign';
  if (r.can.release) return 'release';
  return null;
}

/** A list row: the request with what the list shows of it. */
interface RequestRow extends DataRow {
  request: LegalRequest;
  late: string;
}

export default function RequestsPage() {
  const { language, isAr, t } = useLegalText();
  const narrow = useNarrowScreen();
  const navigate = useNavigate();
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  const openId = params.get('open');
  const adding = params.get('new') === '1';
  const canOpen = useCanAccessPage('legal_requests');
  const accessReady = useAccessStore((s) => s.status === 'ready');
  const list = useListState('requests', { view: 'all', pageSize: 50 });
  const statuses = list.filters.filter((key): key is RequestStatus => (STATUSES as string[]).includes(key));
  const statusKey = statuses.join(',');
  // RV-L2: the server is asked once typing pauses, not on every key.
  const search = useSettledValue(list.search.trim());
  // «كل ما أراه» (scope null) gives the list of that view and every view's count; another view keeps its own call.
  const all = useLegalLoad((api) => api.requests({ scope: null, status: statuses.length ? statuses : null, search: search || null }), [statusKey, search]);
  const can = all.data?.can;
  const view = effectiveView(list.view, can);
  const scoped = useLegalLoad((api) => (view === 'all' ? Promise.resolve(null)
    : api.requests({ scope: view, status: statuses.length ? statuses : null, search: search || null })), [view, statusKey, search]);
  const current = view === 'all' ? all : scoped;
  const shown = current.data?.requests ?? [];
  // BW-L2: a read that comes back with exactly its limit is the newest 200, not all: its count is «+200», and the other
  // views' counts worked out from it are left out rather than shown too small.
  const allCapped = (all.data?.requests.length ?? 0) >= REQUESTS_LIMIT;
  const shownCapped = shown.length >= REQUESTS_LIMIT;
  const derived = viewCounts(all.data?.requests ?? []);
  const viewCount = (key: RequestView): string | null => {
    if (key === view && current.data) return countLabel(shown.length, shownCapped);
    if (key === 'all') return countLabel(derived.all, allCapped);
    return allCapped ? null : String(derived[key]);
  };
  const counts = derived;
  const today = riyadhToday();
  const rows: RequestRow[] = shown.map((r) => {
    const days = OPEN_REQUEST.has(r.status) ? daysLate(r.due_on, today) : 0;
    return { id: r.id, request: r, late: lateText(days, language) };
  });
  const [loadFailures, setLoadFailures] = useState(0);
  const [closedFailure, setClosedFailure] = useState('');
  const loadError = all.data ? (current.error || all.error) : '';
  const reloadAll = async () => {
    await Promise.all([all.reload(), view === 'all' ? Promise.resolve() : scoped.reload()]);
  };

  // Opening a request is a step forward (back returns to the list as it was); the list state is in the URL.
  const openedHere = useRef(false);
  const go = (change: (p: URLSearchParams) => void, replace: boolean) => {
    const next = new URLSearchParams(window.location.search);
    change(next);
    const query = next.toString();
    navigate({ pathname: location.pathname, search: query ? `?${query}` : '' }, { replace });
  };
  // C1: opening a request or the new-request form pushes a history entry, so the system or browser Back returns to
  // the list with its view, chips and search (they are in the URL).
  const lastOpened = useRef('');
  const openRequest = (id: string) => {
    openedHere.current = true;
    lastOpened.current = shown.find((r) => r.id === id)?.number ?? '';
    go((p) => { p.set('open', id); p.delete('new'); }, false);
  };
  // UI-LEGAL-1: opened from the review queue or Today, back returns there as it was; opened from this list, back
  // returns to the list (its view, chips and search are in the URL); a cold deep link falls back to the list.
  const cameFrom = readReturnState(location.state);
  const backLabel = cameFrom?.label ?? t('الطلبات', 'Requests');
  const backToList = () => {
    if (openedHere.current || cameFrom) { openedHere.current = false; navigate(-1); return; }
    go((p) => { p.delete('open'); p.delete('new'); }, true);
  };
  // BW-L1: a sent request takes the form's place in history, so back from it is the list, never the empty form.
  const openSent = (id: string) => {
    // The form was pushed from the list: the sent request takes its entry, and back is the list.
    openedHere.current = addedHere.current;
    addedHere.current = false;
    go((p) => { p.delete('new'); p.set('open', id); }, true);
  };
  const addedHere = useRef(false);
  const setAdding = (on: boolean) => {
    if (on) { addedHere.current = true; go((p) => p.set('new', '1'), false); return; }
    if (addedHere.current) { addedHere.current = false; navigate(-1); return; }
    go((p) => p.delete('new'), true);
  };
  // C2: back on the list puts focus on the row that was open.
  useEffect(() => {
    if (openId || !lastOpened.current) return;
    const number = lastOpened.current;
    lastOpened.current = '';
    const timer = window.setTimeout(() => {
      [...document.querySelectorAll<HTMLElement>('.standard-data-list__row-open, .standard-data-list__card-open')]
        .find((button) => (button.getAttribute('aria-label') ?? '').includes(number))?.focus();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [openId]);
  const changed = () => { void reloadAll(); };

  if (openId) {
    return <RequestRecord key={openId} id={openId} backLabel={backLabel} onBack={backToList} onChanged={changed} />;
  }

  const status: ScreenStatus = accessReady && !canOpen ? 'no-access'
    : !all.data && all.error ? 'failed'
      : !all.data || (view !== 'all' && !scoped.data && !scoped.error) ? 'loading'
        : counts.all === 0 && !list.filtered && view === 'all' ? 'empty'
          : 'ready';
  const canCreate = Boolean(can?.create);
  const addButton = canCreate && status === 'ready'
    ? <Button icon={<icons.plus />} fullWidth={narrow} onClick={() => setAdding(true)}>{t('طلب جديد', 'New request')}</Button>
    : undefined;
  const views = REQUEST_VIEWS.filter((key) => key === 'all' || key === 'mine' || (key === 'assigned' && can?.staff) || (key === 'unassigned' && can?.triage));
  const viewLabel: Record<RequestView, string> = {
    all: t('كل ما أراه', 'All I can see'), mine: t('التي قدّمتها', 'Raised by me'),
    assigned: t('المسندة إليّ', 'Given to me'), unassigned: t('دون مراجع', 'With no reviewer'),
  };
  const columns: DataColumn<RequestRow>[] = [
    {
      key: 'subject', label: t('الطلب', 'Request'), kind: 'text', primary: true, phone: 'title',
      value: (row) => `${row.request.number} ${row.request.subject}`,
      render: (row) => <span className="legal-row-title"><Code>{row.request.number}</Code><span>{row.request.subject}</span></span>,
    },
    {
      key: 'from', label: t('من', 'From'), kind: 'text', phone: 'fact',
      value: (row) => `${word(ORIGIN, row.request.origin.kind, isAr)} · ${personName(row.request.requester, isAr)}`,
    },
    {
      // BW-SI1-4: the date is Legal's target (the requester's date, or Legal's usual answer time when none was given).
      key: 'due', label: t('موعد الرد المستهدف', 'Legal aims to answer by'), kind: 'date', phone: 'fact',
      value: (row) => row.request.due_on,
      render: (row) => (row.request.due_on ? <Num>{dayText(row.request.due_on, language)}</Num> : <span>—</span>),
    },
    {
      key: 'status', label: t('الحالة', 'Status'), kind: 'status', phone: 'chip',
      value: (row) => ({ label: word(REQUEST_STATUS, row.request.status, isAr), tone: requestTone(row.request.status) }),
      render: (row) => <span className="whitespace-nowrap"><StatusChip tone={requestTone(row.request.status)}>{word(REQUEST_STATUS, row.request.status, isAr)}</StatusChip></span>,
    },
  ];
  const failureMessage = `${loadError} ${t('ما زالت القائمة كما كانت.', 'The list is still as it was.')}`;

  return (
    <div className={`legal-screen${narrow ? ' legal-screen--phone' : ''}`} dir={standardDirection(language)} aria-label={t('الطلبات', 'Requests')} role="region">
      <PageTop
        title={t('الطلبات', 'Requests')}
        count={status === 'ready' && !shownCapped ? shown.length : undefined}
        subtitle={t('اسأل الشؤون القانونية وتابع طلباتك. لا يرى مقدّم الطلب إلا ما تتيحه له الشؤون القانونية.', 'Ask Legal and follow your requests. A requester sees only what Legal releases to them.')}
        action={addButton}
        phone={narrow}
      />
      <ScreenState
        status={status}
        loading={{ variant: 'list', label: t('جارٍ التحميل…', 'Loading…') }}
        empty={{
          message: t('لا توجد طلبات. هنا تظهر طلباتك إلى الشؤون القانونية وما تتيحه لك منها.', 'No requests. Your requests to Legal and what it releases to you show here.'),
          action: canCreate ? { label: t('طلب جديد', 'New request'), icon: <icons.plus />, onClick: () => setAdding(true) } : undefined,
        }}
        failed={{ message: `${all.error} ${t('لم تُحمّل الطلبات.', 'The requests did not load.')}`, attempt: loadFailures + 1, onRetry: async () => {
          setLoadFailures((n) => n + 1);
          await all.reload();
        } }}
      >
        <div className="legal-screen">
          <SavedViews views={views.map((key) => ({ key, label: viewLabel[key], count: viewCount(key) }))} active={view} onChange={list.setView} />
          <ListControls
            views={[]}
            activeView={view}
            onViewChange={list.setView}
            search={list.search}
            onSearchChange={list.setSearch}
            searchLabel={t('بحث', 'Search')}
            searchPlaceholder={t('ابحث بالرقم أو العنوان', 'Search by number or subject')}
            quickFilters={STATUSES.map((key) => ({ key, label: word(REQUEST_STATUS, key, isAr) }))}
            activeFilters={statuses}
            onActiveFiltersChange={list.setFilters}
            resultCount={shown.length}
            onClearFilters={list.clear}
          />
          <div className="legal-tools">
            <span className="legal-meta">{t('الحالة', 'Status')}: {statuses.length ? statuses.map((s) => word(REQUEST_STATUS, s, isAr)).join('، ') : t('كل الحالات', 'All statuses')}</span>
            <Button tone="quiet" icon={<icons.retry />} busy={current.loading || all.loading} onClick={() => void reloadAll()}>{t('تحديث', 'Refresh')}</Button>
          </div>
          {shownCapped && <p className="legal-note" role="status">{t('تظهر أحدث 200؛ ابحث أو اختر حالة لتضييق القائمة', 'The newest 200 are shown; search or choose a status to narrow the list')}</p>}
          {loadError && loadError !== closedFailure && (
            <FailureBanner message={failureMessage} attempt={loadFailures + 1} onRetry={async () => { setLoadFailures((n) => n + 1); await reloadAll(); }} onClose={() => setClosedFailure(loadError)} />
          )}
          <DataList
            rows={rows}
            columns={columns}
            onOpen={(row) => openRequest(row.id)}
            lateReason={(row) => row.late || undefined}
            quietRow={(row) => row.request.status === 'closed' || row.request.status === 'withdrawn'}
            total={rows.length}
            filtered={list.filtered}
            resetKey={`${list.resetKey}|${view}`}
            limit={list.limit}
            onLimitChange={list.setLimit}
            sort={list.sort}
            onSortChange={list.setSort}
            empty={{ text: view === 'all' ? t('لا توجد طلبات.', 'No requests.') : t('لا توجد طلبات في هذا العرض.', 'No requests in this view.') }}
          />
        </div>
      </ScreenState>
      {narrow && addButton && (
        <>
          <div aria-hidden="true" className="legal-bottom-space" />
          <div className="standard-frame__bottom">
            <div className="standard-frame__phone-action">{addButton}</div>
          </div>
        </>
      )}
      {canCreate && (
        <RequestForm open={adding} onClose={() => setAdding(false)} onDone={(id) => { changed(); openSent(id); }} />
      )}
    </div>
  );
}

/** Today in Riyadh plus one day, for "not before today" in the picker (past days are not tappable). */
function RequestForm({ open, onDone, onClose }: { open: boolean; onDone: (id: string) => void; onClose: () => void }) {
  const { isAr, t } = useLegalText();
  const api = useContext(LegalApiContext);
  // One key per form, so a dropped connection that repeats the send gets the first result back.
  const key = useMemo(() => requestKey('legal-request'), [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const [f, setF] = useState({ kind: 'advice', subject: '', question: '', due_on: '' });
  const [file, setFile] = useState<{ id: string; sha256: string; name: string } | null>(null);
  const form = useStandardForm();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const submit = async (): Promise<boolean> => {
    // P7.4: every empty box says what is missing under it before anything is sent.
    if (!form.check()) return false;
    setBusy(true);
    try {
      const r = await api.submitRequest({ kind: f.kind, subject: f.subject, question: f.question, due_on: f.due_on || null }, key);
      if (file) await api.attach('request', r.id, file.id, file.sha256, null);
      setFailure(null);
      setF({ kind: 'advice', subject: '', question: '', due_on: '' });
      setFile(null);
      onDone(r.id);
      return true;
    } catch (error) {
      setFailure((c) => ({ attempt: (c?.attempt ?? 0) + 1, message: `${legalError(error, isAr)} ${t('ما كتبته ما زال هنا.', 'What you wrote is still here.')}` }));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return (
    <Overlay
      open={open}
      onClose={onClose}
      title={t('طلب جديد', 'New request')}
      primary={{ label: t('إرسال للشؤون القانونية', 'Send to Legal'), onClick: async () => { await submit(); }, busy }}
      secondary={{ label: t('تراجع', 'Back'), onClick: onClose }}
      closeBlocked={busy}
    >
      <StandardForm form={form} className="legal-form" onSubmit={() => { void submit(); }}>
        {failure && (
          <FailureBanner message={failure.message} attempt={failure.attempt} onRetry={async () => { if (!(await submit())) throw new Error(failure.message); }} onClose={() => setFailure(null)} />
        )}
        <div className="legal-field">
          <span className="legal-field__label">{t('النوع', 'Kind')}</span>
          <ChoiceButtons
            label={t('النوع', 'Kind')}
            options={Object.keys(REQUEST_KIND).map((k) => ({ value: k, label: word(REQUEST_KIND, k, isAr) }))}
            value={f.kind}
            onChange={(kind) => setF({ ...f, kind })}
          />
        </div>
        <TextField label={t('العنوان', 'Subject')} value={f.subject} maxLength={200} required dir="auto" onChange={(subject) => setF({ ...f, subject })} />
        <TextField label={t('ما الذي تريد من الشؤون القانونية النظر فيه؟', 'What should Legal look at?')} value={f.question} textarea rows={4} maxLength={4000} required
          dir="auto" onChange={(question) => setF({ ...f, question })} />
        <div>
          <DatePicker label={t('مطلوب قبل (اختياري)', 'Needed by (optional)')} value={f.due_on} onChange={(due_on) => setF({ ...f, due_on })} min={riyadhToday()} optional clearable />
          <p className="standard-field__hint">{t('إن تركته فارغاً تحدد الشؤون القانونية موعد ردها من مدة الرد المعتادة.', 'Left empty, Legal sets its own target from its usual answer time.')}</p>
        </div>
        <div className="legal-field">
          <span className="legal-field__label">{t('إرفاق ملف', 'Attach a file')}</span>
          {file
            ? (
              <div className="legal-attached">
                <icons.fileText aria-hidden="true" />
                <bdi>{file.name}</bdi>
                <Button tone="quiet" onClick={() => setFile(null)}>{t('إزالة الملف', 'Remove the file')}</Button>
              </div>
            )
            : <LegalFileAdder label={t('إرفاق ملف', 'Attach a file')} onUploaded={(x) => setFile(x)} />}
        </div>
      </StandardForm>
    </Overlay>
  );
}

function RequestRecord({ id, backLabel, onBack, onChanged }: { id: string; backLabel: string; onBack: () => void; onChanged: () => void }) {
  const { language, isAr, t } = useLegalText();
  const narrow = useNarrowScreen();
  const api = useContext(LegalApiContext);
  const navigate = useNavigate();
  const { data: r, error, reload, setData } = useLegalLoad((a) => a.request(id), [id]);
  const [sheet, setSheet] = useState<RequestSheet | null>(null);
  const [reviewer, setReviewer] = useState('');
  const [loadFailures, setLoadFailures] = useState(0);
  const action = useLegalAction();
  const latest = useRef<LegalRequestDetail | null>(null);
  latest.current = r;
  // C2: once the request has loaded, focus moves to its title, so a screen reader starts at the record.
  const loaded = Boolean(r);
  useEffect(() => {
    if (!loaded) return;
    const title = document.querySelector<HTMLElement>('.legal-screen .standard-page-top h1');
    if (!title) return;
    title.tabIndex = -1;
    title.focus({ preventScroll: true });
  }, [loaded]);
  const Back = backIcon(standardDirection(language));
  const back = (
    <div className="legal-tools">
      <Button tone="quiet" icon={<Back />} onClick={onBack}>{backLabel}</Button>
    </div>
  );
  if (!r) {
    return (
      <div className={`legal-screen${narrow ? ' legal-screen--phone' : ''}`} dir={standardDirection(language)}>
        {back}
        <PageTop title={t('الطلب', 'Request')} phone={narrow} />
        <ScreenState
          status={error ? 'failed' : 'loading'}
          loading={{ variant: 'record', label: t('جارٍ التحميل…', 'Loading…') }}
          failed={{ message: `${error} ${t('لم يُفتح الطلب.', 'The request did not open.')}`, attempt: loadFailures + 1, onRetry: async () => {
            setLoadFailures((n) => n + 1);
            await reload();
          } }}
        >
          <span />
        </ScreenState>
      </div>
    );
  }
  const done = (x: unknown) => { setData(x as LegalRequestDetail); onChanged(); };
  // UI-LEGAL-3: each act sends the version read last; a stale refusal reads the request again (the sheet and its text
  // stay), so «إعادة المحاولة» sends the new version.
  const doAct = (name: string, fields: Record<string, unknown>) => api.requestAct(r.id, latest.current?.version ?? r.version, name, fields).then(done, async (error) => {
    if (refusalCode(error) === 'stale_version') await reload();
    throw error;
  });
  const main = mainRequestAction(r);
  const tone = (key: 'reply' | 'release' | 'assign') => (main === key ? 'main' as const : 'secondary' as const);
  const days = OPEN_REQUEST.has(r.status) ? daysLate(r.due_on, riyadhToday()) : 0;
  const handoffOpen = Boolean(r.handoff && ['open', 'accepted'].includes(r.handoff.status));
  const sheets: Record<RequestSheet, { title: string; label: string; action: string; long?: boolean; initial?: string; context?: ReactNode; consequence?: string; danger?: boolean; submit: (v: string) => Promise<unknown> }> = {
    ask_info: { title: t('طلب معلومات', 'Ask for information'), label: t('ما المعلومة الناقصة؟', 'What is missing?'), action: t('إرسال', 'Send'), long: true,
      submit: (v) => doAct('ask_info', { question: v }) },
    reply: { title: t('الرد على الشؤون القانونية', 'Reply to Legal'), label: t('ردك', 'Your reply'), action: t('إرسال', 'Send'), long: true,
      context: r.info_question ? <p><strong>{t('طلبت الشؤون القانونية', 'Legal asked')}:</strong> <span className="legal-text">{r.info_question}</span></p> : undefined,
      submit: (v) => doAct('reply', { reply: v }) },
    release: { title: t('إتاحة الملخص لمقدّم الطلب', 'Release a summary to the requester'), label: t('ما يقرؤه مقدّم الطلب (دون الملاحظات الخاصة)', 'What the requester may read (no private notes)'),
      action: t('إتاحة', 'Release'), long: true, initial: r.summary ?? '', submit: (v) => doAct('release', { summary: v }) },
    agreement: { title: t('فتح اتفاقية لهذا الطلب', 'Open an agreement for this request'), label: t('عنوان الاتفاقية', 'Agreement title'), action: t('فتح', 'Open'), initial: r.subject,
      submit: (v) => api.saveAgreement(null, null, { title: v, kind: 'other', request_id: r.id, party_id: r.party?.id ?? null }, requestKey('legal-agreement'))
        .then((a) => navigate(`/legal/agreements?open=${a.id}`)) },
    note: { title: t('ملاحظة خاصة', 'Private note'), label: t('ملاحظة خاصة لفريق الشؤون القانونية', 'Private note for Legal'), action: t('حفظ', 'Save'), long: true,
      submit: (v) => api.addNote('request', r.id, v).then(() => reload()) },
    close: { title: t('إغلاق الطلب', 'Close the request'),
      label: handoffOpen ? t('سبب الإغلاق (يقرؤه المرسِل)', 'Why it is closed (the sending workspace reads it)') : t('سبب الإغلاق', 'Why it is closed'),
      action: t('إغلاق الطلب', 'Close the request'),
      consequence: handoffOpen
        ? t('يُغلق الطلب ولا يمكن فتحه أو تغيير حالته بعد ذلك، ويقرأ المرسِل السبب.', 'The request closes; it cannot be reopened and its status cannot change afterwards. The sending workspace reads the reason.')
        : t('يُغلق الطلب ولا يمكن فتحه أو تغيير حالته بعد ذلك.', 'The request closes; it cannot be reopened and its status cannot change afterwards.'),
      danger: true, submit: (v) => doAct('close', { reason: v }) },
    withdraw: { title: t('سحب الطلب', 'Withdraw'), label: t('سبب السحب', 'Why it is withdrawn'), action: t('سحب', 'Withdraw'),
      consequence: t('يُسحب الطلب ولا يمكن إرجاعه أو تغيير حالته بعد ذلك.', 'The request is withdrawn; it cannot be brought back and its status cannot change afterwards.'),
      danger: true, submit: (v) => doAct('withdraw', { reason: v }) },
  };
  const open = sheet ? sheets[sheet] : null;
  const statusChip = <StatusChip tone={requestTone(r.status)}>{word(REQUEST_STATUS, r.status, isAr)}</StatusChip>;

  return (
    <div className={`legal-screen${narrow ? ' legal-screen--phone' : ''}`} dir={standardDirection(language)}>
      {back}
      <PageTop title={<span className="legal-row-title"><Code>{r.number}</Code><span>{r.subject}</span></span>} phone={narrow} />
      <div className="legal-facts">
        {statusChip}
        {days > 0 && <StatusChip tone="danger"><Num>{lateText(days, language)}</Num></StatusChip>}
        <span className="legal-fact"><span className="legal-fact__label">{t('النوع', 'Kind')}</span><span>{word(REQUEST_KIND, r.kind, isAr)}</span></span>
        <span className="legal-fact"><span className="legal-fact__label">{t('مقدّم الطلب', 'Requester')}</span><span>{personName(r.requester, isAr)}</span></span>
        <span className="legal-fact"><span className="legal-fact__label">{t('أُرسل', 'Sent')}</span><Num>{momentText(r.created_at, language)}</Num></span>
        {r.due_on && <span className="legal-fact"><span className="legal-fact__label">{t('موعد الرد المستهدف', 'Legal aims to answer by')}</span><Num>{dayText(r.due_on, language)}</Num></span>}
        {r.assigned_to && <span className="legal-fact"><span className="legal-fact__label">{t('المراجع', 'Reviewer')}</span><span>{personName(r.assigned_to, isAr)}</span></span>}
      </div>

      {action.failure && <FailureBanner message={action.failure.message} attempt={action.failure.attempt} onClose={action.clear} />}
      {(r.can.assign || r.can.ask_info || r.can.reply || r.can.release || r.can.create_agreement || r.can.note || r.can.close || r.can.withdraw) && (
        <LegalCard title={t('ما يمكنك فعله', 'What you can do')}>
          {r.can.assign && (
            <div className="legal-assign">
              <ReviewerChoice value={reviewer} onChange={setReviewer} label={t('المراجع', 'Reviewer')} />
              <div className="legal-actions">
                <Button tone={tone('assign')} busy={action.busy} disabledReason={reviewer ? undefined : t('اختر مراجعاً أولاً.', 'Choose a reviewer first.')}
                  onClick={() => void action.run(() => doAct('assign', { reviewer_id: reviewer }), () => setReviewer(''))}>{t('إسناد', 'Assign')}</Button>
              </div>
            </div>
          )}
          <div className="legal-actions">
            {r.can.reply && <Button tone={tone('reply')} onClick={() => setSheet('reply')}>{t('الرد على الشؤون القانونية', 'Reply to Legal')}</Button>}
            {r.can.release && <Button tone={tone('release')} onClick={() => setSheet('release')}>{t('إتاحة الملخص لمقدّم الطلب', 'Release a summary to the requester')}</Button>}
            {r.can.ask_info && <Button tone="secondary" onClick={() => setSheet('ask_info')}>{t('طلب معلومات', 'Ask for information')}</Button>}
            {r.can.create_agreement && <Button tone="secondary" onClick={() => setSheet('agreement')}>{t('فتح اتفاقية لهذا الطلب', 'Open an agreement for this request')}</Button>}
            {r.can.note && <Button tone="secondary" onClick={() => setSheet('note')}>{t('ملاحظة خاصة', 'Private note')}</Button>}
            {r.can.close && <Button tone="secondary" onClick={() => setSheet('close')}>{t('إغلاق', 'Close')}</Button>}
            {r.can.withdraw && <Button tone="secondary" onClick={() => setSheet('withdraw')}>{t('سحب الطلب', 'Withdraw')}</Button>}
          </div>
        </LegalCard>
      )}

      <LegalCard title={t('السؤال', 'The question')}>
        {/* Each line takes its own reading direction: a sender's terms come as an Arabic line and an English line (R26-U-6). */}
        <p className="legal-text">{r.question}</p>
        {r.info_question && (
          <div className={`legal-asked${r.status === 'needs_info' ? ' legal-asked--turn' : ''}`}>
            <p><strong>{t('طلبت الشؤون القانونية', 'Legal asked')}:</strong> <span className="legal-text">{r.info_question}</span></p>
            {r.info_reply && <p><strong>{t('الرد', 'Reply')}:</strong> <span className="legal-text">{r.info_reply}</span></p>}
          </div>
        )}
      </LegalCard>

      {r.staff && r.handoff?.type === 'hr_terms_review' && <HrTermsPanel handoffId={r.handoff.id} />}

      <LegalCard title={t('ما أتاحته الشؤون القانونية', 'What Legal released')}>
        {!r.summary && !r.decision && <p className="legal-meta">{t('لا شيء بعد.', 'Nothing yet.')}</p>}
        {r.summary && <p className="legal-text">{r.summary}</p>}
        {r.summary_released_at && <p className="legal-meta">{personName(r.summary_released_by, isAr)} · <Num>{momentText(r.summary_released_at, language)}</Num></p>}
        {r.decision && (
          <div className="legal-list__item">
            <span><StatusChip tone={r.decision.decision === 'changes_required' ? 'sand' : 'success'}>
              {word(DECISION, r.decision.decision, isAr)} · {t('النسخة', 'version')} <Num>{r.decision.version_no}</Num>
            </StatusChip></span>
            {r.decision.conditions && <p><strong>{t('الشروط', 'Conditions')}:</strong> {r.decision.conditions}</p>}
            {r.decision.decision === 'changes_required' && r.decision.notes && <p><strong>{t('المطلوب تعديله', 'Changes required')}:</strong> {r.decision.notes}</p>}
          </div>
        )}
        {r.agreement && (
          <div className="legal-actions">
            <Button tone="secondary" icon={<icons.fileText />} onClick={() => navigate(`/legal/agreements?open=${r.agreement!.id}`)}>
              {t('فتح الاتفاقية', 'Open the agreement')} <Code>{r.agreement.number}</Code>
            </Button>
            <StatusChip tone={agreementTone(r.agreement.status)}>{r.agreement.title}</StatusChip>
          </div>
        )}
      </LegalCard>

      <LegalCard title={t('الملفات', 'Files')}>
        {r.files.length ? <LegalFileRows files={r.files} /> : <p className="legal-meta">{t('لا توجد ملفات.', 'No files.')}</p>}
        {!r.staff && <p className="legal-meta">{t('ترى الملفات التي أرفقتها أنت فقط.', 'You see the files you attached.')}</p>}
        {r.can.attach && (
          <LegalFileAdder label={t('إرفاق ملف', 'Attach a file')} onUploaded={(f) => api.attach('request', r.id, f.id, f.sha256, null).then(() => reload())} />
        )}
      </LegalCard>

      {r.staff && r.notes && (
        <LegalCard title={t('ملاحظات خاصة (لا يراها مقدّم الطلب)', 'Private notes (the requester does not see them)')}>
          {r.notes.length
            ? (
              <ul className="legal-list">
                {r.notes.map((n) => (
                  <li key={n.id} className="legal-list__item">
                    <p className="legal-text">{n.body}</p>
                    <p className="legal-meta">{personName(n.by, isAr)} · <Num>{momentText(n.at, language)}</Num></p>
                  </li>
                ))}
              </ul>
            )
            : <p className="legal-meta">{t('لا توجد ملاحظات.', 'No notes.')}</p>}
        </LegalCard>
      )}

      {r.history && r.history.length > 0 && (
        <LegalCard title={t('سجل التغييرات', 'Change history')}>
          <ul className="legal-list">
            {r.history.map((h, i) => (
              <li key={i} className="legal-list__item">
                <span>{word(HISTORY_ACTION, h.action, isAr)}{h.reason ? ` — ${h.reason}` : ''}</span>
                <span className="legal-meta"><Num>{momentText(h.at, language)}</Num> · {personName(h.by, isAr)}</span>
              </li>
            ))}
          </ul>
        </LegalCard>
      )}

      {open && (
        <TextSheet
          open={Boolean(sheet)}
          title={open.title}
          label={open.label}
          action={open.action}
          long={open.long}
          initial={open.initial}
          context={open.context}
          consequence={open.consequence}
          danger={open.danger}
          onSubmit={open.submit}
          onClose={() => setSheet(null)}
        />
      )}
    </div>
  );
}
