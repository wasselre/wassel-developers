/**
 * Legal → «قائمة المراجعة»: what comes to Legal from Procurement, Property management and HR
 * (handoffs, taken on or refused by triage), requests with no reviewer yet, what is given to
 * the signed-in person, and what waits for clearance or a check of a signed copy.
 *
 * On the design standard as a list that answers "what do I do now" (SPEC L1, L6): the title with its count, the
 * saved views with their counts in the reviewer's order (given to me first, then clearance, signed copies, incoming,
 * no reviewer), search and the late chip, the next item with its one main button, then the view's list with late
 * requests first. The view and search live in the URL (F5). PARITY.md in the job folder lists what is kept.
 */
import { useContext, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip, type StatusTone } from '@/components/ui/standard/Chips';
import { DataList, type DataColumn, type DataRow, type DataRowAction } from '@/components/ui/standard/DataList';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { icons } from '@/components/ui/standard/icons';
import { standardDirection, type StandardLanguage } from '@/components/ui/standard/language';
import { ListControls } from '@/components/ui/standard/ListControls';
import { Num } from '@/components/ui/standard/Num';
import { Overlay } from '@/components/ui/standard/Overlay';
import { PageTop } from '@/components/ui/standard/PageTop';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { ScreenState, type ScreenStatus } from '@/components/ui/standard/States';
import { searchMatches } from '@/components/ui/standard/search';
import { useListState } from '@/components/ui/standard/useListState';
import { useCanAccessPage } from '@/hooks/usePermission';
import { useAccessStore, useCan, useHas } from '@/lib/access/useAccess';
import { HANDOFF_STATUS_WORDS, INCOMING_SCOPE_WORDS, RECEIVER_OFF_WORDS, type Handoff } from '@/lib/handoffs/api';
import { LegalApiContext, type Agreement, type LegalRequest, type Today } from '@/lib/legal/api';
import { AGREEMENT_STATUS, COPY_STATUS, ORIGIN, REQUEST_STATUS, personName, riyadhToday, word } from '@/lib/legal/labels';
import { useAppStore } from '@/stores/appStore';
import { PrivacyLine, useLegalLoad } from './parts';
import { Code, OPEN_REQUEST, REQUESTS_LIMIT, SavedViews, TODAY_LIMIT, TextSheet, countLabel, returnState, agreementTone, daysLate, lateText, momentText, requestTone, useLegalAction, useLegalText } from './legalStandard';

export const QUEUE_LANES = ['mine', 'clear', 'verify', 'incoming', 'unassigned'] as const;
export type QueueLane = (typeof QUEUE_LANES)[number];

export interface QueueRow extends DataRow {
  code: string;
  title: string;
  detail: string;
  /** An incoming handoff's own facts (UI-LEGAL-2): the workspace it came from, who sent which version, when. */
  from: string;
  sender: string;
  when: string;
  /** Why an incoming handoff cannot be taken on by this person. */
  why: string;
  due: string | null;
  status: { label: string; tone: StatusTone };
  late: string;
  /** Where the row opens. */
  open: string;
  handoff?: Handoff;
}

export interface QueueData {
  incoming: Handoff[] | null;
  unassigned: LegalRequest[] | null;
  today: Today | null;
}

