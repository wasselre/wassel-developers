import { MarketingPageTitle } from '../StandardControls';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { AlertTriangle, BellRing, CalendarX, CheckCircle2, ClipboardCheck, FileWarning, Hourglass, Megaphone, Send, UserX } from 'lucide-react';
import { useAccessStore, useHas } from '@/lib/access/useAccess';
import { openTask, publicationState } from '@/lib/marketingOS/app';
import type { CostReport } from '@/lib/campaignResults/client';
import { periodEndingToday } from '@/lib/campaignResults/format';
import { riyadhDay } from '@/lib/deals/deals';
import { useStudio, Status } from '../StudioWorkspace';
import { explain, type Attention, type ProjectSummary, type Readiness } from './api';
import { useCanOpen, useWorkspace } from './context';
import { counted, WORDS } from './facts';
import { tabDestination, visibleTabs } from './nav';
import { resultsByProject, type ProjectResult } from './results';
import { displayNumber } from '../lib/displayNumber';

const n = (_ar: boolean, v: unknown) => displayNumber(v);

interface Waiting { key: string; icon: ReactNode; tone: string; label: string; to: string; count: number; mine: boolean; who?: string }

/** /m: what is waiting on this person, every project's journey, and what works for the company today. */
export function HomePage() {
  const s = useStudio();
  const w = useWorkspace();
  const canOpen = useCanOpen();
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
  const [attention, setAttention] = useState<Attention | null>(null);
  const [readiness, setReadiness] = useState<Readiness | null>(null);
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [report, setReport] = useState<CostReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!canHome) return;
    let active = true;
    Promise.all([w.api.view<Attention>('attention'), w.api.view<Readiness>('readiness'),
      canFacts ? w.api.view<{ projects: ProjectSummary[] }>('projects').then((r) => r.projects) : Promise.resolve(null)])
      .then(([a, r, p]) => { if (active) { setAttention(a); setReadiness(r); setProjects(p); setError(null); } })
      .catch((e) => { console.error('[marketing] home', e); if (active) setError(explain(e, s.ar)); });
    return () => { active = false; };
  }, [w.api, canHome, canFacts, s.data, s.ar]);
  // What each project's campaigns brought over 90 days, for the journeys' last step.
  const period = useMemo(() => periodEndingToday(90, riyadhDay(new Date())), []);
  useEffect(() => {
    if (!canHome || !canReport) return;
    let active = true;
    w.costReport.report(period.from, period.to, 'last')
      .then((r) => { if (active) setReport(r); })
      .catch((e) => console.error('[marketing] home results', e)); // the step then says where to look, never a zero
    return () => { active = false; };
  }, [w.costReport, period, canHome, canReport]);

  // Direct entry follows the same permitted destination as the tab itself.
  if (accessReady && !canHome) {
    const tab = visibleTabs(me).find((t) => t.key !== 'home');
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
  const waiting: Waiting[] = [
    { key: 'booked', icon: <CalendarX size={18} />, tone: 'danger', count: booked.length, to: contentLink(booked), mine: canSchedule,
      label: text('منشورات مجدولة لدى المنصة بحقائق قديمة: ستُنشر كما هي ما لم تُلغَ', 'Posts already scheduled at the platform with out-of-date facts: they go out as they are unless cancelled'),
      who: text('يلغيها من يملك صلاحية الجدولة', 'Someone who can schedule posts cancels them') },
    { key: 'ads', icon: <Megaphone size={18} />, tone: 'danger', count: inAds.length, to: s.href('/m/campaigns'), mine: canManageAds,
      label: text('تصاميم في إعلانات تعمل الآن بحقائق قديمة', 'Designs in ads running now with out-of-date facts'),
      who: text('يوقفها مدير الحملات', 'A campaign manager pauses them') },
    { key: 'stale', icon: <FileWarning size={18} />, tone: 'danger', count: loose.length, to: contentLink(loose), mine: canRecheck,
      label: text('أعمال معتمدة تغيّرت حقائق مشروعها: تحقق منها. لا تُجدول ولا تدخل إعلانًا جديدًا حتى ذلك', 'Approved work whose project facts changed: recheck it. It cannot be scheduled or put into a new ad until then'),
      who: text('يتحقق منها من يملك صلاحية التحقق من الأعمال', 'Someone allowed to recheck work checks it') },
    { key: 'unchecked', icon: <FileWarning size={18} />, tone: 'warning', count: unchecked.length, to: contentLink(unchecked), mine: canRecheck,
      label: text('أعمال اعتُمدت قبل حفظ الحقائق: طابق كل عمل مرة واحدة بحقائق اليوم', 'Work approved before facts were kept: check each piece once against today’s facts'),
      who: text('يطابقها من يملك صلاحية التحقق من الأعمال', 'Someone allowed to recheck work checks them') },
    { key: 'facts', icon: <AlertTriangle size={18} />, tone: 'warning', count: factsChanged.length, to: projectLink(factsChanged.map((x) => x.id)), mine: canApproveFacts,
      label: text('مشاريع ابتعد مخزونها عن حقائقها المعتمدة', 'Projects whose inventory moved away from their approved facts'),
      who: text('يعتمد الحقائق الجديدة مدير التسويق', 'A marketing manager approves the new facts') },
    { key: 'mine', icon: <ClipboardCheck size={18} />, tone: 'info', count: mine.length, to: s.href('/m/my-work'), mine: true,
      label: text('خطوات مسندة إليك: كتابة أو تصميم أو مراجعة', 'Steps assigned to you: writing, design or review') },
    { key: 'unowned', icon: <UserX size={18} />, tone: 'warning', count: unowned.length, to: s.href('/m/content'), mine: canAssign,
      label: text('خطوات لا يملكها أحد: لن يراها أحد في أعماله حتى تُسند', 'Steps nobody owns: nobody sees them in their work until they are assigned'),
      who: text('يسندها من يملك صلاحية الإسناد', 'Someone who can assign work assigns them') },
    { key: 'meta', icon: <Hourglass size={18} />, tone: 'warning', count: attention?.meta_changes?.length ?? 0, to: s.href('/m/campaigns'), mine: canManageAds,
      label: text('تغييرات في ميتا تنتظر التأكيد: لا يُرسل غيرها لنفس الإعلان', 'Changes at Meta waiting for confirmation: nothing else is sent to those ads'),
      who: text('يفحصها مدير الحملات', 'A campaign manager checks them') },
    { key: 'posts', icon: <Send size={18} />, tone: 'warning', count: attentionPosts.length, to: s.href('/m/publishing'), mine: canSchedule,
      label: text('منشورات تحتاج انتباهًا', 'Posts that need attention'), who: text('يتابعها من يملك صلاحية الجدولة', 'Someone who can schedule posts follows them up') },
    { key: 'notices', icon: <BellRing size={18} />, tone: 'info', count: notices.length, to: noticeRules.size === 1 ? s.href(`/m/rules/${notices[0]!.rule_id}`) : s.href('/m/rules'), mine: true,
      label: text('تنبيهات القواعد التي وصلتك في آخر 7 أيام', 'Rule notices sent to you in the last 7 days') },
  ].filter((x) => x.count > 0);
  const forMe = waiting.filter((x) => x.mine);
  const others = waiting.filter((x) => !x.mine);
  const shown = s.project ? data.projects.filter((p) => p.id === s.project) : data.projects;
  const results = report ? resultsByProject(report, (id) => data.campaigns.find((c) => c.id === id)?.project_id ?? null) : null;

  const row = (x: Waiting) => (
    <li key={x.key} className={`mw-waiting-item ${x.tone}`}>
      <span className="mw-waiting-icon" aria-hidden>{x.icon}</span>
      <span className="mw-waiting-text"><span className="mw-waiting-count">{n(ar, x.count)}</span> <span className="mw-waiting-label">{x.label}</span>
        {!x.mine && x.who && <span className="app-muted mw-waiting-who">{x.who}</span>}</span>
      {canOpen(x.to) && <Link className="app-btn" to={x.to} aria-label={`${text('افتح', 'Open')}: ${x.label}`}>{text('افتح', 'Open')}</Link>}
    </li>
  );
  return (
    <div className="mw-page">
      <MarketingPageTitle>{text("الرئيسية", "Home")}</MarketingPageTitle>
      <section className="mw-section" aria-labelledby="mw-waiting">
        <h2 id="mw-waiting">{text('ما ينتظرك', 'What needs you')}</h2>
        {error ? (
          // A failed check never reads as "nothing is waiting".
          <div className="app-notice danger" role="alert">{text('تعذّر التحقق مما ينتظرك: ', 'What needs you could not be checked: ')}{error}</div>
        ) : attention === null ? (
          <p className="app-muted" role="status">{text('جارٍ التحقق…', 'Checking…')}</p>
        ) : (
          <>
            {forMe.length === 0
              ? <div className="mw-calm"><CheckCircle2 size={20} aria-hidden /> {text('لا شيء ينتظرك الآن.', 'Nothing is waiting on you right now.')}</div>
              : <ul className="mw-waiting">{forMe.map(row)}</ul>}
            {others.length > 0 && (
              <details className="mw-history">
                <summary>{text(`ينتظر غيرك (${n(true, others.reduce((t, x) => t + x.count, 0))})`, `Waiting on others (${others.reduce((t, x) => t + x.count, 0)})`)}</summary>
                <ul className="mw-waiting">{others.map(row)}</ul>
              </details>
            )}
          </>
        )}
      </section>

      <section className="mw-section" aria-labelledby="mw-journeys">
        <div className="mw-section-head">
          <h2 id="mw-journeys">{text('مشاريعك', 'Your projects')}</h2>
          <p className="app-muted">{text('من حقائق المشروع إلى عميل وحجز يمكن تتبّعهما.', 'From the project’s facts to a client and a reservation you can trace.')}</p>
        </div>
        {shown.length === 0 ? (
          <div className="app-empty">
            <h3>{text('لا مشاريع بعد', 'No projects yet')}</h3>
            <p>{text('يبدأ التسويق من مشروع في المخزون: أسعاره ومساحاته ووحداته المتاحة.', 'Marketing starts from a project in inventory: its prices, areas and available units.')}</p>
            <Link className="app-btn primary" to="/model/all_projects">{text('افتح المخزون', 'Open inventory')}</Link>
          </div>
        ) : (
          <div className="mw-journeys">
            {shown.map((p) => <Journey key={p.id} id={p.id} name={p.project_name} summary={projects?.find((x) => x.id === p.id)} canFacts={canFacts}
              result={results ? results.find((r) => r.project_id === p.id) ?? null : undefined} />)}
          </div>
        )}
      </section>

      {readiness && <ReadinessSummary readiness={readiness} />}
    </div>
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
  const campaigns = data.campaigns.filter((c) => c.project_id === id);
  const facts = !canFacts ? null
    : !summary ? { tone: 'neutral', label: text('…', '…') }
      : !summary.approved ? { tone: 'warning', label: text('لم تُعتمد بعد', 'Not approved yet') }
        : summary.approved.fingerprint !== summary.fingerprint ? { tone: 'danger', label: text('ابتعد المخزون عنها', 'Inventory moved away from them') }
          : { tone: 'good', label: text(`معتمدة · الإصدار ${n(true, summary.approved.version)}`, `Approved · version ${summary.approved.version}`) };
  // A step the role cannot open is plain text, never a way out of Marketing.
  const step = (key: string, label: string, body: ReactNode, to: string) => canOpen(to)
    ? <Link key={key} className="mw-step" to={to}><span className="mw-step-label">{label}</span><span className="mw-step-body">{body}</span></Link>
    : <div key={key} className="mw-step plain"><span className="mw-step-label">{label}</span><span className="mw-step-body">{body}</span></div>;
  const resultsBody = result === undefined ? text('العملاء والزيارات والحجوزات', 'Clients, visits, reservations')
    : result === null ? text('لا نتائج حملات في آخر 90 يومًا', 'No campaign results in the last 90 days')
      : text(`${n(true, result.arrivals ?? 0)} وصلوا · حجوزات موقّعة: ${n(true, result.signed)} · 90 يومًا`, `${result.arrivals ?? 0} arrived · ${result.signed} signed · 90 days`);
  return (
    <article className="mw-journey">
      <header>{canOpen(`/m/projects/${id}`) ? <Link to={`/m/projects/${id}`} className="mw-journey-name">{name}</Link> : <span className="mw-journey-name">{name}</span>}</header>
      <div className="mw-steps">
        {facts && step('facts', text('الحقائق', 'Facts'), <Status tone={facts.tone}>{facts.label}</Status>, `/m/projects/${id}`)}
        {step('production', text('الإنتاج', 'Production'), <>
          {text(`${n(true, counts.in_progress)} قيد العمل · ${n(true, counts.approved)} معتمد`, `${counts.in_progress} in progress · ${counts.approved} approved`)}
          {counts.stale > 0 && <Status tone="danger">{text(`تحتاج تحققًا: ${n(true, counts.stale)}`, `${counts.stale} to recheck (facts changed)`)}</Status>}
        </>, `/m/content?project=${id}`)}
        {step('posting', text('النشر', 'Posting'), text(`${n(true, planned.length)} مخطط · ${n(true, scheduled.length)} مجدول · ${n(true, published.length)} منشور`, `${planned.length} planned · ${scheduled.length} scheduled · ${published.length} posted`), `/m/calendar?project=${id}`)}
        {step('ads', text('الإعلانات', 'Ads'), campaigns.length === 0 ? text('لا حملات', 'No campaigns') : counted(ar, campaigns.length, WORDS.campaign), `/m/campaigns?project=${id}`)}
        {step('results', text('النتائج', 'Results'), resultsBody, `/m/results?project=${id}`)}
      </div>
    </article>
  );
}

function ReadinessSummary({ readiness }: { readiness: Readiness }) {
  const s = useStudio();
  const canOpen = useCanOpen();
  const { text, ar, instagram, data } = s;
  const canBrand = useHas('marketing', 'studio.brand');
  const canApprove = useHas('marketing', 'facts.approve');
  const canPlan = useHas('marketing', 'content.plan');
  const connected = readiness.accounts.filter((a) => a.connected);
  const brand = readiness.brand;
  const facts = readiness.projects;
  const chips: { ok: boolean | null; label: string }[] = [
    { ok: Boolean(brand?.name && brand.logo), label: brand?.name && brand.logo ? text('الهوية جاهزة', 'Brand set') : brand?.name ? text('الهوية: الشعار ناقص', 'Brand: logo missing') : text('الهوية غير مكتملة', 'Brand not set') },
    { ok: facts.total > 0 && facts.approved === facts.total,
      label: text(`حقائق معتمدة وحالية: ${n(ar, facts.approved)} من ${n(ar, facts.total)}`, `Approved, current facts: ${facts.approved} of ${facts.total}`)
        + ((facts.outdated ?? 0) > 0 ? text(` · ابتعد المخزون عن ${n(true, facts.outdated ?? 0)}`, ` · inventory moved for ${facts.outdated}`) : '') },
    { ok: connected.length > 0 ? true : null, label: connected.length ? text(`حسابات متصلة: ${n(ar, connected.length)}`, `Accounts connected: ${connected.length}`) : text('لا حساب متصل: التخطيط يعمل بدونه', 'No account connected: planning works without one') },
    { ok: readiness.meta?.imported_at ? true : null, label: readiness.meta?.imported_at ? text('أرقام ميتا مستوردة', 'Meta numbers imported') : text('أرقام ميتا لم تُستورد', 'Meta numbers never imported') },
    { ok: instagram.activated ? true : null, label: instagram.activated ? text('النشر التلقائي مفعّل', 'Automatic posting on') : text('النشر التلقائي غير مفعّل', 'Automatic posting off') },
    { ok: readiness.writer?.enabled ? true : null, label: readiness.writer?.enabled ? text('الكاتب الآلي مفعّل', 'AI writer on') : text('الكاتب الآلي غير مفعّل', 'AI writer off') },
  ];
  const start = [
    (!brand?.name || !brand.logo) && canBrand ? ['/m/studio/brand', 'أكمل هوية الشركة: الاسم والشعار والألوان', 'Finish the brand: name, logo and colours'] : null,
    facts.approved === 0 && canApprove ? ['/m/projects', 'راجع حقائق مشروع واعتمدها: الأسعار والمساحات والوحدات التي يذكرها التسويق', 'Check and approve a project’s facts: the prices, areas and units marketing quotes'] : null,
    data.content.length === 0 && canPlan ? ['/m/content', 'اطلب أول تصميم أو منشور', 'Request the first design or post'] : null,
    !data.content.some((c) => c.target_publish_at) && canPlan ? ['/m/calendar', 'خطّط مواعيده في التقويم، دون ربط أي حساب', 'Plan its dates on the calendar, without connecting any account'] : null,
  ].filter((x): x is [string, string, string] => x !== null);
  return (
    <section className="mw-section" aria-labelledby="mw-ready">
      <div className="mw-section-head">
        <h2 id="mw-ready">{text('ما يعمل لشركتك اليوم', 'What works for your company today')}</h2>
        <Link className="app-btn" to="/m/readiness">{text('التفاصيل', 'Details')}</Link>
      </div>
      <ul className="mw-chips">
        {chips.map((c) => <li key={c.label} className={`mw-chip ${c.ok === true ? 'good' : c.ok === false ? 'warning' : 'neutral'}`}>{c.label}</li>)}
      </ul>
      {start.length > 0 && (
        <ol className="mw-start">
          {start.map(([to, a, e]) => <li key={to}>{canOpen(to) ? <Link to={to}>{text(a, e)}</Link> : <span>{text(a, e)}</span>}</li>)}
        </ol>
      )}
    </section>
  );
}
