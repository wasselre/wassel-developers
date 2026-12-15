import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { AlertTriangle, BellRing, Building2, CalendarX, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, Circle, ClipboardCheck, FileWarning, Hourglass, ImageIcon, Megaphone, Play, Send, UserX } from 'lucide-react';
import { useAccessStore, useHas } from '@/lib/access/useAccess';
import { openTask, publicationState, type Account } from '@/lib/marketingOS/app';
import type { CostReport } from '@/lib/campaignResults/client';
import { periodEndingToday } from '@/lib/campaignResults/format';
import { riyadhDay } from '@/lib/deals/deals';
import { useSignedThumb } from '@/lib/files/signedViewUrlBatch';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { StatusChip, type StatusTone } from '@/components/ui/standard/Chips';
import { formatDate, formatFull } from '@/components/ui/standard/dates';
import { DevicePreview } from '@/components/ui/standard/DevicePreview';
import { EmptyLine } from '@/components/ui/standard/EmptyLine';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { HelpButton } from '@/components/ui/standard/HelpButton';
import { KeyFigures, withOpen, type KeyFigureItem } from '@/components/ui/standard/KeyFigure';
import { isPlatformKey } from '@/components/ui/standard/PlatformMark';
import { PostPreview } from '@/components/ui/standard/PostPreview';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { LoadingShapes } from '@/components/ui/standard/States';
import { AgentLogCard } from '../home/AgentLog';
import { ApprovalsCard } from '../home/Approvals';
import { OpportunitiesCard } from '../home/Opportunities';
import { ReturnedCard } from '../home/Returned';
import { MarketingPageHead } from '../MarketingPageHead';
import { useAssetUrls } from '../lib/assetUrls';
import { displayNumber } from '../lib/displayNumber';
import { accountName } from '../social/accountName';
import { platformName } from '../social/SocialPage';
import { useStudioAccount } from '../studio/pieces/studioAccount';
import { useStudio, Status } from '../StudioWorkspace';
import { explain, type Attention, type ProjectSummary, type Readiness } from './api';
import { useCanOpen, useWorkspace } from './context';
import { ExampleDesign } from './ExampleDesign';
import { hasDesign, homePosts, openingPost, postsToShow, previewShape, undated, weekCounts, type HomePost, type HomePostKind } from './homePosts';
import { landingTab, tabDestination } from './nav';
import { resultsByProject, type ProjectResult } from './results';
import './home.css';

const n = (_ar: boolean, v: unknown) => displayNumber(v);

type Group = 'urgent' | 'check' | 'team';
interface Waiting {
  key: string; group: Group; icon: ReactNode; count: number; to: string; mine: boolean; who?: string;
  title: string;
  /** What it means or what happens if it is left: always on the page (P13.S7.4). */
  note?: string;
  /** The button says what you do there (W1). */
  action: string;
  /** What is waiting, by name; the row names one, or one and how many more. */
  names: (string | null | undefined)[];
}
/** Rows shown before «عرض المزيد», on a computer and on a phone; the urgent ones always show. */
const ROWS = 7, PHONE_ROWS = 5;
/** Projects shown before «عرض الكل». */
const PROJECTS = 5;

/** Where a setup step opens, and its words in Arabic and English. */
type SetupStep = [to: string, ar: string, en: string];

/** A link drawn as the standard button. */
function ButtonLink({ to, children, label, tone = 'secondary' }: { to: string; children: ReactNode; label?: string; tone?: 'secondary' | 'quiet' }) {
  return <Link className={`standard-button standard-button--${tone}`} to={to} aria-label={label}>{children}</Link>;
}
function MoreButton({ count, onClick }: { count: number; onClick: () => void }) {
  const { text, ar } = useStudio();
  return <div className="mw-home__more"><Button tone="quiet" onClick={onClick}>{text('عرض المزيد', 'Show more')} ({n(ar, count)})</Button></div>;
}
function Card({ id, title, help, action, children }: { id: string; title: string; help?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="mw-home-card" aria-labelledby={id}>
      <div className="mw-home-card__head">
        <div className="mw-home-card__title"><h2 id={id}>{title}</h2>{help && <HelpButton topic={title}>{help}</HelpButton>}</div>
        {action}
      </div>
      {children}
    </section>
  );
}

/**
 * /m: what is going on and what to do about it. Four figures that open their page, what is waiting on this person, this
 * week's posts as they will look, every project's journey, and what works for the company today.
 */