/** The rows of one view, in the server's order (DataList and the next line put late rows first). */
export function queueRows(lane: QueueLane, data: QueueData, ctx: { language: StandardLanguage; me: string | null; today: string; now?: Date }): QueueRow[] {
  const isAr = ctx.language === 'ar';
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const request = (r: LegalRequest, detail: string): QueueRow => {
    const days = OPEN_REQUEST.has(r.status) ? daysLate(r.due_on, ctx.today) : 0;
    return {
      id: `request-${r.id}`, code: r.number, title: r.subject, detail, from: '', sender: '', when: '', why: '', due: r.due_on,
      status: { label: word(REQUEST_STATUS, r.status, isAr), tone: requestTone(r.status) },
      late: lateText(days, ctx.language), open: `/legal/requests?open=${r.id}`,
    };
  };
  const agreement = (a: Agreement, detail: string): QueueRow => ({
    id: `agreement-${a.id}`, code: a.number, title: a.title, detail, from: '', sender: '', when: '', why: '', due: null,
    status: { label: word(AGREEMENT_STATUS, a.status, isAr), tone: agreementTone(a.status) }, late: '', open: `/legal/agreements?open=${a.id}`,
  });
  const requester = (r: LegalRequest) => personName(r.requester, isAr);
  switch (lane) {
    case 'mine':
      return [
        ...(data.today?.assigned ?? []).map((r) => request(r, `${t('طلب', 'Request')} · ${requester(r)}`)),
        ...(data.today?.reviewing ?? []).map((a) => agreement(a, t('اتفاقية', 'Agreement'))),
      ];
    case 'clear':
      return (data.today?.to_clear ?? []).map((a) => agreement(a, personName(a.reviewer, isAr)));
    case 'verify':
      return (data.today?.to_verify ?? []).map((x) => ({
        ...agreement(x.agreement, `${personName(x.copy.uploaded_by, isAr)} · ${momentText(x.copy.uploaded_at, ctx.language, ctx.now)}`),
        id: `copy-${x.copy.id}`,
        status: { label: word(COPY_STATUS, x.copy.status, isAr), tone: 'sand' as const },
      }));
    case 'incoming':
      return (data.incoming ?? []).map((h) => ({
        id: `handoff-${h.id}`, code: '', title: isAr ? h.label_ar : h.label_en,
        detail: `${word(ORIGIN, h.from_kind, isAr)} · ${t('النسخة', 'version')} ${h.source_version} · ${personName(h.opened_by, isAr)} · ${momentText(h.opened_at, ctx.language, ctx.now)}`,
        // «من المشتريات» under the label «الإحالة من» would say «من» twice: the workspace's name alone.
        from: word(ORIGIN, h.from_kind, isAr).replace(/^(من |From )/, ''),
        sender: `${personName(h.opened_by, isAr)} · ${t('النسخة', 'version')} ${h.source_version}`,
        when: momentText(h.opened_at, ctx.language, ctx.now),
        why: h.can.answer ? '' : !h.receiver_on ? RECEIVER_OFF_WORDS[isAr ? 0 : 1]
          : h.opened_by?.id === ctx.me ? t('أرسلتها بنفسك، فيستلمها زميل.', 'You sent it, so a colleague takes it on.')
            : t('يحتاج استلامها صلاحية الاستلام بمستوى «الكل».', 'Taking it on needs the receiving permission at “All”.'),
        due: null, status: { label: HANDOFF_STATUS_WORDS[h.status][isAr ? 0 : 1], tone: 'sand' as const }, late: '', open: '', handoff: h,
      }));
    case 'unassigned':
      return (data.unassigned ?? []).map((r) => request(r, requester(r)));
  }
}

/** Which views came back at their read's limit, so their counts are lower bounds (BW-L2). */
export function queueCapped(data: QueueData): Record<QueueLane, boolean> {
  const today = data.today;
  return {
    mine: (today?.assigned.length ?? 0) >= TODAY_LIMIT || (today?.reviewing.length ?? 0) >= TODAY_LIMIT,
    clear: (today?.to_clear?.length ?? 0) >= TODAY_LIMIT,
    verify: false,
    incoming: (data.incoming?.length ?? 0) >= REQUESTS_LIMIT,
    unassigned: (data.unassigned?.length ?? 0) >= REQUESTS_LIMIT,
  };
}

/** Late rows first, then the server's order: the order DataList draws, so the next line names the list's first row. */
export function inQueueOrder(rows: QueueRow[]): QueueRow[] {
  return rows.map((row, index) => ({ row, index })).sort((a, b) => Number(Boolean(b.row.late)) - Number(Boolean(a.row.late)) || a.index - b.index).map((x) => x.row);
}

/** The view to open on: the one asked for (if shown), else the first in the reviewer's order that has work. */
export function chooseLane(requested: string, shown: QueueLane[], counts: Record<QueueLane, number>): QueueLane | null {
  if ((shown as string[]).includes(requested)) return requested as QueueLane;
  return shown.find((lane) => counts[lane] > 0) ?? shown[0] ?? null;
}

