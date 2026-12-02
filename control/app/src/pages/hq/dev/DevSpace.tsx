// The development space: one workspace at a time, with its business map (the process board), the Wassel map (its
// flows), sources, screens and tickets, and the Claude connection. Everything is read and written through public.hq_dev
// and public.hq_dev_flows (hq.dev.use).
import { useEffect, useRef, useState } from 'react';
import { loadProcess, loadWeek, loadWorkspaces, type DevWorkspace } from '../../../data/dev';
import type { HqSource } from '../../../data/hq';
import { useHqText } from '../../../hqI18n';
import { formatNumber } from '../../../i18n';
import { useCan } from '../access';
import { HqLink, type DevTab, type HqRoute, type Navigate } from '../routes';
import { Denied, Loaded, PageTitle, quietButton, useLoad } from '../ui';
import FlowMap from '../flows/FlowMap';
import FlowPage from '../flows/FlowPage';
import Connect from './Connect';
import Overview from './Overview';
import ProcessList from './ProcessList';
import Screens from './Screens';
import SourcePage from './SourcePage';
import Sources from './Sources';
import TicketPage from './TicketPage';
import Tickets from './Tickets';
import Whiteboard, { WORDS, counted } from './Whiteboard';
import { COUNT, countOf, flowStageWords } from '../flows/flowsUi';
import { StatusChip, formatDate, kindWords, useT } from './devUi';

const TABS: { tab: DevTab; ar: string; en: string }[] = [
  // Owner decision 2026-12-02: the business map and the Wassel map side by side.
  { tab: 'board', ar: 'خريطة الأعمال', en: 'Business map' },
  { tab: 'map', ar: 'خريطة وصل', en: 'Wassel map' },
  { tab: 'list', ar: 'قائمة العمليات', en: 'Process list' },
  { tab: 'sources', ar: 'المصادر', en: 'Sources' },
  { tab: 'screens', ar: 'الشاشات', en: 'Screens' },
  { tab: 'tickets', ar: 'تذاكر التطوير', en: 'Development tickets' },
  { tab: 'connect', ar: 'اتصال Claude', en: 'Claude connection' },
];

export default function DevSpace({ source, route, navigate }: { source: HqSource; route: HqRoute; navigate: Navigate }) {
  const allowed = useCan('hq.dev.use');
  if (!allowed) return <Denied permission="hq.dev.use" />;
  if (route.name === 'devProcess') return <ProcessOnBoard key={route.id} source={source} id={route.id} navigate={navigate} />;
  if (route.name === 'devFlow') return <FlowPage key={route.id} source={source} id={route.id} station={route.station} navigate={navigate} />;
  if (route.name === 'devSource') return <SourcePage key={route.id} source={source} id={route.id} navigate={navigate} />;
  if (route.name === 'devTicket') return <TicketPage key={`${route.id}:${route.targets ?? ''}`} source={source} id={route.id} ws={route.ws} targets={route.targets} navigate={navigate} />;
  if (route.name === 'devOverview') return <Home source={source} tab="board" navigate={navigate} overview />;
  if (route.name !== 'dev') return null;
  return <Home source={source} ws={route.ws} tab={route.tab ?? 'board'} navigate={navigate} />;
}

/** A process link opens its workspace's board, brought to that process. */
function ProcessOnBoard({ source, id, navigate }: { source: HqSource; id: string; navigate: Navigate }) {
  const [state, reload] = useLoad(() => loadProcess(source, id), [source, id]);
  return <Loaded state={state} onRetry={reload}>{(process) => <Home source={source} ws={process.workspace} tab="board" navigate={navigate} focus={process.id} />}</Loaded>;
}

