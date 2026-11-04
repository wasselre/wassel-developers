import { useEffect, useState, type ReactNode } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { AlertTriangle, BellRing, CheckCircle2, ClipboardCheck, FileWarning, Hourglass, Send } from 'lucide-react';
import { useAccessStore, useHas } from '@/lib/access/useAccess';
import { openTask, publicationState } from '@/lib/marketingOS/app';
import { useStudio, Status } from '../StudioWorkspace';
import { explain, type Attention, type ProjectSummary, type Readiness } from './api';
import { useWorkspace } from './context';
import { visibleTabs } from './nav';

const n = (ar: boolean, v: number) => new Intl.NumberFormat(ar ? 'ar-SA' : 'en-SA').format(v);

/** /m: what is waiting on this person, every project's journey, and what works for the company today. */
export function HomePage() {
  const s = useStudio();
  const w = useWorkspace();
  const me = useAccessStore((x) => x.me);
  const accessReady = useAccessStore((x) => x.status) === 'ready';
  const canHome = useHas('marketing', 'overview.view');
  const canFacts = useHas('marketing', 'facts.view');
  const [attention, setAttention] = useState<Attention | null>(null);
  const [readiness, setReadiness] = useState<Readiness | null>(null);
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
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

  // Someone whose role has no home lands on the first tab it does open.
  if (accessReady && !canHome) return <Navigate to={visibleTabs(me).find((t) => t.key !== 'home')?.to ?? '/m/content'} replace />;

  const { data, ar, text, userId } = s;
  const inScope = (projectId: string | null) => !s.project || projectId === s.project;
  const content = data.content.filter((c) => inScope(c.project_id));
  const mine = content.filter((c) => openTask(c, data.tasks)?.assignee_user_id === userId);
  const attentionPosts = data.publications.filter((p) => {
    const c = data.content.find((x) => x.id === p.content_id);
    return c && inScope(c.project_id) && publicationState(p, data.execution.find((e) => e.publication_id === p.id)) === 'attention';
  });
  const stale = (attention?.stale ?? []).filter((x) => inScope(x.project_id));
  const factsChanged = (attention?.facts_changed ?? []).filter((x) => inScope(x.id));
  const waiting: { icon: ReactNode; tone: string; label: string; to: string; count: number }[] = [
    { icon: <ClipboardCheck size={18} />, tone: 'info', count: mine.length, to: s.href('/m/my-work'),
      label: text('خطوات مسندة إليك: كتابة أو تصميم أو مراجعة', 'Steps assigned to you: writing, design or review') },
    { icon: <FileWarning size={18} />, tone: 'danger', count: stale.length, to: stale[0]?.project_id ? `/m/projects/${stale[0].project_id}` : s.href('/m/projects'),
      label: text('أعمال معتمدة تغيّرت حقائق مشروعها: لا تُنشر ولا تُعلَن حتى تُراجع', 'Approved work whose project facts changed: it is not posted or advertised until reviewed') },
    { icon: <AlertTriangle size={18} />, tone: 'warning', count: factsChanged.length, to: factsChanged[0] ? `/m/projects/${factsChanged[0].id}` : s.href('/m/projects'),
      label: text('مشاريع تغيّرت حقائقها منذ اعتمادها', 'Projects whose facts changed since they were approved') },
    { icon: <Hourglass size={18} />, tone: 'warning', count: attention?.meta_changes?.length ?? 0, to: s.href('/m/campaigns'),
      label: text('تغييرات في ميتا تنتظر التأكيد: لا يُرسل غيرها لنفس الإعلان', 'Changes at Meta waiting for confirmation: nothing else is sent to those ads') },
    { icon: <Send size={18} />, tone: 'warning', count: attentionPosts.length, to: s.href('/m/publishing'),
      label: text('منشورات تحتاج انتباهًا', 'Posts that need attention') },
    { icon: <BellRing size={18} />, tone: 'info', count: attention?.notices?.length ?? 0, to: s.href('/m/rules'),
      label: text('تنبيهات القواعد في آخر ٧ أيام', 'Rule notices in the last 7 days') },
  ];
  const due = waiting.filter((x) => x.count > 0);
  const shown = s.project ? data.projects.filter((p) => p.id === s.project) : data.projects;

  return (
    <div className="mw-page">
      {error && <div className="app-notice danger" role="alert">{error}</div>}
      <section className="mw-section" aria-labelledby="mw-waiting">
        <h2 id="mw-waiting">{text('ما ينتظرك', 'What needs you')}</h2>
        {attention === null && !error ? (
          <p className="app-muted" role="status">{text('جارٍ التحقق…', 'Checking…')}</p>
        ) : due.length === 0 ? (
          <div className="mw-calm"><CheckCircle2 size={20} aria-hidden /> {text('لا شيء ينتظرك الآن.', 'Nothing is waiting on you right now.')}</div>
        ) : (
          <ul className="mw-waiting">
            {due.map((x) => (
              <li key={x.label} className={`mw-waiting-item ${x.tone}`}>
                <span className="mw-waiting-icon" aria-hidden>{x.icon}</span>
                <span className="mw-waiting-count">{n(ar, x.count)}</span>
                <span className="mw-waiting-label">{x.label}</span>
                <Link className="app-btn" to={x.to}>{text('افتح', 'Open')}</Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="mw-section" aria-labelledby="mw-journeys">
        <div className="mw-section-head">
          <h2 id="mw-journeys">{text('مشاريعك', 'Your projects')}</h2>
          <p className="app-muted">{text('من الحقائق المعتمدة إلى عميل وحجز يمكن تتبّعهما.', 'From approved facts to a client and a reservation you can trace.')}</p>
        </div>
        {shown.length === 0 ? (
          <div className="app-empty">
            <h3>{text('لا مشاريع بعد', 'No projects yet')}</h3>
            <p>{text('يبدأ التسويق من مشروع في المخزون: أسعاره ومساحاته ووحداته المتاحة.', 'Marketing starts from a project in inventory: its prices, areas and available units.')}</p>
            <Link className="app-btn primary" to="/model/all_projects">{text('افتح المخزون', 'Open inventory')}</Link>
          </div>
        ) : (
          <div className="mw-journeys">
            {shown.map((p) => <Journey key={p.id} id={p.id} name={p.project_name} summary={projects?.find((x) => x.id === p.id)} canFacts={canFacts} />)}
          </div>
        )}
      </section>

      {readiness && <ReadinessSummary readiness={readiness} />}
    </div>
  );
}

function Journey({ id, name, summary, canFacts }: { id: string; name: string; summary?: ProjectSummary; canFacts: boolean }) {
  const s = useStudio();
  const w = useWorkspace();
  const { data, text, ar } = s;
  const items = data.content.filter((c) => c.project_id === id);
  const approved = items.filter((c) => Boolean(c.data.app_approval) && !openTask(c, data.tasks));
  const stale = approved.filter((c) => ['stale', 'project_missing'].includes(w.freshness[c.id]?.state ?? ''));
  const pubs = data.publications.filter((p) => items.some((c) => c.id === p.content_id) && p.status !== 'cancelled');
  const published = pubs.filter((p) => publicationState(p, data.execution.find((e) => e.publication_id === p.id)) === 'published');
  const scheduled = pubs.filter((p) => publicationState(p, data.execution.find((e) => e.publication_id === p.id)) === 'scheduled');
  const planned = items.filter((c) => c.target_publish_at && !pubs.some((p) => p.content_id === c.id));
  const campaigns = data.campaigns.filter((c) => c.project_id === id);
  const facts = !canFacts ? null
    : !summary ? { tone: 'neutral', label: text('…', '…') }
      : !summary.approved ? { tone: 'warning', label: text('لم تُعتمد بعد', 'Not approved yet') }
        : summary.approved.fingerprint !== summary.fingerprint ? { tone: 'danger', label: text('تغيّرت منذ الاعتماد', 'Changed since approval') }
          : { tone: 'good', label: text(`معتمدة · الإصدار ${n(true, summary.approved.version)}`, `Approved · version ${summary.approved.version}`) };
  const step = (label: string, body: ReactNode, to: string) => (
    <Link className="mw-step" to={to}><span className="mw-step-label">{label}</span><span className="mw-step-body">{body}</span></Link>
  );
  return (
    <article className="mw-journey">
      <header><Link to={`/m/projects/${id}`} className="mw-journey-name">{name}</Link></header>
      <div className="mw-steps">
        {facts && step(text('الحقائق', 'Facts'), <Status tone={facts.tone}>{facts.label}</Status>, `/m/projects/${id}`)}
        {step(text('الإنتاج', 'Production'), <>
          {text(`${n(ar, items.length - approved.length)} قيد العمل · ${n(ar, approved.length)} معتمد`, `${items.length - approved.length} in progress · ${approved.length} approved`)}
          {stale.length > 0 && <Status tone="danger">{text(`${n(ar, stale.length)} تحتاج مراجعة`, `${stale.length} need review`)}</Status>}
        </>, s.href(`/m/content?project=${id}`))}
        {step(text('النشر', 'Posting'), text(`${n(ar, planned.length)} مخطط · ${n(ar, scheduled.length)} مجدول · ${n(ar, published.length)} منشور`, `${planned.length} planned · ${scheduled.length} scheduled · ${published.length} posted`), `/m/calendar?project=${id}`)}
        {step(text('الإعلانات', 'Ads'), text(`${n(ar, campaigns.length)} حملة`, `${campaigns.length} campaign${campaigns.length === 1 ? '' : 's'}`), `/m/campaigns?project=${id}`)}
        {step(text('النتائج', 'Results'), text('العملاء والزيارات والحجوزات', 'Clients, visits, reservations'), `/m/results?project=${id}`)}
      </div>
    </article>
  );
}

function ReadinessSummary({ readiness }: { readiness: Readiness }) {
  const s = useStudio();
  const { text, ar, instagram } = s;
  const connected = readiness.accounts.filter((a) => a.connected);
  const chips: { ok: boolean | null; label: string }[] = [
    { ok: Boolean(readiness.brand?.name && readiness.brand.logo), label: readiness.brand?.name ? text('الهوية جاهزة', 'Brand set') : text('الهوية غير مكتملة', 'Brand not set') },
    { ok: readiness.projects.total > 0 && readiness.projects.approved === readiness.projects.total,
      label: text(`حقائق معتمدة: ${n(ar, readiness.projects.approved)} من ${n(ar, readiness.projects.total)}`, `Approved facts: ${readiness.projects.approved} of ${readiness.projects.total}`) },
    { ok: connected.length > 0 ? true : null, label: connected.length ? text(`حسابات متصلة: ${n(ar, connected.length)}`, `Accounts connected: ${connected.length}`) : text('لا حساب متصل: التخطيط يعمل بدونه', 'No account connected: planning works without one') },
    { ok: readiness.meta?.imported_at ? true : null, label: readiness.meta?.imported_at ? text('أرقام ميتا مستوردة', 'Meta numbers imported') : text('أرقام ميتا لم تُستورد', 'Meta numbers never imported') },
    { ok: instagram.activated ? true : null, label: instagram.activated ? text('النشر التلقائي مفعّل', 'Automatic posting on') : text('النشر التلقائي غير مفعّل', 'Automatic posting off') },
    { ok: readiness.writer?.enabled ? true : null, label: readiness.writer?.enabled ? text('الكاتب الآلي مفعّل', 'AI writer on') : text('الكاتب الآلي غير مفعّل', 'AI writer off') },
  ];
  const startHere = !readiness.brand?.name || readiness.projects.approved === 0;
  return (
    <section className="mw-section" aria-labelledby="mw-ready">
      <div className="mw-section-head">
        <h2 id="mw-ready">{text('ما يعمل لشركتك اليوم', 'What works for your company today')}</h2>
        <Link className="app-btn" to="/m/readiness">{text('التفاصيل', 'Details')}</Link>
      </div>
      <ul className="mw-chips">
        {chips.map((c) => <li key={c.label} className={`mw-chip ${c.ok === true ? 'good' : c.ok === false ? 'warning' : 'neutral'}`}>{c.label}</li>)}
      </ul>
      {startHere && (
        <ol className="mw-start">
          <li><Link to="/m/studio/brand">{text('أكمل هوية الشركة: الاسم والشعار والألوان', 'Finish the brand: name, logo and colours')}</Link></li>
          <li><Link to="/m/projects">{text('اعتمد حقائق مشروع: ما يقوله التسويق عن أسعاره ومساحاته', 'Approve a project’s facts: what marketing may say about its prices and areas')}</Link></li>
          <li><Link to="/m/content">{text('اطلب أول تصميم أو منشور', 'Request the first design or post')}</Link></li>
          <li><Link to="/m/calendar">{text('خطّط مواعيده في التقويم، دون ربط أي حساب', 'Plan its dates on the calendar, without connecting any account')}</Link></li>
        </ol>
      )}
    </section>
  );
}
