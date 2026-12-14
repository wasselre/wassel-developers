import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { PhoneIncoming, X } from 'lucide-react';
import { IconButton } from '@/components/ui/standard/Button';
import { FilterChip, StatusChip } from '@/components/ui/standard/Chips';
import { formatDate, toDateValue } from '@/components/ui/standard/dates';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { TextField } from '@/components/ui/standard/Field';
import { icons } from '@/components/ui/standard/icons';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { Num } from '@/components/ui/standard/Num';
import { PageTop } from '@/components/ui/standard/PageTop';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { ScreenState, type ScreenStatus } from '@/components/ui/standard/States';
import { useListState } from '@/components/ui/standard/useListState';
import { useCanAccessPage } from '@/hooks/usePermission';
import { loadSalesPolicy } from '@/lib/appSales/client';
import { useAccessStore } from '@/lib/access/useAccess';
import { telUrl, whatsappUrl } from '@/lib/phone';
import { rowsById } from '@/lib/records/largeCollections';
import { fieldBySlug } from '@/pages/Clients/lib/clientView';
import { useClientListClock } from '@/pages/Clients/lib/useClientListClock';
import { useClientWhatsApp } from '@/pages/Clients/lib/useClientWhatsApp';
import { useAppStore } from '@/stores/appStore';
import { buildFollowupTasks, buildWaitingTasks, byCallSlot, byPriority, isWaitingForCustomer, priorityTier, tasksForRep, type FollowupTask } from './lib/myWork';
import { matchesNameOrPhone } from './lib/salesClientFilters';
import { ALL_KINDS, callKind, kindTabs, whatsappKind } from './lib/taskKinds';
import { ALL_FOLLOWUP_FILTERS, AllFollowups } from './components/work/AllFollowups';
import { matchingObligations, showsWaitingMessages, useResponseBoard, WaitingMessages } from './components/work/WaitingMessages';
import { QualityCorrections, useDutyHeader } from './components/work/WorkNotices';
import { AppointmentsList, TaskLaneList, WORK_PAGE } from './components/work/WorkLists';
import { recordsFirst, WorkTaskCard } from './components/work/WorkTaskCard';
import { lateCount, WORK_LANES, type WorkLane } from './components/work/workRules';
import { workText } from './components/work/workText';
import '@/components/ui/standard/tokens.css';
import './components/work/myWork.css';
import './salesHome.css';

const TaskChatModal = lazy(() => import('./components/TaskChatModal'));

const idOf = (v: unknown): string => String(Array.isArray(v) ? v[0] ?? '' : v ?? '');
/** The URL names My Work keeps (F5): the kind chip and the «كل المتابعات» filters. */
const EXTRAS = ['kind', ...ALL_FOLLOWUP_FILTERS];
const TEAM = 'team';

/**
 * A card has an action the person can press (BW-4): «سجّل النتيجة», a call with a number to dial, or a WhatsApp way in.
 * A call card without a number has only a disabled button, so the main button moves on.
 */
const hasAction = (task: FollowupTask, contactSatisfied: boolean) => recordsFirst(task, contactSatisfied)
  || (task.channel === 'whatsapp' ? Boolean(task.clientId) || Boolean(whatsappUrl(task.phone)) : Boolean(telUrl(task.phone)));

/**
 * My Work («عملي»), the Sales workspace home (L6, "what do I do now"). From the top: the title with today's date, the
 * duty line, search with the manager's team switch and «عميل جديد», then the calls waiting for a result or callback
 * and the customer messages waiting for a reply (the owner's order, 2026-10-13), the quality corrections to read, the
 * four lane counters that open their list (L6.2), and the chosen lane — late work before today's, each card with its
 * one action (L6.1). The first card's action is the screen's one main button (P1.2). The lane, kind, search, team
 * switch and every «كل المتابعات» filter live in the URL, so back brings them back (F5). PARITY.md lists what is kept.
 *
 * `simple`: a field rep's My Work — their own tasks only, no team switch; New client is in Tools.
 */