function Home({ source, ws, tab, navigate, focus, overview }: { source: HqSource; ws?: string; tab: DevTab; navigate: Navigate; focus?: string; overview?: boolean }) {
  const T = useT();
  const { language } = useHqText();
  const [state, reload, , refresh] = useLoad(() => loadWorkspaces(source), [source]);
  return (
    <>
      <PageTitle
        title={T('مساحة التطوير', 'Development space')}
        hint={tab === 'board' && !overview ? undefined : T('لكل مساحة عمل: المصادر، وخريطة الأعمال (العمليات وخطواتها)، وخريطة وصل (التدفقات ومحطاتها)، وشاشات التطبيق التي تخدم كل خطوة، وتذاكر التطوير.', 'For each workspace: the sources, the business map (processes and their steps), the Wassel map (flows and their stations), the app screens each step uses, and the development tickets.')}
        actions={<button type="button" className={quietButton} onClick={reload}>{T('تحديث', 'Refresh')}</button>}
      />
      <Loaded state={state} onRetry={reload}>{(spaces) => {
        const current = spaces.find((space) => space.key === ws) ?? spaces.find((space) => space.processes > 0) ?? spaces[0]!;
        if (overview) return (
          <div className="mt-6 space-y-5">
            <WorkspacePicker spaces={spaces} tab="list" navigate={navigate} />
            <Overview source={source} navigate={navigate} />
          </div>
        );
        return (
          <div className={tab === 'board' ? 'mt-3 space-y-3' : 'mt-6 space-y-5'}>
            <WorkspacePicker spaces={spaces} current={current} tab={tab} navigate={navigate} />
            {/* On the board the numbers and the week stay one click away, so the board is the page. */}
            {tab === 'board' ? (
              <details className="rounded-xl border border-brand-earth/15 bg-white px-3">
                <summary className="min-h-10 cursor-pointer py-2 text-sm font-bold text-brand-earth">{T('الأرقام وهذا الأسبوع', 'Numbers and this week')}</summary>
                <div className="space-y-3 pb-3"><Progress space={current} /><Week key={`week-${current.key}`} source={source} space={current} navigate={navigate} /></div>
              </details>
            ) : (
              <>
                <Progress space={current} />
                <Week key={`week-${current.key}`} source={source} space={current} navigate={navigate} />
              </>
            )}
            <nav aria-label={T('أقسام مساحة التطوير', 'Development space sections')} className="border-b border-brand-earth/15">
              <ul className="flex flex-wrap gap-x-1">
                {TABS.map((item) => (
                  <li key={item.tab}>
                    <HqLink
                      to={{ name: 'dev', ws: current.key, tab: item.tab }}
                      navigate={navigate}
                      className={`inline-flex min-h-11 items-center border-b-2 px-3 text-base font-bold focus-visible:outline-2 focus-visible:outline-brand-earth ${item.tab === tab ? 'border-brand-earth text-brand-shade' : 'border-transparent text-brand-earth'}`}
                    >
                      <span aria-current={item.tab === tab ? 'page' : undefined}>{T(item.ar, item.en)}</span>
                      {item.tab === 'tickets' && current.openTickets > 0 && <span className="ms-1 text-sm">({formatNumber(current.openTickets, language)})</span>}
                      {item.tab === 'screens' && current.unlinkedScreens > 0 && <span className="ms-1 text-sm">({formatNumber(current.unlinkedScreens, language)} {T('بلا خطوة', 'unlinked')})</span>}
                    </HqLink>
                  </li>
                ))}
              </ul>
            </nav>
            {tab === 'board' && <Whiteboard key={current.key} source={source} workspace={current} navigate={navigate} focus={focus} onChanged={refresh} />}
            {tab === 'map' && <FlowMap key={current.key} source={source} workspace={current} navigate={navigate} />}
            {tab === 'list' && <ProcessList key={current.key} source={source} workspace={current} navigate={navigate} />}
            {tab === 'sources' && <Sources key={current.key} source={source} workspace={current} navigate={navigate} />}
            {tab === 'screens' && <Screens key={current.key} source={source} workspace={current} navigate={navigate} />}
            {tab === 'tickets' && <Tickets key={current.key} source={source} workspace={current} navigate={navigate} />}
            {tab === 'connect' && <Connect source={source} />}
          </div>
        );
      }}</Loaded>
    </>
  );
}

/**
 * The workspace: one button naming the one shown, opening a short list of all of them right under it (owner,
 * 2026-11-30: no row of a button per workspace). Escape, a click outside or a choice closes it.
 */