export default function ReviewQueuePage() {
  const { language, isAr, t } = useLegalText();
  const narrow = useNarrowScreen();
  const navigate = useNavigate();
  const api = useContext(LegalApiContext);
  const triage = useHas('legal', 'legal.triage');
  const todayOpen = useHas('legal', 'legal.today.view');
  // Below 'all' on the (scoped) receiving key, new incoming handoffs do not show here (owner decision D-6).
  const reach = useCan('legal', 'legal.agreements.view');
  const narrowReach = reach === 'own' || reach === 'team';
  const me = useAppStore((s) => s.currentUserId);
  const canOpen = useCanAccessPage('legal_review');
  const canRequests = useCanAccessPage('legal_requests');
  const accessReady = useAccessStore((s) => s.status === 'ready');
  const incoming = useLegalLoad((a) => (triage ? a.incoming() : Promise.resolve([])), [triage]);
  const unassigned = useLegalLoad((a) => (triage ? a.requests({ scope: 'unassigned' }) : Promise.resolve(null)), [triage]);
  const today = useLegalLoad((a) => (todayOpen ? a.today() : Promise.resolve(null)), [todayOpen]);
  const list = useListState('review', { view: '', pageSize: 50 });
  const [refusing, setRefusing] = useState<Handoff | null>(null);
  const [viewing, setViewing] = useState<QueueRow | null>(null);
  const [loadFailures, setLoadFailures] = useState(0);
  const [closedFailure, setClosedFailure] = useState('');
  const action = useLegalAction();
  const reloadAll = async () => { await Promise.all([incoming.reload(), unassigned.reload(), today.reload()]); };

  const data: QueueData = { incoming: triage ? incoming.data : null, unassigned: triage ? unassigned.data?.requests ?? null : null, today: todayOpen ? today.data : null };
  const shown = QUEUE_LANES.filter((lane) => (lane === 'mine' ? todayOpen
    : lane === 'clear' ? Boolean(data.today?.to_clear)
      : lane === 'verify' ? Boolean(data.today?.to_verify)
        : triage));
  const ctx = { language, me, today: riyadhToday() };
  const all = Object.fromEntries(QUEUE_LANES.map((lane) => [lane, queueRows(lane, data, ctx)])) as Record<QueueLane, QueueRow[]>;
  const counts = Object.fromEntries(QUEUE_LANES.map((lane) => [lane, all[lane].length])) as Record<QueueLane, number>;
  const lane = chooseLane(list.view, shown, counts);
  const lateOnly = list.filters.includes('late');
  const rows = (lane ? all[lane] : []).filter((row) => (!lateOnly || row.late) && (!list.search.trim() || searchMatches(list.search, row.code, row.title, row.detail)));
  const total = shown.reduce((sum, key) => sum + counts[key], 0);
  // BW-L2: each read stops at its limit (Today's lists at 50, incoming and unassigned at 200); a view read at its
  // limit shows «+N», the title leaves its total out, and one line says how to narrow.
  const capped = queueCapped(data);
  const anyCapped = shown.some((key) => capped[key]);

  const loads = [triage && incoming, triage && unassigned, todayOpen && today].filter((x): x is typeof incoming | typeof unassigned | typeof today => Boolean(x));
  const settled = loads.every((l) => l.data !== null || l.error);
  const errors = loads.map((l) => l.error).filter(Boolean);
  const allFailed = loads.length > 0 && loads.every((l) => l.data === null && l.error);
  const status: ScreenStatus = accessReady && !canOpen ? 'no-access'
    : !accessReady || !settled ? 'loading'
      : allFailed ? 'failed'
        : total === 0 && errors.length === 0 ? 'empty'
          : 'ready';
  const loadError = errors[0] ?? '';

  const takeOn = (h: Handoff) => {
    if (action.busy) return;
    void action.run(() => api.intake(h.id), (r) => navigate(`/legal/requests?open=${(r as { id: string }).id}`, returnState(t('قائمة المراجعة', 'Review queue'))));
  };
  const rowActions = (row: QueueRow): DataRowAction[] => {
    const h = row.handoff;
    if (!h?.can.answer) return [];
    return [
      { key: 'take', label: t('استلام', 'Take on'), icon: <icons.check />, next: true, onClick: () => takeOn(h) },
      { key: 'refuse', label: t('ليست للشؤون القانونية', 'Not for Legal'), icon: <icons.close />, opensDialog: true, onClick: () => setRefusing(h) },
    ];
  };
  // L6.1 / P1.2: the view's first item the person can act on, with its one action as the screen's main button.
  const next = inQueueOrder(rows).find((row) => (row.handoff ? row.handoff.can.answer : Boolean(row.open))) ?? null;
  // An incoming handoff has no page of its own: opening it shows what came, and its two answers, in a sheet (L5).
  const openRow = (row: QueueRow) => { if (row.handoff) setViewing(row); else if (row.open) navigate(row.open, returnState(t('قائمة المراجعة', 'Review queue'))); };

  // The views are short buttons (P8.1); the chosen view's full old title heads its list.
  const viewLabel: Record<QueueLane, string> = {
    mine: t('أُسندت إليّ', 'Given to me'),
    clear: t('بانتظار الإجازة', 'Waiting for clearance'),
    verify: t('نسخ موقّعة', 'Signed copies'),
    incoming: t('واردة', 'Incoming'),
    unassigned: t('دون مراجع', 'No reviewer'),
  };
  const laneTitle: Record<QueueLane, string> = {
    mine: t('أُسندت إليّ', 'Given to me'),
    clear: t('بانتظار الإجازة', 'Waiting for clearance'),
    verify: t('نسخ موقّعة بانتظار التحقق', 'Signed copies waiting to be checked'),
    incoming: t('واردة من مساحات العمل الأخرى', 'Incoming from other workspaces'),
    unassigned: t('طلبات دون مراجع', 'Requests with no reviewer'),
  };
  const emptyLine: Record<QueueLane, string> = {
    mine: t('لا شيء مسند إليك.', 'Nothing given to you.'), clear: t('لا شيء.', 'Nothing.'), verify: t('لا شيء.', 'Nothing.'),
    incoming: t('لا شيء وارد.', 'Nothing incoming.'), unassigned: t('لا شيء.', 'Nothing.'),
  };
  const detailLabel: Record<QueueLane, string> = {
    mine: t('ما هو', 'What it is'), clear: t('المراجع', 'Reviewer'), verify: t('رفعها', 'Uploaded by'),
    incoming: t('الإحالة من', 'Sent from'), unassigned: t('مقدّم الطلب', 'Requester'),
  };
  const columns: DataColumn<QueueRow>[] = [
    {
      key: 'title', label: lane === 'incoming' ? t('الإحالة', 'Handoff') : t('الرقم والعنوان', 'Number and title'), kind: 'text', primary: true, phone: 'title',
      value: (row) => `${row.code} ${row.title}`.trim(),
      render: (row) => (
        <span className="legal-row-title">
          {row.code && <Code>{row.code}</Code>}<span>{row.title}</span>
          {row.why && <span className="legal-row-detail__why">{row.why}</span>}
        </span>
      ),
    },
    ...(lane === 'incoming' ? [
      { key: 'from', label: t('الإحالة من', 'Sent from'), kind: 'text' as const, phone: 'fact' as const, value: (row: QueueRow) => row.from },
      { key: 'sender', label: t('أرسلها', 'Sent by'), kind: 'text' as const, phone: 'fact' as const, value: (row: QueueRow) => row.sender },
      { key: 'when', label: t('وصلت', 'Arrived'), kind: 'text' as const, phone: 'fact' as const, value: (row: QueueRow) => row.when,
        render: (row: QueueRow) => <Num className={narrow ? undefined : 'legal-row-when'}>{row.when}</Num> },
    ] : [{
      key: 'detail', label: lane ? detailLabel[lane] : '', kind: 'text' as const, phone: 'fact' as const,
      value: (row: QueueRow) => row.detail,
      render: (row: QueueRow) => <Num>{row.detail || '—'}</Num>,
    }]),
    ...(lane === 'mine' || lane === 'unassigned' ? [{
      key: 'due', label: t('موعد الرد المستهدف', 'Legal aims to answer by'), kind: 'date' as const, phone: 'fact' as const, value: (row: QueueRow) => row.due,
    }] : []),
    {
      key: 'status', label: t('الحالة', 'Status'), kind: 'status', phone: 'chip', value: (row) => row.status,
      render: (row) => <span className="whitespace-nowrap"><StatusChip tone={row.status.tone}>{row.status.label}</StatusChip></span>,
    },
  ];

  return (
    <div className={`legal-screen${narrow ? ' legal-screen--phone' : ''}`} dir={standardDirection(language)} role="region" aria-label={t('قائمة المراجعة', 'Review queue')}>
      <PageTop
        title={t('قائمة المراجعة', 'Review queue')}
        count={status === 'ready' && !anyCapped ? total : undefined}
        help={{topic:t('قائمة المراجعة', 'Review queue'),content:<p>{t('ما يصل من مساحات العمل الأخرى، وما ينتظر مراجعاً أو قراراً.', 'What other workspaces send, and what waits for a reviewer or a decision.')}</p>}}
        phone={narrow}
      />
      <PrivacyLine />
      <ScreenState
        status={status}
        loading={{ variant: 'list', label: t('جارٍ التحميل…', 'Loading…') }}
        empty={{
          message: t('لا شيء ينتظرك الآن. هنا يظهر ما يُسند إليك وما يصل الشؤون القانونية من مساحات العمل الأخرى.',
            'Nothing waits for you now. What is given to you and what other workspaces send Legal shows here.'),
          action: canRequests ? { label: t('فتح الطلبات', 'Open the requests'), icon: <icons.fileText />, onClick: () => navigate('/legal/requests') } : undefined,
        }}
        failed={{ message: `${loadError} ${t('لم تُحمّل قائمة المراجعة.', 'The review queue did not load.')}`, attempt: loadFailures + 1, onRetry: async () => {
          setLoadFailures((n) => n + 1);
          await reloadAll();
        } }}
      >
        <div className="legal-screen">
          <SavedViews views={shown.map((key) => ({ key, label: viewLabel[key], count: countLabel(counts[key], capped[key]) }))} active={lane ?? ''} onChange={list.setView} />
          {lane && <h2 id="legal-lane-title" className="legal-lane-title">{laneTitle[lane]} <Num className="legal-lane-title__count">{rows.length}</Num></h2>}
          <ListControls
            views={[]}
            activeView={lane ?? ''}
            onViewChange={list.setView}
            search={list.search}
            onSearchChange={list.setSearch}
            searchLabel={t('بحث في قائمة المراجعة', 'Search the review queue')}
            searchPlaceholder={t('الرقم أو العنوان', 'Number or title')}
            quickFilters={[{ key: 'late', label: t('المتأخرة فقط', 'Late only') }]}
            activeFilters={list.filters}
            onActiveFiltersChange={list.setFilters}
            resultCount={rows.length}
            onClearFilters={list.clear}
          />
          <div className="legal-tools">
            <span />
            <Button tone="quiet" icon={<icons.retry />} busy={incoming.loading || unassigned.loading || today.loading} onClick={() => void reloadAll()}>{t('تحديث', 'Refresh')}</Button>
          </div>
          {lane && capped[lane] && <p className="legal-note" role="status">{t(`يظهر أول ${counts[lane]} فقط من هذا العرض.`, `Only the first ${counts[lane]} of this view are shown.`)}</p>}
          {action.failure && <FailureBanner message={action.failure.message} attempt={action.failure.attempt} onClose={action.clear} />}
          {loadError && loadError !== closedFailure && (
            <FailureBanner
              message={`${loadError} ${t('ما زال الباقي كما كان.', 'The rest is still as it was.')}`}
              attempt={loadFailures + 1}
              onRetry={async () => { setLoadFailures((n) => n + 1); await reloadAll(); }}
              onClose={() => setClosedFailure(loadError)}
            />
          )}
          {lane === 'incoming' && narrowReach && <p className="legal-note">{INCOMING_SCOPE_WORDS[isAr ? 0 : 1]}</p>}
          {next && (
            <section className={`legal-next${next.late ? ' legal-next--late' : ''}`} aria-labelledby="legal-next-title">
              <div className="legal-next__text">
                <h3 id="legal-next-title" className="legal-next__eyebrow">{t('ابدأ بهذا', 'Start with this')}</h3>
                <p className="legal-next__title">{next.code && <><Code>{next.code}</Code> · </>}{next.title}</p>
                <span className="legal-meta"><Num>{next.detail}</Num></span>
                <span className="legal-next__chips">
                  <StatusChip tone={next.status.tone}>{next.status.label}</StatusChip>
                  {next.late && <StatusChip tone="danger"><Num>{next.late}</Num></StatusChip>}
                </span>
              </div>
              {next.handoff
                ? (
                  // The item is not repeated in the list below (O1), so both of its row actions are here.
                  <span className="legal-next__actions">
                    <Button tone="main" icon={<icons.check />} busy={action.busy} fullWidth={narrow} onClick={() => takeOn(next.handoff!)}>{t('استلام', 'Take on')}</Button>
                    <Button tone="secondary" icon={<icons.close />} fullWidth={narrow} aria-haspopup="dialog" onClick={() => setRefusing(next.handoff!)}>{t('ليست للشؤون القانونية', 'Not for Legal')}</Button>
                  </span>
                )
                : <Button tone="main" icon={<icons.fileText />} fullWidth={narrow} onClick={() => openRow(next)}>{t('فتح', 'Open')}</Button>}
            </section>
          )}
          {(!next || rows.length > 1) && <DataList
            rows={next ? rows.filter((row) => row.id !== next.id) : rows}
            columns={columns}
            onOpen={openRow}
            lateReason={(row) => row.late || undefined}
            rowActions={lane === 'incoming' ? rowActions : undefined}
            rowActionsLabel={t('إجراءات', 'Actions')}
            total={rows.length}
            filtered={list.filtered}
            resetKey={`${list.resetKey}|${lane}`}
            limit={list.limit}
            onLimitChange={list.setLimit}
            empty={{ text: lane ? emptyLine[lane] : '' }}
          />}
        </div>
      </ScreenState>
      {viewing?.handoff && (
        <Overlay
          open
          onClose={() => setViewing(null)}
          title={viewing.title}
          primary={viewing.handoff.can.answer ? { label: t('استلام', 'Take on'), busy: action.busy, onClick: () => { const h = viewing.handoff!; setViewing(null); takeOn(h); } } : undefined}
          secondary={viewing.handoff.can.answer
            ? { label: t('ليست للشؤون القانونية', 'Not for Legal'), onClick: () => { const h = viewing.handoff!; setViewing(null); setRefusing(h); } }
            : { label: t('إغلاق', 'Close'), onClick: () => setViewing(null) }}
        >
          <div className="legal-sheet">
            <span><StatusChip tone={viewing.status.tone}>{viewing.status.label}</StatusChip></span>
            <div className="legal-facts">
              <span className="legal-fact"><span className="legal-fact__label">{t('الإحالة من', 'Sent from')}</span><span>{viewing.from}</span></span>
              <span className="legal-fact"><span className="legal-fact__label">{t('أرسلها', 'Sent by')}</span><Num>{viewing.sender}</Num></span>
              <span className="legal-fact"><span className="legal-fact__label">{t('وصلت', 'Arrived')}</span><Num>{viewing.when}</Num></span>
            </div>
            {viewing.why && <p className="legal-note">{viewing.why}</p>}
          </div>
        </Overlay>
      )}
      {refusing && (
        <TextSheet
          scopeKey={`intake-refuse:${refusing.id}`} open
          title={`${t('ليست للشؤون القانونية', 'Not for Legal')} · ${isAr ? refusing.label_ar : refusing.label_en}`}
          label={t('السبب (يقرؤه المرسل)', 'Reason (the sender reads it)')}
          action={t('رفض', 'Refuse')}
          danger
          consequence={t('تُرفض هذه الإحالة وتعود إلى المرسِل مع السبب، ولا يمكن التراجع عن الرفض.',
            'This handoff is refused and goes back to the sender with the reason; the refusal cannot be undone.')}
          onSubmit={(v) => api.intakeRefuse(refusing.id, v).then(() => incoming.reload())}
          onClose={() => setRefusing(null)}
        />
      )}
    </div>
  );
}