export function HomePage() {
  const s = useStudio();
  const w = useWorkspace();
  const canOpen = useCanOpen();
  const navigate = useNavigate();
  const narrow = useNarrowScreen();
  const me = useAccessStore((x) => x.me);
  const accessReady = useAccessStore((x) => x.status) === 'ready';
  const canHome = useHas('marketing', 'overview.view');
  const canFacts = useHas('marketing', 'facts.view');
  const canApproveFacts = useHas('marketing', 'facts.approve');
  const canRecheck = useHas('marketing', 'content.recheck');
  const canAssign = useHas('marketing', 'content.assign');
  const canSchedule = useHas('marketing', 'publishing.schedule');
  const canManageAds = useHas('marketing', 'campaigns.manage');
  const canReport = useHas('marketing', 'campaigns.cost_report');
  const canBrand = useHas('marketing', 'studio.brand');
  const canPlan = useHas('marketing', 'content.plan');
  const [attention, setAttention] = useState<Attention | null>(null);
  const [readiness, setReadiness] = useState<Readiness | null>(null);
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [report, setReport] = useState<CostReport | null>(null);
  const [error, setError] = useState<{ body: string; attempt: number } | null>(null);
  const [more, setMore] = useState(false);

  const read = useRef(0);
  /** Reads what is waiting; a later read wins over an earlier one. Resolves to whether it worked. */
  const load = useCallback(async () => {
    const ticket = ++read.current;
    try {
      const [a, r, p] = await Promise.all([w.api.view<Attention>('attention'), w.api.view<Readiness>('readiness'),
        canFacts ? w.api.view<{ projects: ProjectSummary[] }>('projects').then((x) => x.projects) : Promise.resolve(null)]);
      if (ticket === read.current) { setAttention(a); setReadiness(r); setProjects(p); setError(null); }
      return true;
    } catch (e) {
      console.error('[marketing] home', e);
      if (ticket === read.current) setError((was) => ({ body: explain(e, s.ar), attempt: (was?.attempt ?? 0) + 1 }));
      return false;
    }
  }, [w.api, canFacts, s.ar]);
  useEffect(() => {
    if (!canHome) return undefined;
    void load();
    return () => { read.current += 1; };
  }, [load, canHome, s.data]);
  // What each project's campaigns brought over 90 days, for the journeys' last step.
  const period = useMemo(() => periodEndingToday(90, riyadhDay(new Date())), []);
  useEffect(() => {
    if (!canHome || !canReport) return undefined;
    let active = true;
    w.costReport.report(period.from, period.to, 'last')
      .then((r) => { if (active) setReport(r); })
      .catch((e) => console.error('[marketing] home results', e)); // the step then says where to look, never a zero
    return () => { active = false; };
  }, [w.costReport, period, canHome, canReport]);

  // Direct entry follows the same permitted destination as the tab itself.
  if (accessReady && !canHome) {
    const tab = landingTab(me);
    if (tab) return <Navigate to={tabDestination(tab, me)} replace />;
    return <div className="mw-page"><div className="app-empty" role="status">
      <h1>{s.text('لا قسم متاحًا', 'No section available')}</h1>
      <p>{s.text('لا تسمح صلاحيات حسابك بفتح أي قسم في التسويق. اطلب من مسؤول مساحة العمل منحك القسم الذي تحتاجه.', 'Your account cannot open any marketing section. Ask your workspace administrator for the section you need.')}</p>
    </div></div>;
  }
  const { data, ar, text, userId } = s;
  const inScope = (projectId: string | null) => !s.project || projectId === s.project;
  const content = data.content.filter((c) => inScope(c.project_id));
  const mine = content.filter((c) => openTask(c, data.tasks)?.assignee_user_id === userId);
  const unowned = content.filter((c) => { const t = openTask(c, data.tasks); return t && !t.assignee_user_id; });
  const attentionPosts = data.publications.filter((p) => {
    const c = data.content.find((x) => x.id === p.content_id);
    return c && inScope(c.project_id) && publicationState(p, data.execution.find((e) => e.publication_id === p.id)) === 'attention';
  });
  const stale = (attention?.stale ?? []).filter((x) => inScope(x.project_id));
  const booked = stale.filter((x) => (x.booked?.posts.length ?? 0) > 0);
  const inAds = stale.filter((x) => (x.booked?.ads.length ?? 0) > 0);
  const loose = stale.filter((x) => !x.booked?.posts.length && !x.booked?.ads.length);
  const unchecked = content.filter((c) => c.data.app_approval && !openTask(c, data.tasks) && w.freshness[c.id]?.state === 'unchecked');
  const notices = attention?.notices ?? [];
  const noticeRules = new Set(notices.map((x) => x.rule_id));
  const factsChanged = (attention?.facts_changed ?? []).filter((x) => inScope(x.id));
  // One project: its page; several: the list, where each shows its own count.
  const projectLink = (ids: (string | null)[]) => { const one = [...new Set(ids)]; return one.length === 1 && one[0] ? `/m/projects/${one[0]}` : '/m/projects'; };
  const contentLink = (items: { id: string; project_id: string | null }[]) => (items.length === 1 ? `/m/content/${items[0]!.id}` : projectLink(items.map((x) => x.project_id)));
  const waiting: Waiting[] = ([
    { key: 'booked', group: 'urgent', icon: <CalendarX aria-hidden />, count: booked.length, to: contentLink(booked), mine: canSchedule, names: booked.map((x) => x.title),
      title: text('منشورات مجدولة بحقائق قديمة', 'Scheduled posts with old facts'), note: text('ستُنشر كما هي ما لم تُلغَ', 'They go out as they are unless cancelled'), action: text('راجعها', 'Check posts'),
      who: text('يلغيها من يملك صلاحية الجدولة', 'Someone who can schedule posts cancels them') },
    { key: 'ads', group: 'urgent', icon: <Megaphone aria-hidden />, count: inAds.length, to: s.href('/m/campaigns'), mine: canManageAds, names: inAds.map((x) => x.title),
      title: text('تصاميم إعلانات بحقائق قديمة', 'Ad designs with old facts'), note: text('في إعلانات تعمل الآن', 'In ads running now'), action: text('افتح الحملات', 'See campaigns'),
      who: text('يوقفها مدير الحملات', 'A campaign manager pauses them') },
    { key: 'stale', group: 'urgent', icon: <FileWarning aria-hidden />, count: loose.length, to: contentLink(loose), mine: canRecheck, names: loose.map((x) => x.title),
      title: text('أعمال معتمدة تغيّرت حقائقها', 'Approved work with changed facts'), note: text('لا تُجدول ولا تدخل إعلانًا جديدًا حتى التحقق منها', 'No scheduling or new ads until rechecked'), action: text('تحقق منها', 'Recheck'),
      who: text('يتحقق منها من يملك صلاحية التحقق من الأعمال', 'Someone allowed to recheck work checks it') },
    { key: 'posts', group: 'urgent', icon: <Send aria-hidden />, count: attentionPosts.length, to: s.href('/m/publishing'), mine: canSchedule, names: attentionPosts.map((p) => data.content.find((c) => c.id === p.content_id)?.title),
      title: text('منشورات تحتاج انتباهًا', 'Posts that need attention'), action: text('افتح النشر', 'See posts'), who: text('يتابعها من يملك صلاحية الجدولة', 'Someone who can schedule posts follows them up') },
    { key: 'unchecked', group: 'check', icon: <FileWarning aria-hidden />, count: unchecked.length, to: contentLink(unchecked), mine: canRecheck, names: unchecked.map((x) => x.title),
      title: text('أعمال اعتُمدت قبل حفظ الحقائق', 'Approved before facts were kept'), note: text('طابق كل عمل مرة واحدة بحقائق اليوم', 'Check each once against today’s facts'), action: text('طابقها', 'Check facts'),
      who: text('يطابقها من يملك صلاحية التحقق من الأعمال', 'Someone allowed to recheck work checks them') },
    { key: 'facts', group: 'check', icon: <AlertTriangle aria-hidden />, count: factsChanged.length, to: projectLink(factsChanged.map((x) => x.id)), mine: canApproveFacts, names: factsChanged.map((x) => x.name),
      title: text('مشاريع تغيّر مخزونها', 'Projects whose inventory moved'), note: text('ابتعد عن الحقائق المعتمدة', 'Away from the approved facts'), action: text('راجع الحقائق', 'Review facts'),
      who: text('يعتمد الحقائق الجديدة مدير التسويق', 'A marketing manager approves the new facts') },
    { key: 'meta', group: 'check', icon: <Hourglass aria-hidden />, count: attention?.meta_changes?.length ?? 0, to: s.href('/m/campaigns'), mine: canManageAds, names: (attention?.meta_changes ?? []).map((x) => x.name),
      title: text('تغييرات في ميتا تنتظر التأكيد', 'Meta changes to confirm'), note: text('لا يُرسل غيرها لنفس الإعلان', 'Nothing else is sent to those ads'), action: text('افتح الحملات', 'See campaigns'),
      who: text('يفحصها مدير الحملات', 'A campaign manager checks them') },
    { key: 'mine', group: 'team', icon: <ClipboardCheck aria-hidden />, count: mine.length, to: s.href('/m/my-work'), mine: true, names: mine.map((x) => x.title),
      title: text('خطوات مسندة إليك', 'Steps assigned to you'), note: text('كتابة أو تصميم أو مراجعة', 'Writing, design or review'), action: text('افتح أعمالي', 'My work') },
    { key: 'unowned', group: 'team', icon: <UserX aria-hidden />, count: unowned.length, to: s.href('/m/content'), mine: canAssign, names: unowned.map((x) => x.title),
      title: text('خطوات لا يملكها أحد', 'Steps nobody owns'), note: text('لن يراها أحد في أعماله حتى تُسند', 'Nobody sees them in their work until assigned'), action: text('أسندها', 'Assign'),
      who: text('يسندها من يملك صلاحية الإسناد', 'Someone who can assign work assigns them') },
    { key: 'notices', group: 'team', icon: <BellRing aria-hidden />, count: notices.length, to: noticeRules.size === 1 ? s.href(`/m/rules/${notices[0]!.rule_id}`) : s.href('/m/rules'), mine: true, names: notices.map((x) => x.rule),
      title: text('تنبيهات القواعد', 'Rule notices'), note: text('وصلتك في آخر 7 أيام', 'Sent to you in the last 7 days'), action: text('افتح القواعد', 'See rules') },
  ] satisfies Waiting[]).filter((x) => x.count > 0);
  const forMe = waiting.filter((x) => x.mine);
  const others = waiting.filter((x) => !x.mine);
  const visible = more ? forMe : forMe.filter((x, i) => x.group === 'urgent' || i < (narrow ? PHONE_ROWS : ROWS));
  const groups: [Group, string][] = [['urgent', text('عاجل', 'Urgent')], ['check', text('للمراجعة', 'To check')], ['team', text('عمل الفريق', 'Your team’s work')]];
  const shown = s.project ? data.projects.filter((p) => p.id === s.project) : data.projects;
  const results = report ? resultsByProject(report, (id) => data.campaigns.find((c) => c.id === id)?.project_id ?? null) : null;

  const today = riyadhDay(new Date());
  const posts = homePosts(data, inScope);
  const week = weekCounts(posts, today);
  const held = text(`${n(true, week.attention)} يحتاج انتباهًا`, `${week.attention} ${week.attention === 1 ? 'needs' : 'need'} attention`);
  const left = text(`${n(true, week.goingOut)} للنشر`, `${week.goingOut} to go out`);
  const counts = results?.filter((r) => !s.project || r.project_id === s.project);
  const total = (pick: (r: ProjectResult) => number | null) => counts?.reduce((t, r) => t + (pick(r) ?? 0), 0);
  /** A box opens its page when the role may; otherwise it is a plain box. */
  const box = (to: string, label: string, item: Parameters<typeof withOpen>[0]): KeyFigureItem =>
    withOpen(item, canOpen(to) ? { onOpen: () => navigate(s.href(to)), href: s.href(to), openLabel: label } : null);
  const toCalendar = text('افتح التقويم', 'Open the calendar');
  const figures: KeyFigureItem[] = [
    box('/m/calendar', toCalendar, { key: 'week', label: text('منشورات الأسبوع', 'Posts this week'), value: week.total,
      // The count is the strip's own (P13.S2.2); a phone's box has room for the one part that matters most.
      hint: !week.attention ? left : narrow ? held : `${left} · ${held}` }),
    box('/m/calendar', toCalendar, { key: 'undated', label: text('بلا موعد بعد', 'No date yet'), value: undated(data, inScope).length, hint: text('غير مخططة', 'Not planned') }),
    box('/m/content', text('افتح الطلبات', 'Open requests'), { key: 'open', label: text('قيد العمل', 'In progress'), value: content.filter((c) => openTask(c, data.tasks)).length, hint: text('خطوات مفتوحة', 'Open steps') }),
    ...(canReport ? [box('/m/results', text('افتح النتائج', 'Open results'), { key: 'signed', label: text('حجوزات موقّعة', 'Signed reservations'), value: total((r) => r.signed),
      hint: counts ? text(`وصل ${n(true, total((r) => r.arrivals))} · 90 يومًا`, `${total((r) => r.arrivals)} arrived · 90 days`) : text('آخر 90 يومًا', 'Last 90 days') })] : []),
  ];

  const Forward = ar ? ChevronLeft : ChevronRight;
  // What is left to set up, as today: several steps lead the page, a last one stays beside what it completes.
  const steps: SetupStep[] = !readiness ? [] : [
    (!readiness.brand?.name || !readiness.brand.logo) && canBrand ? ['/m/studio/brand', 'أكمل هوية الشركة: الاسم والشعار والألوان', 'Finish the brand: name, logo and colours'] : null,
    readiness.projects.approved === 0 && canApproveFacts ? ['/m/projects', 'راجع حقائق مشروع واعتمدها: الأسعار والمساحات والوحدات التي يذكرها التسويق', 'Check and approve a project’s facts: the prices, areas and units marketing quotes'] : null,
    data.content.length === 0 && canPlan ? ['/m/content', 'اطلب أول تصميم أو منشور', 'Request the first design or post'] : null,
    !data.content.some((c) => c.target_publish_at) && canPlan ? ['/m/calendar', 'خطّط مواعيده في التقويم، دون ربط أي حساب', 'Plan its dates on the calendar, without connecting any account'] : null,
  ].filter((x): x is SetupStep => x !== null);
  const named = (x: Waiting) => {
    const names = x.names.filter((name): name is string => Boolean(name));
    if (!names.length) return null;
    const rest = x.count - 1;
    return <><bdi>{names[0]}</bdi>{rest > 0 && text(` و${n(true, rest)} غيره`, ` and ${rest} more`)}</>;
  };
  const row = (x: Waiting) => {
    const name = named(x), action = x.mine ? x.action : text('افتح', 'Open'), open = canOpen(x.to);
    const body = (
      <>
        {x.icon}
        <span className="mw-need__text">
          <span className="mw-need__title">{x.title}{'\u00a0'}<span className="mw-need__count"><bdi>{n(ar, x.count)}</bdi></span></span>
          {(name || x.note) && <span className="mw-need__note">{name}{name && x.note && ' · '}{x.note}</span>}
          {!x.mine && x.who && <span className="mw-need__note">{x.who}</span>}
        </span>
        {open && (narrow ? <Forward aria-hidden /> : <ButtonLink to={x.to} label={`${action}: ${x.title}`}>{action}</ButtonLink>)}
      </>
    );
    // On a phone the whole row opens it (P13.S9.4), so its words keep the room a button would take.
    return <li key={x.key}>{open && narrow ? <Link className="mw-need__row" to={x.to}>{body}</Link> : <div className="mw-need__row">{body}</div>}</li>;
  };
  const start = steps.length > 1 && <Card id="mw-start" title={text('ابدأ من هنا', 'Start here')}><SetupSteps steps={steps} /></Card>;
  // With projects but no post planned, the setup steps stand under the posts card, beside the projects, so both sides end together (P13).
  const startBeside = !narrow && shown.length > 0 && postsToShow(posts, today).posts.length === 0;
  return (
    <div className="mw-page mw-home">
      {/* The same form as on Requests, opened by its address. */}
      <MarketingPageHead title={text('الرئيسية', 'Home')}
        primary={canPlan && canOpen('/m/content') ? { label: text('محتوى جديد', 'New content'), onClick: () => navigate(s.href('/m/content?new=content')) } : undefined} />
      <KeyFigures label={text('أرقام التسويق', 'Marketing figures')} items={figures} />
      <div className="mw-home__cols">
        <div className="mw-home__col">
          <Card id="mw-waiting" title={text('ما ينتظرك', 'What needs you')}>
            {error ? (
              // A failed check never reads as "nothing is waiting".
              <FailureBanner placement="in-place" attempt={error.attempt} message={`${text('تعذّر التحقق مما ينتظرك: ', 'What needs you could not be checked: ')}${error.body}`}
                onRetry={async () => { if (!await load()) throw new Error('marketing_home_read_refused'); }} />
            ) : attention === null ? (
              <LoadingShapes variant="list" label={text('جارٍ التحقق مما ينتظرك', 'Checking what needs you')} />
            ) : (
              <>
                {forMe.length === 0 && <p className="mw-home__calm"><CheckCircle2 aria-hidden /> {text('لا شيء ينتظرك الآن.', 'Nothing is waiting on you right now.')}</p>}
                {groups.map(([group, label]) => {
                  const rows = visible.filter((x) => x.group === group);
                  return rows.length > 0 && (
                    <div key={group}>
                      <h3 className="mw-need__group" id={`mw-need-${group}`}>{label}</h3>
                      <ul className={`mw-need mw-need--${group}`} aria-labelledby={`mw-need-${group}`}>{rows.map(row)}</ul>
                    </div>
                  );
                })}
                {visible.length < forMe.length && <MoreButton count={forMe.length - visible.length} onClick={() => setMore(true)} />}
                {others.length > 0 && (
                  <details>
                    <summary>{text(`ينتظر غيرك (${n(true, others.reduce((t, x) => t + x.count, 0))})`, `Waiting on others (${others.reduce((t, x) => t + x.count, 0)})`)}<ChevronDown aria-hidden /></summary>
                    <ul className="mw-need">{others.map(row)}</ul>
                  </details>
                )}
              </>
            )}
          </Card>
          <ReturnedCard />
          <ApprovalsCard />
          {narrow && <WeekPosts posts={posts} today={today} />}
          {!startBeside && start}
          <Card id="mw-journeys" title={text('مشاريعك', 'Your projects')}
            help={<p>{text('من حقائق المشروع إلى عميل وحجز يمكن تتبّعهما. النتائج من حملات آخر 90 يومًا.', 'From the project’s facts to a client and a reservation you can trace. Results are from campaigns in the last 90 days.')}</p>}
            action={shown.length > PROJECTS && canOpen('/m/projects') && <ButtonLink to="/m/projects">{text('عرض الكل', 'Show all')} ({n(ar, shown.length)})</ButtonLink>}>
            {shown.length === 0 ? (
              <EmptyLine message={text('لا مشاريع بعد. يبدأ التسويق من مشروع في المخزون: أسعاره ومساحاته ووحداته المتاحة.', 'No projects yet. Marketing starts from a project in inventory: its prices, areas and available units.')}
                action={{ label: text('افتح المخزون', 'Open inventory'), onClick: () => navigate('/model/all_projects') }} />
            ) : (
              <div className="mw-glance">
              {/* On a computer the four facts are named once, here; each fact still says its name to a screen reader. */}
              <div className="mw-glance__row mw-glance__heads" aria-hidden="true"><span />{[text('الإنتاج', 'Production'), text('النشر', 'Posting'), text('الإعلانات', 'Ads'), text('النتائج', 'Results')].map((head) => <span key={head}>{head}</span>)}</div>
              <ul>
                {shown.slice(0, canOpen('/m/projects') ? PROJECTS : undefined).map((p) => <Journey key={p.id} id={p.id} name={p.project_name} summary={projects?.find((x) => x.id === p.id)} canFacts={canFacts}
                  result={results ? results.find((r) => r.project_id === p.id) ?? null : undefined} />)}
              </ul>
              </div>
            )}
          </Card>
        </div>
        <div className="mw-home__col">
          {!narrow && <WeekPosts posts={posts} today={today} />}
          {startBeside && start}
          <OpportunitiesCard />
          <AgentLogCard />
          {readiness && <ReadinessSummary readiness={readiness} steps={steps.length === 1 ? steps : []} />}
        </div>
      </div>
    </div>
  );
}