function WorkspacePicker({ spaces, current, tab, navigate }: { spaces: DevWorkspace[]; current?: DevWorkspace; tab: DevTab; navigate: Navigate }) {
  const T = useT();
  const { language } = useHqText();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement | null>(null);
  const button = useRef<HTMLButtonElement | null>(null);
  const firstItem = useRef<HTMLAnchorElement | null>(null);
  const name = (space: DevWorkspace) => (language === 'ar' ? space.nameAr : space.nameEn);
  const processes = (count: number) => counted(count, language, ...WORDS.processes);
  const total = spaces.reduce((sum, space) => sum + space.processes, 0);
  useEffect(() => {
    if (!open) return;
    firstItem.current?.focus();
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') { setOpen(false); button.current?.focus(); } };
    const outside = (event: MouseEvent) => { if (box.current && !box.current.contains(event.target as Node)) setOpen(false); };
    window.addEventListener('keydown', key);
    document.addEventListener('mousedown', outside);
    return () => { window.removeEventListener('keydown', key); document.removeEventListener('mousedown', outside); };
  }, [open]);
  const choose = (to: HqRoute) => { setOpen(false); navigate(to); };
  const itemClass = (chosen: boolean) => `flex min-h-11 items-center justify-between gap-3 rounded-lg px-3 text-base focus-visible:outline-2 focus-visible:outline-brand-earth ${chosen ? 'bg-brand-sand font-bold text-brand-shade' : 'text-brand-earth hover:bg-brand-cream'}`;
  return (
    <div ref={box} className="relative inline-block">
      <button ref={button} type="button" aria-expanded={open} aria-controls="dev-workspace-list" onClick={() => setOpen(!open)}
        className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-brand-earth/30 bg-white px-4 text-base text-brand-earth focus-visible:outline-2 focus-visible:outline-brand-earth">
        <span className="text-sm">{T('مساحة العمل:', 'Workspace:')}</span>
        <span className="font-bold text-brand-shade">{current ? name(current) : T('كل المساحات', 'All workspaces')}</span>
        {(current ? current.processes : total) > 0 && <span className="text-sm">({processes(current ? current.processes : total)})</span>}
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" className={open ? 'rotate-180' : undefined}><path d="m6 9 6 6 6-6" /></svg>
      </button>
      {open && (
        <div id="dev-workspace-list" className="absolute start-0 top-full z-20 mt-1 max-h-[70vh] w-72 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-xl border border-brand-earth/15 bg-white p-1.5 shadow-lg">
          <ul aria-label={T('مساحات العمل', 'Workspaces')}>
            {/* Every workspace in numbers: processes per stage and per status. */}
            <li>
              <HqLink to={{ name: 'devOverview' }} navigate={choose} current={!current} linkRef={(node) => { firstItem.current = node; }} className={itemClass(!current)}>
                <span>{T('كل المساحات', 'All workspaces')}</span>
                {total > 0 && <span className="text-sm font-medium">{processes(total)}</span>}
              </HqLink>
            </li>
            {spaces.map((space) => {
              const chosen = space.key === current?.key;
              return (
                <li key={space.key}>
                  <HqLink to={{ name: 'dev', ws: space.key, tab }} navigate={choose} current={chosen} className={itemClass(chosen)}>
                    <span>{name(space)}</span>
                    {space.processes > 0 && <span className="text-sm font-medium">{processes(space.processes)}</span>}
                  </HqLink>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

/** The workspace's progress: its processes by status, as shown at the Thursday demo. */
function Progress({ space }: { space: DevWorkspace }) {
  const T = useT();
  const { language } = useHqText();
  const n = (value: number) => formatNumber(value, language);
  const items: [string, number, string][] = [
    [T('العمليات', 'Processes'), space.processes, ''],
    [T('أكّدها مشغّل حقيقي', 'Confirmed by an operator'), space.confirmed, ''],
    [T('غير صالحة للاستخدام', 'Not usable'), space.status.not_usable, 'text-[#8E2F22]'],
    [T('تعمل', 'Works'), space.status.works, 'text-[#2F5634]'],
    [T('مُثبتة', 'Proven'), space.status.proven, 'text-[#2F5634]'],
    [T('لم تُقيَّم', 'Not rated'), space.status.unrated, ''],
    [T('المصادر', 'Sources'), space.sources, ''],
  ];
  return (
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
      {items.map(([label, value, tone]) => (
        <div key={label} className="rounded-xl border border-brand-earth/15 bg-white px-3 py-2">
          <dt className="text-sm text-brand-earth">{label}</dt>
          <dd className={`text-xl font-bold leading-8 ${tone}`}>{n(value)}</dd>
        </div>
      ))}
    </dl>
  );
}

/** What moved this week in the workspace: the Thursday demo's list. */
function Week({ source, space, navigate }: { source: HqSource; space: DevWorkspace; navigate: Navigate }) {
  const T = useT();
  const { language } = useHqText();
  const [state, reload] = useLoad(() => loadWeek(source, space.key), [source, space.key]);
  const n = (value: number) => formatNumber(value, language);
  return (
    <details className="rounded-2xl border border-brand-earth/20 bg-white p-4">
      <summary className="min-h-11 cursor-pointer py-2 text-lg font-bold">
        {T('هذا الأسبوع', 'This week')}
        {state.kind === 'ready' && (
          <span className="ms-2 text-base font-medium text-brand-earth">
            {T(`${n(state.data.ticketsDone.length)} أُنجزت · ${weekProcesses(state.data.processChanges.length)} · ${weekFlows(state.data.flowChanges?.length ?? 0)} · ${n(state.data.newSources.length)} مصادر جديدة`,
              `${n(state.data.ticketsDone.length)} done · ${n(state.data.processChanges.length)} processes changed · ${n(state.data.flowChanges?.length ?? 0)} flows moved · ${n(state.data.newSources.length)} new sources`)}
          </span>
        )}
      </summary>
      <Loaded state={state} onRetry={reload}>{(week) => (
        <div className="mt-3 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <div>
            <h3 className="mb-2 text-base font-bold">{T(`تذاكر أُنجزت (${n(week.ticketsDone.length)})`, `Tickets done (${n(week.ticketsDone.length)})`)}</h3>
            <p className="mb-2 text-sm text-brand-earth">{T(`مفتوحة ${n(week.ticketCounts.open)} · قيد البناء ${n(week.ticketCounts.building)} · قيد التحقق ${n(week.ticketCounts.checking)}`, `Open ${n(week.ticketCounts.open)} · being built ${n(week.ticketCounts.building)} · being checked ${n(week.ticketCounts.checking)}`)}</p>
            <ul className="space-y-2">
              {week.ticketsDone.map((ticket) => (
                <li key={ticket.id}>
                  <HqLink to={{ name: 'devTicket', id: ticket.id }} navigate={navigate} className="font-bold underline-offset-4 hover:underline">#{n(ticket.number)} {ticket.title}</HqLink>
                  {ticket.checkText && <p className="text-sm leading-6 text-brand-earth" dir="auto">{T('طريقة التحقق: ', 'How it was checked: ')}{ticket.checkText}</p>}
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="mb-2 text-base font-bold">{T(`عمليات تغيّرت (${n(week.processChanges.length)})`, `Processes changed (${n(week.processChanges.length)})`)}</h3>
            <ul className="space-y-2">
              {week.processChanges.map((change) => (
                <li key={change.id} className="flex flex-wrap items-center gap-2">
                  <HqLink to={{ name: 'devProcess', id: change.id }} navigate={navigate} className="font-bold underline-offset-4 hover:underline">{change.title}</HqLink>
                  <StatusChip status={change.status} />
                  <span className="text-sm text-brand-earth">{change.new ? T('جديد · ', 'new · ') : ''}{change.confirmed ? T('مؤكد · ', 'confirmed · ') : ''}{formatDate(change.at, language)}</span>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="mb-2 text-base font-bold">{T(`تدفقات تحرّكت (${n(week.flowChanges?.length ?? 0)})`, `Flows that moved (${n(week.flowChanges?.length ?? 0)})`)}</h3>
            <ul className="space-y-2">
              {(week.flowChanges ?? []).map((flow) => (
                <li key={flow.id} className="flex flex-wrap items-center gap-2">
                  <HqLink to={{ name: 'devFlow', id: flow.id }} navigate={navigate} className="font-bold underline-offset-4 hover:underline">{flow.title}</HqLink>
                  <span className="text-sm text-brand-earth">{flow.new ? T('جديد · ', 'new · ') : ''}{T(...flowStageWords[flow.stage])} · {formatDate(flow.at, language)}</span>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="mb-2 text-base font-bold">{T(`مصادر جديدة (${n(week.newSources.length)})`, `New sources (${n(week.newSources.length)})`)}</h3>
            <ul className="space-y-2">
              {week.newSources.map((item) => (
                <li key={item.id}>
                  <HqLink to={{ name: 'devSource', id: item.id }} navigate={navigate} className="font-bold underline-offset-4 hover:underline">{item.title}</HqLink>
                  <span className="ms-2 text-sm text-brand-earth">{T(...kindWords[item.kind])}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}</Loaded>
    </details>
  );
}

/** The week line's Arabic counts, verb first so the verb never has to agree with a number (review O-2). */
function weekProcesses(count: number) {
  return count === 0 ? 'لم تتغيّر عملية' : `تغيّرت ${countOf(count, 'ar', ...COUNT.processes)}`;
}
function weekFlows(count: number) {
  if (count === 0) return 'لم يتحرك تدفق';
  if (count <= 2) return `تحرّك ${countOf(count, 'ar', ...COUNT.flows)}`;
  return `تحرّكت ${countOf(count, 'ar', ...COUNT.flows)}`;
}