export default function AppMyWork({ simple = false }: { simple?: boolean } = {}) {
  const models = useAppStore((s) => s.models);
  const records = useAppStore((s) => s.records);
  const users = useAppStore((s) => s.users);
  const currentUserId = useAppStore((s) => s.currentUserId);
  const initialized = useAppStore((s) => s.initialized);
  const language = useStandardLanguage();
  const isAr = language === 'ar';
  const t = workText(language);
  const navigate = useNavigate();
  const location = useLocation();
  const narrow = useNarrowScreen();
  const canOverview = useCanAccessPage('sw_overview');
  // The section's own key (the Sales tab's guard); read only to draw the no-access state (S4), it grants nothing.
  const canOpen = useCanAccessPage('sw_work_queue');
  const accessReady = useAccessStore((s) => s.status === 'ready');
  const { openWhatsApp } = useClientWhatsApp();
  const [taskPopup, setTaskPopup] = useState<string | null>(null);

  const list = useListState('work', { view: 'calls', extras: EXTRAS, pageSize: WORK_PAGE });
  const lane: WorkLane = (WORK_LANES as string[]).includes(list.view) ? (list.view as WorkLane) : 'calls';
  const team = list.filters.includes(TEAM) && canOverview && !simple;
  const search = list.search;
  // A new lane starts on «الكل» (owner, 2026-10-18) and on its first 50.
  const setLane = (next: WorkLane) => { list.setView(next); list.setExtra('kind', ''); };
  const returnTo = `${location.pathname}${list.query}`;

  const [hotLeadMinutes, setHotLeadMinutes] = useState(5);
  const [policyFailures, setPolicyFailures] = useState(0);
  const [policyClosed, setPolicyClosed] = useState(0);
  const loadPolicy = async () => {
    try {
      const policy = await loadSalesPolicy(currentUserId ?? '');
      setHotLeadMinutes(policy.hot_lead_minutes);
      setPolicyFailures(0);
    } catch (error) {
      console.error('[sales policy] could not load the configured response target', error);
      setPolicyFailures((n) => n + 1);
      throw error;
    }
  };
  useEffect(() => {
    let cancelled = false;
    void loadSalesPolicy(currentUserId ?? '').then((policy) => {
      if (!cancelled) { setHotLeadMinutes(policy.hot_lead_minutes); setPolicyFailures(0); }
    }).catch((error) => {
      console.error('[sales policy] could not load the configured response target', error);
      if (!cancelled) setPolicyFailures((n) => n + 1);
    });
    return () => { cancelled = true; };
  }, [currentUserId]);

  const now = useClientListClock();
  const rows = (name: string) => { const m = models.find((model) => model.name === name); return m ? records[m.id] ?? [] : []; };
  const followups = rows('followups');
  const clients = rowsById(rows('clients'));
  const scope = (tasks: FollowupTask[]) => (team ? tasks : tasksForRep(tasks, currentUserId));
  const tasks = useMemo(() => scope(buildFollowupTasks(followups, clients, now)).filter((task) => !isWaitingForCustomer(task)).sort(byPriority(now)), [followups, clients, now, team, currentUserId]); // eslint-disable-line react-hooks/exhaustive-deps
  const waiting = useMemo(() => scope(buildWaitingTasks(followups, clients, now)), [followups, clients, now, team, currentUserId]); // eslint-disable-line react-hooks/exhaustive-deps
  const rawTasks = rowsById(followups);
  // A WhatsApp task opens its follow-up pop-up (owner, 2026-10-18): the context first, then the conversation.
  const openTaskChat = (task: FollowupTask) => setTaskPopup(task.followupId);
  // Same rule as the Clients page: 05…, 9665…, +9665… and Arabic digits all find the client.
  const matchesSearch = (name: unknown, phone: unknown = '') => matchesNameOrPhone(name == null ? null : String(name), phone == null ? null : String(phone), search);

  // The calls section (top): calls to register, missed calls, clients who called about a task.
  const callWork = [...tasks, ...waiting].filter((task) => task.callSlot).sort(byCallSlot);
  const callsShown = callWork.filter((task) => matchesSearch(task.clientName, task.phone));
  const buckets: Record<'calls' | 'whatsapp', FollowupTask[]> = {
    calls: tasks.filter((task) => task.channel === 'call' && !task.callSlot),
    // Replies and due messages keep their priority; waiting messages stay in the same lane, after them.
    whatsapp: [...tasks, ...waiting].filter((task) => task.channel === 'whatsapp' && !task.callSlot),
  };
  const allAppointments = rows('appointments');
  const appointments = allAppointments.filter((r) => (team || idOf(r.data.sales_rep) === currentUserId || clients.get(idOf(r.data.client_id))?.data.client_owner === currentUserId)
    && !['completed', 'cancelled'].includes(String(r.data.appointment_status))).sort((a, b) => String(a.data.appointment_date).localeCompare(String(b.data.appointment_date)));
  const counts: Record<WorkLane, number> = { calls: buckets.calls.length, whatsapp: buckets.whatsapp.length, appointments: appointments.length, all: followups.length };
  const lates: Record<WorkLane, number> = { calls: lateCount(buckets.calls), whatsapp: lateCount(buckets.whatsapp), appointments: 0, all: 0 };

  const kindOf = lane === 'whatsapp' ? whatsappKind : callKind;
  const laneTasks = lane === 'appointments' || lane === 'all' ? [] : buckets[lane].filter((task) => matchesSearch(task.clientName, task.phone));
  const kinds = kindTabs(laneTasks, kindOf);
  // A kind that emptied (its last task done, or the search hides it) falls back to «الكل».
  const requestedKind = list.extras.kind || ALL_KINDS;
  const activeKind = kinds.some((k) => k.key === requestedKind) ? requestedKind : ALL_KINDS;
  const visible = activeKind === ALL_KINDS ? laneTasks : laneTasks.filter((task) => kindOf(task).key === activeKind);
  const visibleAppointments = appointments.filter((r) => {
    const client = clients.get(idOf(r.data.client_id));
    return matchesSearch(r.data.client_name ?? client?.data.client_name, client?.data.phone_number);
  });

  // The loaded count starts over on a new lane, kind, search or scope; a count restored from the URL survives.
  const resetKey = `${lane}|${activeKind}|${search}|${team}|${currentUserId}`;
  const lastReset = useRef(resetKey);
  useEffect(() => {
    if (lastReset.current === resetKey) return;
    lastReset.current = resetKey;
    list.setLimit(WORK_PAGE);
  }, [resetKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const responses = useResponseBoard(team);
  const messages = matchingObligations(responses.board, search);
  const messagesShown = showsWaitingMessages(responses.board, messages.length, responses.failures);

  // P1.2: one main button — the first card on the screen that has an action; «عميل جديد» when there is none.
  const firstActionable = (items: FollowupTask[]) => items.find((task) => hasAction(task, rawTasks.get(task.followupId)?.data.initial_contact_satisfied === true))?.followupId ?? null;
  const callsMain = firstActionable(callsShown);
  const messagesMain = !callsMain && messagesShown && messages.some((o) => o.chat_record_id || o.client_id);
  const laneMain = !callsMain && !messagesMain && (lane === 'calls' || lane === 'whatsapp')
    ? firstActionable(visible.slice(0, Math.max(list.limit, WORK_PAGE)))
    : null;
  const mainTask = callsMain ?? laneMain;

  const appointmentStatus = fieldBySlug(models.find((m) => m.name === 'appointments') ?? null, 'appointment_status');
  const appointmentLabel = (value: string) => {
    const option = appointmentStatus?.options?.find((o) => o.value === value);
    return option ? (isAr ? option.label_ar : option.label_en) || value : value;
  };

  // RV-MW-2: a waiting-messages load failure is not "nothing to do": the screen stays to show its banner.
  const nothing = !followups.length && !allAppointments.length && !(responses.board?.obligations.length) && !responses.failures;
  // UI-MW-2: no follow-ups data is an account condition, not a failure a retry can fix: the no-access state says who
  // gives access (S4), with the old sentence.
  const unavailable = !models.some((m) => m.name === 'followups');
  const status: ScreenStatus = !initialized ? 'loading'
    : unavailable || (accessReady && !canOpen) ? 'no-access'
        : nothing ? (responses.settled ? 'empty' : 'loading')
          : 'ready';
  const openNewClient = () => navigate('/model/clients/new');
  const duty = useDutyHeader(language);
  // P13.S1.2: «عميل جديد» sits in the header row (in the bottom bar on a phone). It is the main button only while no card
  // holds the screen's one main action (P1.2); then it is the row's secondary button. Only with the work shown: the empty
  // state offers it itself, and loading, failure and no access offer nothing.
  const newClient = simple || status !== 'ready' ? undefined : { label: t.newClient, onClick: openNewClient };
  const newClientIsMain = !(mainTask || messagesMain);

  const card = (task: FollowupTask, chat: boolean) => (
    <WorkTaskCard
      key={task.followupId}
      task={task}
      tier={priorityTier(task, now)}
      now={now}
      language={language}
      returnTo={returnTo}
      navigate={navigate}
      onWhatsApp={openWhatsApp}
      onOpenChat={chat ? openTaskChat : undefined}
      hotLeadMinutes={hotLeadMinutes}
      callback={!!rawTasks.get(task.followupId)?.data.missed_call_id}
      contactSatisfied={rawTasks.get(task.followupId)?.data.initial_contact_satisfied === true}
      main={task.followupId === mainTask}
    />
  );
  const callsLate = lateCount(callsShown);
  const today = new Date(now);

  return (
    <div className="my-work sales-home" dir={standardDirection(language)}>
      {/* P13.F1: one header row: the title, today's date, my duty as a tag (on duty and until when; the whole line,
          which duties and the next one, behind the ⓘ) and «عميل جديد». */}
      <PageTop
        title={t.title}
        kind={formatDate(toDateValue(today), today, language)}
        tags={duty ? [duty.tag] : undefined}
        help={duty?.help}
        primary={newClient && newClientIsMain ? newClient : undefined}
        secondaryButton={newClient && !newClientIsMain ? newClient : undefined}
        phone={narrow}
      />
      {policyFailures > 0 && policyFailures !== policyClosed && (
        <FailureBanner message={t.policyFailed} attempt={policyFailures} onRetry={loadPolicy} onClose={() => setPolicyClosed(policyFailures)} />
      )}
      <ScreenState
        status={status}
        loading={{ variant: 'cards', label: t.loading }}
        empty={{
          message: [t.empty, simple ? '' : t.emptyAdd].filter(Boolean).join(' '),
          action: simple ? undefined : { label: t.newClient, icon: <icons.plus />, onClick: openNewClient },
        }}
        failed={{ message: t.failed, onRetry: () => { window.location.reload(); } }}
        noAccess={unavailable ? { message: t.unavailable } : undefined}
      >
        <div className="my-work">
          <div className="my-work-toolbar">
            <div className="my-work-toolbar__search">
              <TextField
                type="search"
                label={t.search}
                placeholder={t.searchPlaceholder}
                value={search}
                onChange={(value) => list.setSearch(value)}
                autoComplete="off"
                suffix={search ? <IconButton label={isAr ? 'مسح البحث' : 'Clear search'} icon={<X />} onClick={() => list.setSearch('')} /> : undefined}
              />
            </div>
            {canOverview && !simple && (
              <FilterChip pressed={team} onChange={(pressed) => list.setFilters(pressed ? [TEAM] : [])}>{t.team}</FilterChip>
            )}
          </div>

          {/* Incoming and missed calls come first (owner, 2026-10-13). */}
          <section className="my-work-section" aria-labelledby="my-work-calls">
            <div className="my-work-section__head">
              <h2 id="my-work-calls"><PhoneIncoming aria-hidden="true" />{t.calls} <Num className="my-work-section__count">{callsShown.length}</Num></h2>
              {callsLate > 0 && <StatusChip tone="danger"><Num>{t.lateCount(callsLate)}</Num></StatusChip>}
            </div>
            {!callsShown.length
              ? <p className="my-work-section__empty">{t.callsEmpty}</p>
              : <ul className="my-work-list">{callsShown.map((task) => card(task, false))}</ul>}
          </section>

          {/* Level Zero: customer messages waiting for a reply. */}
          <WaitingMessages
            language={language}
            board={responses.board}
            failures={responses.failures}
            reload={responses.reload}
            all={team}
            search={search}
            mainFirst={messagesMain}
            onWhatsApp={openWhatsApp}
          />

          {/* Level Zero phase 5: corrections from the employee's own quality reviews. */}
          <QualityCorrections language={language} />

          {/* L6.2: each number is a counter that opens its list. */}
          <section className="my-work-counters" aria-label={t.counters}>
            {WORK_LANES.map((key) => (
              <button
                key={key}
                type="button"
                className="my-work-counter"
                aria-pressed={lane === key}
                aria-controls="my-work-lane"
                onClick={() => setLane(key)}
              >
                <Num className="my-work-counter__number">{counts[key]}</Num>
                <span className="my-work-counter__label">{t.lanes[key]}</span>
                {lates[key] > 0 && <span className="my-work-counter__late"><Num>{t.lateOf(lates[key])}</Num></span>}
              </button>
            ))}
          </section>

          <section id="my-work-lane" className="my-work-section" aria-labelledby="my-work-lane-title">
            <div className="my-work-section__head">
              <h2 id="my-work-lane-title">{t.lanes[lane]}</h2>
            </div>
            {(lane === 'calls' || lane === 'whatsapp') && kinds.length > 2 && (
              <div className="my-work-chips" role="group" aria-label={t.kind}>
                {kinds.map((k) => (
                  <FilterChip
                    key={k.key}
                    pressed={activeKind === k.key}
                    onChange={() => list.setExtra('kind', k.key === ALL_KINDS || activeKind === k.key ? '' : k.key)}
                  >
                    <span>{isAr ? k.ar : k.en}</span>
                    <Num>{k.count}</Num>
                  </FilterChip>
                ))}
              </div>
            )}
            {lane === 'all' ? (
              <AllFollowups
                followups={followups}
                clients={clients}
                users={users}
                now={now}
                search={search}
                extras={list.extras}
                onFilterChange={(name, value) => list.setExtra(name, value)}
                onClearFilters={() => ALL_FOLLOWUP_FILTERS.forEach((name) => list.setExtra(name, ''))}
                language={language}
                navigate={navigate}
                returnTo={returnTo}
                limit={list.limit}
                onLimitChange={list.setLimit}
                resetKey={`${list.resetKey}|${team}`}
              />
            ) : lane === 'appointments' ? (
              <AppointmentsList
                appointments={visibleAppointments}
                clients={clients}
                statusLabel={appointmentLabel}
                now={now}
                language={language}
                onOpen={(id) => navigate(`/model/appointments/${id}`)}
                limit={list.limit}
                onLimitChange={list.setLimit}
                resetKey={`${list.resetKey}|${team}`}
                filtered={search.trim().length > 0}
              />
            ) : (
              <TaskLaneList
                tasks={visible}
                now={now}
                limit={list.limit}
                onLimitChange={list.setLimit}
                language={language}
                emptyText={t.laneEmpty}
                renderCard={(task) => card(task, true)}
              />
            )}
          </section>
        </div>
      </ScreenState>
      {status === 'empty' && <QualityCorrections language={language} />}
      {taskPopup && <Suspense fallback={null}><TaskChatModal taskId={taskPopup} onClose={() => setTaskPopup(null)} /></Suspense>}
    </div>
  );
}