const KIND: Record<HomePostKind, [string, string, StatusTone]> = {
  planned: ['مخطط', 'Planned', 'quiet'], scheduled: ['مجدول لدى المنصة', 'Scheduled', 'sand'], published: ['منشور', 'Posted', 'success'], attention: ['يحتاج انتباهًا', 'Needs attention', 'danger'],
};
/** Sunday to Saturday, short enough for seven columns; a day is read aloud with its full date. */
const DAYS: [string, string][] = [['أحد', 'Sun'], ['اثنين', 'Mon'], ['ثلاثاء', 'Tue'], ['أربعاء', 'Wed'], ['خميس', 'Thu'], ['جمعة', 'Fri'], ['سبت', 'Sat']];
/** Posts a phone lists before «عرض المزيد». */
const PHONE_POSTS = 4;

/** A post's still picture. A video without one signs to the video itself, which is no picture. */
function useStill(post: HomePost): string | null {
  const file = post.files[0], signed = useSignedThumb(file?.file_id);
  return signed && !(file?.kind === 'video' && signed.thumb === signed.full) ? signed.thumb : null;
}
function PostPicture({ post }: { post: HomePost }) {
  const still = useStill(post);
  const Icon = post.files[0]?.kind === 'video' ? Play : ImageIcon;
  return <span className="mw-week__picture">{still ? <img src={still} alt="" decoding="async" /> : <Icon aria-hidden />}</span>;
}

/** The week in one row of seven equal days, Sunday first: each day once, with its date, a picture of what goes out and how many. */
function WeekStrip({ days, posts, today, chosen, onChoose }: { days: string[]; posts: HomePost[]; today: string; chosen: string | null; onChoose: (day: string) => void }) {
  const { text, ar } = useStudio();
  return (
    <ul className="mw-strip" aria-label={text('أيام الأسبوع', 'Days of the week')}>
      {days.map((day, i) => {
        const on = posts.filter((p) => p.day === day);
        const first = openingPost(on, today);
        const head = <span className="mw-strip__day" data-today={day === today || undefined} aria-hidden="true"><span>{DAYS[i]![ar ? 0 : 1]}</span><bdi>{Number(day.slice(8))}</bdi></span>;
        const name = `${formatDate(day, new Date(), ar ? 'ar' : 'en')}${day === today ? text('، اليوم', ', today') : ''}`;
        const size = on.length === 0 ? text('لا منشورات', 'no posts') : on.length === 1 ? text('منشور واحد', '1 post') : text(`المنشورات: ${n(true, on.length)}`, `${on.length} posts`);
        return (
          <li key={day}>
            {first ? (
              <button type="button" className="mw-strip__slot" aria-pressed={day === chosen} aria-label={`${name}: ${size}`} onClick={() => onChoose(day)}>
                {head}
                <span className="mw-strip__frame"><PostPicture post={first} />{on.length > 1 && <bdi className="mw-strip__count" aria-hidden="true">{on.length}</bdi>}</span>
              </button>
            ) : (
              <div className="mw-strip__slot" role="group" aria-label={`${name}: ${size}`}>{head}<span className="mw-strip__frame"><span className="mw-strip__empty" /></span></div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * This week's posts: the chosen one in the phone over the week's seven days. The phone always stays (Saad, 13 Dec 2026): a
 * post with no design, and a week with no post, show an example that says so. On a phone, the seven days over a list.
 */
function WeekPosts({ posts, today }: { posts: HomePost[]; today: string }) {
  const s = useStudio();
  const canOpen = useCanOpen();
  const navigate = useNavigate();
  const narrow = useNarrowScreen();
  const { text, ar, data } = s;
  const [picked, setPicked] = useState<string | null>(null);
  const [day, setDay] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const week = postsToShow(posts, today);
  const post = week.posts.find((p) => p.key === picked) ?? openingPost(week.posts, today);
  const language = ar ? 'ar' : 'en';
  const when = (p: HomePost) => (p.at ? formatFull(new Date(p.at), new Date(), language).replace(/ (?=\S+$)/, '\u00a0') : formatDate(p.day, new Date(), language));
  const where = (p: HomePost) => [p.platform && platformName(p.platform, ar), when(p)].filter(Boolean).join(' · ');
  const chip = (p: HomePost) => <StatusChip tone={KIND[p.kind][2]} className="mw-week__chip">{KIND[p.kind][ar ? 0 : 1]}</StatusChip>;
  const calendar = canOpen('/m/calendar');
  const Forward = ar ? ChevronLeft : ChevronRight, Back = ar ? ChevronRight : ChevronLeft;
  const card = (children: ReactNode) => (
    <Card id="mw-week" title={week.thisWeek || !post ? text('منشورات هذا الأسبوع', 'This week’s posts') : text('المنشورات القادمة', 'Next posts')}
      action={calendar && post && <ButtonLink to={s.href('/m/calendar')}>{text('التقويم', 'Calendar')}</ButtonLink>}>{children}</Card>
  );
  if (!post) {
    const plan = <EmptyLine message={text('لا منشورات مخططة.', 'No posts planned.')} action={calendar ? { label: text('خطّط المواعيد', 'Plan dates'), onClick: () => navigate(s.href('/m/calendar')) } : undefined} />;
    return card(narrow ? plan : <>
      <WeekStrip days={week.days} posts={[]} today={today} chosen={null} onChoose={() => undefined} />
      <ExamplePost mark={text('منشور تجريبي · لن يُنشر', 'Example post · it will not be published')} account={text('اسم شركتك', 'Your company')} caption={text('هنا يظهر نص منشورك.', 'The words of your post show here.')} />
      {plan}
    </>);
  }
  // The account the post goes out from; a post that names no platform yet takes the company's own Instagram name.
  const accountOf = (p: HomePost) => data.accounts.find((a) => (p.accountId ? a.id === p.accountId : a.platform === (p.platform ?? 'instagram') && a.is_connected));
  if (narrow) {
    // The list starts with what needs attention and what goes out next; what was already posted comes last. A day shows its own.
    const listed = day ? week.posts.filter((p) => p.day === day) : [...week.posts.filter((p) => p.kind !== 'published'), ...week.posts.filter((p) => p.kind === 'published')];
    const rows = all || day ? listed : listed.slice(0, PHONE_POSTS);
    return card(
      <>
        <WeekStrip days={week.days} posts={week.posts} today={today} chosen={day} onChoose={(next) => setDay(next === day ? null : next)} />
        <ul className="mw-week__list">
          {rows.map((p) => {
            const body = <><PostPicture post={p} /><span className="mw-week__facts"><strong><bdi>{p.content.title}</bdi></strong><span>{where(p)}</span>{chip(p)}</span></>;
            return <li key={p.key}>{canOpen(`/m/content/${p.content.id}`)
              ? <Link className="mw-week__post" to={`/m/content/${p.content.id}`}>{body}<Forward aria-hidden /></Link>
              : <div className="mw-week__post">{body}</div>}</li>;
          })}
        </ul>
        {rows.length < listed.length && <MoreButton count={listed.length - rows.length} onClick={() => setAll(true)} />}
        {day && <div className="mw-home__more"><Button tone="quiet" onClick={() => setDay(null)}>{text('كل الأسبوع', 'The whole week')}</Button></div>}
      </>,
    );
  }
  const sameDay = week.posts.filter((p) => p.day === post.day), at = sameDay.indexOf(post);
  return card(
    <>
      <WeekStrip days={week.days} posts={week.posts} today={today} chosen={post.day} onChoose={(next) => setPicked(openingPost(week.posts.filter((p) => p.day === next), today)?.key ?? null)} />
      {hasDesign(post) ? <PhoneAccount key={post.key} account={post.platform ? accountOf(post) : undefined} fallback={platformName(post.platform ?? '', ar)}>{(name) => <ChosenPost post={post} account={name} />}</PhoneAccount>
        : <PhoneAccount key={post.key} account={accountOf(post)} fallback={post.platform ? platformName(post.platform, ar) : text('اسم شركتك', 'Your company')}>{(name) => (
          <ExamplePost mark={text('تصميم تجريبي · لا يوجد تصميم لهذا المنشور بعد', 'Example design · this post has no design yet')} account={name}
            caption={captionOf(post)} platform={post.platform} shape={previewShape(post)} />
        )}</PhoneAccount>}
      {sameDay.length > 1 && (
        <div className="mw-week__turn">
          <IconButton label={text('المنشور السابق في هذا اليوم', 'Previous post this day')} icon={<Back />} disabled={at === 0} onClick={() => setPicked(sameDay[at - 1]!.key)} />
          <span role="status">{text(`منشور ${n(true, at + 1)} من ${n(true, sameDay.length)} في هذا اليوم`, `Post ${at + 1} of ${sameDay.length} this day`)}</span>
          <IconButton label={text('المنشور التالي في هذا اليوم', 'Next post this day')} icon={<Forward />} disabled={at === sameDay.length - 1} onClick={() => setPicked(sameDay[at + 1]!.key)} />
        </div>
      )}
      <div className="mw-week__facts">
        <strong><bdi>{post.content.title}</bdi></strong>
        <span>{where(post)}</span>
        <div className="mw-week__line">{chip(post)}
          {canOpen(`/m/content/${post.content.id}`) && <ButtonLink to={`/m/content/${post.content.id}`} label={text(`افتح المنشور: ${post.content.title}`, `Open post: ${post.content.title}`)}>{text('افتح المنشور', 'Open post')}</ButtonLink>}
        </div>
      </div>
    </>,
  );
}

const captionOf = (post: HomePost) => (typeof post.content.data.caption === 'string' ? post.content.data.caption : undefined);

/** Who the phone's post is from: the account's name as it is. Where the platform gave only a number, the company's own name, read only then. */
function PhoneAccount({ account, fallback, children }: { account?: Account; fallback: string; children: (name: string) => ReactNode }) {
  if (account?.handle && !accountName(account.platform, account.handle)) return <CompanyAccount fallback={fallback}>{children}</CompanyAccount>;
  return <>{children(account?.handle || fallback)}</>;
}
function CompanyAccount({ fallback, children }: { fallback: string; children: (name: string) => ReactNode }) {
  const { account, named } = useStudioAccount();
  return <>{children(named ? account.name : fallback)}</>;
}

/** The phone while there is no design: our own drawing, with the mark that says so just above the phone. */
function ExamplePost({ mark, account, caption, platform, shape = { kind: 'feed' } }: { mark: string; account: string; caption?: string; platform?: string | null; shape?: ReturnType<typeof previewShape> }) {
  const { text } = useStudio();
  return (
    <DevicePreview size="medium" className="mw-week__example" label={mark} caption={mark}>
      <PostPreview {...shape} platform={platform && isPlatformKey(platform) ? platform : 'instagram'} account={{ name: account }} caption={caption} mediaSlot={<ExampleDesign words={text('تصميم تجريبي', 'Example design')} tall={shape.kind !== 'feed'} />} />
    </DevicePreview>
  );
}

function ChosenPost({ post, account }: { post: HomePost; account: string }) {
  const { text } = useStudio();
  const files = post.files.map((f) => ({ file_id: f.file_id, url: null, thumb_url: null, kind: f.kind as 'photo', mime_type: f.mime_type }));
  const urls = useAssetUrls(files);
  const still = useStill(post);
  const platform = post.platform ?? '';
  const media = files.flatMap((f) => {
    const url = urls.urlFor(f), video = (f.kind as string) === 'video';
    return url ? [{ type: video ? 'video' as const : 'image' as const, url, alt: post.content.title, ...(video && still ? { poster: still } : {}) }] : [];
  });
  return (
    <DevicePreview size="medium" label={text(`كيف سيظهر المنشور: ${post.content.title}`, `How the post will look: ${post.content.title}`)}>
      <PostPreview {...previewShape(post)} platform={isPlatformKey(platform) ? platform : undefined} account={{ name: account }} media={media} caption={captionOf(post)}
        emptyText={urls.error ? text('تعذّر فتح الصورة', 'The picture could not be opened') : text('جارٍ فتح الصورة…', 'Opening the picture…')} />
    </DevicePreview>
  );
}

function Journey({ id, name, summary, canFacts, result }: { id: string; name: string; summary?: ProjectSummary; canFacts: boolean; result?: ProjectResult | null }) {
  const s = useStudio();
  const w = useWorkspace();
  const canOpen = useCanOpen();
  const { data, text, ar } = s;
  const items = data.content.filter((c) => c.project_id === id);
  // The server's counts when read (the same everywhere); otherwise the same rules over what this page holds.
  const local = (() => {
    const open = items.filter((c) => openTask(c, data.tasks));
    const approved = items.filter((c) => Boolean(c.data.app_approval) && !openTask(c, data.tasks));
    const stale = approved.filter((c) => ['stale', 'project_missing'].includes(w.freshness[c.id]?.state ?? ''));
    return { in_progress: open.length, approved: approved.length - stale.length, stale: stale.length, drafts: items.length - open.length - approved.length };
  })();
  const counts = summary ? { ...summary.content, drafts: summary.content.drafts ?? 0 } : local;
  const pubs = data.publications.filter((p) => items.some((c) => c.id === p.content_id) && p.status !== 'cancelled');
  const published = pubs.filter((p) => publicationState(p, data.execution.find((e) => e.publication_id === p.id)) === 'published');
  const scheduled = pubs.filter((p) => publicationState(p, data.execution.find((e) => e.publication_id === p.id)) === 'scheduled');
  const planned = items.filter((c) => c.target_publish_at && !pubs.some((p) => p.content_id === c.id));
  const toGoOut = planned.length + scheduled.length;
  const campaigns = data.campaigns.filter((c) => c.project_id === id);
  const facts = !canFacts ? null
    : !summary ? { tone: 'neutral', label: text('…', '…') }
      : !summary.approved ? { tone: 'warning', label: text('لم تُعتمد بعد', 'Not approved yet') }
        : summary.approved.fingerprint !== summary.fingerprint ? { tone: 'danger', label: text('تغيّر المخزون', 'Inventory moved') }
          : { tone: 'good', label: text(`معتمدة · الإصدار ${n(true, summary.approved.version)}`, `Approved · version ${summary.approved.version}`) };
  // A step the role cannot open is plain text, never a way out of Marketing.
  // The first line names the large number; a line of several parts stays whole where it fits and wraps between them.
  const step = (label: string, to: string, count: number | null, ...lines: [string, ...(string | string[])[]]) => {
    const inside = (
      <>
        <span className="mw-glance__label">{label}</span>
        <b className="mw-glance__number" data-quiet={!count || undefined}>{count === null ? <span aria-hidden="true">—</span> : <bdi>{n(ar, count)}</bdi>}</b>
        {lines.filter((line) => line.length > 0).map((line) => <span key={String(line)} className="mw-glance__line">{typeof line === 'string' ? line : line.map((part) => <span key={part}>{part}</span>)}</span>)}
      </>
    );
    return canOpen(to) ? <Link className="mw-glance__step" to={to}>{inside}</Link> : <div className="mw-glance__step">{inside}</div>;
  };
  const of = (count: number, arabic: string, english: string) => text(`${n(true, count)} ${arabic}`, `${count} ${english}`);
  const page = `/m/projects/${id}`, open = canOpen(page), recheck = `/m/content?project=${id}`;
  const Forward = ar ? ChevronLeft : ChevronRight;
  return (
    <li className="mw-glance__project">
      {/* The name's link covers the whole row; the four facts and the action sit over it and keep their own pages. */}
      <div className="mw-glance__row">
        <div className="mw-glance__who">
          <span className="mw-glance__tile" aria-hidden="true"><Building2 /></span>
          <span className="mw-glance__names">
            {open ? <Link to={page} className="mw-glance__name"><bdi>{name}</bdi></Link> : <span className="mw-glance__name"><bdi>{name}</bdi></span>}
            {facts && summary && <Status tone={facts.tone}>{facts.label}</Status>}
          </span>
        </div>
        {step(text('الإنتاج', 'Production'), recheck, counts.in_progress, text('قيد العمل', 'in progress'), of(counts.approved, 'معتمد', 'approved'))}
        {step(text('النشر', 'Posting'), `/m/calendar?project=${id}`, toGoOut, text('للنشر', 'to go out'),
          toGoOut ? [of(planned.length, 'مخطط', 'planned'), of(scheduled.length, 'مجدول', 'scheduled')] : [], of(published.length, 'منشور', 'posted'))}
        {step(text('الإعلانات', 'Ads'), `/m/campaigns?project=${id}`, campaigns.length, campaigns.length === 1 ? text('حملة', 'campaign') : text('حملات', 'campaigns'))}
        {result ? step(text('النتائج', 'Results'), `/m/results?project=${id}`, result.signed, text('حجز موقّع', 'signed'), of(result.arrivals ?? 0, 'وصلوا', 'arrived'))
          : step(text('النتائج', 'Results'), `/m/results?project=${id}`, null, result === null ? text('لا نتائج', 'no results') : text('العملاء والزيارات', 'clients, visits'))}
        {open && <Forward className="mw-glance__open" aria-hidden />}
      </div>
      {counts.stale > 0 && (
        <div className="mw-glance__alert">
          <FileWarning aria-hidden />
          <span>{text(`أعمال معتمدة تغيّرت حقائقها: ${n(true, counts.stale)}`, `${counts.stale} approved ${counts.stale === 1 ? 'piece has' : 'pieces have'} changed facts`)}</span>
          {canOpen(recheck) && <ButtonLink to={recheck} label={text(`تحقق من أعمال ${name}`, `Recheck the work of ${name}`)}>{text('تحقق منها', 'Recheck')}</ButtonLink>}
        </div>
      )}
    </li>
  );
}

function SetupSteps({ steps }: { steps: SetupStep[] }) {
  const { text, ar } = useStudio();
  const canOpen = useCanOpen();
  const Forward = ar ? ChevronLeft : ChevronRight;
  return (
    <ol className="mw-ready__next" aria-label={text('الخطوات التالية', 'Next steps')}>
      {steps.map(([to, a, e]) => <li key={to}>{canOpen(to) ? <ButtonLink to={to} tone="quiet">{text(a, e)}<Forward aria-hidden /></ButtonLink> : <span>{text(a, e)}</span>}</li>)}
    </ol>
  );
}

function ReadinessSummary({ readiness, steps }: { readiness: Readiness; steps: SetupStep[] }) {
  const { text, ar, instagram } = useStudio();
  const connected = readiness.accounts.filter((a) => a.connected);
  const brand = readiness.brand;
  const facts = readiness.projects;
  const rows: { ok: boolean | null; name: string; state: string }[] = [
    { ok: Boolean(brand?.name && brand.logo), name: text('الهوية', 'Brand'), state: brand?.name && brand.logo ? text('جاهزة', 'Set') : brand?.name ? text('الشعار ناقص', 'Logo missing') : text('غير مكتملة', 'Not set') },
    { ok: facts.total > 0 && facts.approved === facts.total, name: text('حقائق معتمدة وحالية', 'Approved, current facts'),
      state: text(`${n(ar, facts.approved)} من ${n(ar, facts.total)}`, `${facts.approved} of ${facts.total}`)
        + ((facts.outdated ?? 0) > 0 ? text(` · ابتعد المخزون عن ${n(true, facts.outdated ?? 0)}`, ` · inventory moved for ${facts.outdated}`) : '') },
    { ok: connected.length > 0 ? true : null, name: text('حسابات متصلة', 'Accounts connected'), state: connected.length ? n(ar, connected.length) : text('لا شيء: التخطيط يعمل بدونه', 'None: planning works without one') },
    { ok: readiness.meta?.imported_at ? true : null, name: text('أرقام ميتا', 'Meta numbers'), state: readiness.meta?.imported_at ? text('مستوردة', 'Imported') : text('لم تُستورد', 'Never imported') },
    { ok: instagram.activated ? true : null, name: text('النشر التلقائي', 'Automatic posting'), state: instagram.activated ? text('مفعّل', 'On') : text('غير مفعّل', 'Off') },
    { ok: readiness.writer?.enabled ? true : null, name: text('الكاتب الآلي', 'AI writer'), state: readiness.writer?.enabled ? text('مفعّل', 'On') : text('غير مفعّل', 'Off') },
  ];
  return (
    <Card id="mw-ready" title={text('ما يعمل اليوم', 'What works today')} action={<ButtonLink to="/m/readiness">{text('التفاصيل', 'Details')}</ButtonLink>}>
      <ul className="mw-ready">
        {rows.map((x) => (
          <li key={x.name} data-ok={x.ok === true}>
            {x.ok === true ? <CheckCircle2 aria-hidden /> : x.ok === false ? <AlertTriangle aria-hidden /> : <Circle aria-hidden />}
            <span className="mw-ready__name">{x.name}</span><span className="mw-ready__state">{x.state}</span>
          </li>
        ))}
      </ul>
      {steps.length > 0 && <SetupSteps steps={steps} />}
    </Card>
  );
}
