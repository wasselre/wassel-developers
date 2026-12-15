import { MarketingFieldControl } from '../StandardControls';
import { MarketingButton } from '../StandardControls';
import { MarketingPageTitle } from '../StandardControls';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowUpRight, BadgeCheck, CalendarX, History } from 'lucide-react';
import { useHas } from '@/lib/access/useAccess';
import { openTask, publicationState } from '@/lib/marketingOS/app';
import { useStudio, Status, dateText, StudioEmpty } from '../StudioWorkspace';
import { platformName } from '../social/SocialPage';
import { bookedOf, explain, needsReload, type Freshness, type ProjectFile, type ProjectSummary } from './api';
import { useCanOpen, useWorkspace } from './context';
import { FRESHNESS, blocksRelease, counted, factLabel, factValue, orderFacts, WORDS } from './facts';
import { useFactNames } from './useFactNames';
import { ConfirmedLine, FreshnessNote } from './FreshnessBanner';
import { createRequestOwner, type RequestTicket } from './requestIdentity';
import { displayNumber } from '../lib/displayNumber';

const n = (_ar: boolean, v: unknown) => displayNumber(v);
const REQUIRED_FACTS = ['project_name', 'price', 'area', 'unit_types', 'handover_date', 'location'];

/** /m/projects: every project with the state of its facts and its work. */
export function ProjectsPage() {
  const s = useStudio();
  const w = useWorkspace();
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    w.api.view<{ projects: ProjectSummary[] }>('projects')
      .then((r) => { if (active) { setProjects(r.projects); setError(null); } })
      .catch((e) => { console.error('[marketing] projects', e); if (active) setError(explain(e, s.ar)); });
    return () => { active = false; };
  }, [w.api, s.data, s.ar]);
  const { text, ar } = s;
  return (
    <div className="mw-page">
      <div className="mw-section-head">
        <MarketingPageTitle>{text('المشاريع', 'Projects')}</MarketingPageTitle>
        <p className="app-muted">{text('كل تصميم ومنشور يُطابَق بحقائق مشروعه عند اعتماده، ثم مرة أخرى قبل جدولته أو إدخاله إعلانًا. إذا تغيّر المخزون بعد ذلك، تظهر هنا الأعمال التي تحتاج تحققًا.', 'Every design and post is checked against its project’s facts when it is approved, and again before it is scheduled or put into an ad. When inventory changes after that, the work that needs a look shows here.')}</p>
      </div>
      {error && <div className="app-notice danger" role="alert">{error}</div>}
      {!projects && !error && <p className="app-muted" role="status">{text('جارٍ التحميل…', 'Loading…')}</p>}
      {projects && projects.length === 0 && <StudioEmpty icon="campaign" title={text('لا مشاريع بعد', 'No projects yet')} description={text('أضف مشروعًا في المخزون ليبدأ تسويقه من هنا.', 'Add a project in inventory to start its marketing here.')} />}
      {projects && projects.length > 0 && (
        <div className="mw-project-grid">
          {projects.filter((p) => !s.project || p.id === s.project).map((p) => {
            const changed = p.approved && p.approved.fingerprint !== p.fingerprint;
            return (
              <Link key={p.id} to={`/m/projects/${p.id}`} className="mw-project-card">
                <span className="mw-project-name">{p.name || text('مشروع بلا اسم', 'Unnamed project')}</span>
                <span>{!p.approved ? <Status tone="warning">{text('الحقائق لم تُعتمد', 'Facts not approved')}</Status>
                  : changed ? <Status tone="danger">{text('تغيّرت الحقائق منذ الاعتماد', 'Facts changed since approval')}</Status>
                    : <Status tone="good">{text(`حقائق معتمدة · الإصدار ${n(true, p.approved.version)}`, `Approved facts · version ${p.approved.version}`)}</Status>}</span>
                <span className="app-muted">{factValue('price', p.live?.quotable.price, ar)} · {p.live?.counts.available_units === undefined ? text('الوحدات المتاحة غير معروفة', 'Available units unknown') : `${counted(ar, Number(p.live.counts.available_units), WORDS.unit)} ${text('متاحة', 'available')}`}</span>
                <span className="mw-project-counts">
                  {text(`${n(true, p.content.in_progress)} قيد العمل · ${n(true, p.content.approved)} معتمد`, `${p.content.in_progress} in progress · ${p.content.approved} approved`)}
                  {p.content.stale > 0 && <Status tone="danger">{text(`تحتاج تحققًا: ${n(true, p.content.stale)}`, `${p.content.stale} to recheck (facts changed)`)}</Status>}
                  {' · '}{p.campaigns === 0 ? text('لا حملات', 'No campaigns') : counted(ar, p.campaigns, WORDS.campaign)}
                </span>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** /m/projects/:id: the facts marketing may use, and everything made, posted and advertised for the project. */
export function ProjectPage() {
  const { projectId = '' } = useParams();
  const s = useStudio();
  const w = useWorkspace();
  const canApprove = useHas('marketing', 'facts.approve');
  const names = useFactNames();
  const canInventory = useHas('inventory', 'projects.view');
  // The project's «التسويق» tab in Projects & Inventory, for whoever may open it from either workspace (docs/marketing/results.md).
  const canProjectTab = useHas('marketing', 'performance.project_tab_view') || useHas('inventory', 'projects.marketing_view');
  const canOpen = useCanOpen();
  const [requests] = useState(() => createRequestOwner<string>());
  const [actions] = useState(() => createRequestOwner<string>());
  const [file, setFile] = useState<ProjectFile | null>(null);
  const [error, setError] = useState<{ projectId: string; body: string } | null>(null);
  const [note, setNote] = useState<{ projectId: string; value: string }>({ projectId: '', value: '' });
  const [busy, setBusy] = useState<RequestTicket<string> | null>(null);
  const [pending, setPending] = useState<RequestTicket<string> | null>(null);
  const [message, setMessage] = useState<{ projectId: string; body: string; kind: 'success' | 'error' } | null>(null);
  const messageRef = useRef<HTMLParagraphElement>(null);
  const { text, ar, data } = s;
  const arRef = useRef(ar); arRef.current = ar;
  const textRef = useRef(text); textRef.current = text;
  const currentFile = file?.id === projectId ? file : null;
  const currentError = error?.projectId === projectId ? error.body : null;
  const currentMessage = message?.projectId === projectId ? message : null;
  const currentNote = note.projectId === projectId ? note.value : '';
  const currentBusy = busy?.key === projectId ? busy : null;
  const currentReading = pending?.key === projectId;
  const load = useCallback(async () => {
    const ticket = requests.begin(projectId);
    if (!ticket) return;
    setPending(ticket);
    setFile((current) => current?.id === projectId ? current : null);
    setError(null);
    try {
      const outcome = await requests.run(ticket, () => w.api.view<ProjectFile>('project', { project_id: projectId }));
      if (outcome.status === 'stale') return;
      if (outcome.status === 'error') {
        console.error('[marketing] project', outcome.error);
        setError({ projectId, body: explain(outcome.error, ar) });
        return;
      }
      if (outcome.value.id !== projectId) {
        console.error('[marketing] project response identity', new Error('The project answer did not match the requested project'));
        setError({ projectId, body: explain(new Error('project_not_found'), ar) });
        return;
      }
      setFile(outcome.value); setError(null);
    } finally { setPending((current) => current === ticket ? null : current); }
  }, [requests, w.api, projectId, ar]);
  const loadRef = useRef(load); loadRef.current = load;
  useLayoutEffect(() => {
    requests.activate(projectId); actions.activate(projectId);
    return () => { requests.invalidate(); actions.invalidate(); };
  }, [requests, actions, projectId]);
  useEffect(() => { void load(); }, [load, s.data]);
  useEffect(() => { if (currentMessage) messageRef.current?.focus(); }, [currentMessage]);

  const errorNotice = currentError && <div className="app-notice danger" role="alert">
    <p>{currentError}</p>
    <MarketingButton type="button" className="app-btn" onClick={() => void load()}>{text('أعد المحاولة', 'Try again')}</MarketingButton>
  </div>;
  if (!currentFile) return <div className="mw-page">{errorNotice ?? <p className="app-muted" role="status">{text('جارٍ التحميل…', 'Loading…')}</p>}</div>;

  const name = s.projectName(projectId);
  const latest = currentFile.versions[0] ?? null;
  const changed = latest && latest.fingerprint !== currentFile.fingerprint;
  const approvedFacts = latest?.facts.quotable ?? {};
  const keys = orderFacts([...REQUIRED_FACTS, ...Object.keys(currentFile.live.quotable), ...Object.keys(approvedFacts)]);
  const content = data.content.filter((c) => c.project_id === projectId);
  const freshnessOf = (id: string): Freshness | undefined => currentFile.content.find((c) => c.id === id)?.freshness ?? w.freshness[id];
  const pubs = data.publications.filter((p) => content.some((c) => c.id === p.content_id) && p.status !== 'cancelled');
  const campaigns = data.campaigns.filter((c) => c.project_id === projectId);

  async function approve() {
    if (!currentFile || currentError || currentBusy || currentReading) return;
    const ticket = actions.begin(projectId);
    if (!ticket) return;
    setBusy(ticket); setMessage(null);
    try {
      const outcome = await actions.run(ticket, () => w.api.act<{ version: number; unchanged: boolean }>('approve_facts', { project_id: projectId, fingerprint: currentFile.fingerprint, note: currentNote }));
      if (outcome.status === 'stale') return;
      if (outcome.status === 'error') throw outcome.error;
      const r = outcome.value;
      setNote((current) => current.projectId === projectId ? { projectId, value: '' } : current);
      setMessage({ projectId, kind: 'success', body: r.unchanged ? textRef.current('هذه الحقائق معتمدة بالفعل.', 'These facts are already approved.') : textRef.current(`اعتُمدت الحقائق · الإصدار ${n(true, r.version)}`, `Facts approved · version ${r.version}`) });
      await w.refreshFreshness();
      if (!actions.owns(ticket)) return;
      await loadRef.current();
    } catch (e) {
      if (!actions.owns(ticket)) return;
      console.error('[marketing] approve facts', e);
      setMessage({ projectId, kind: 'error', body: explain(e, arRef.current) });
      // Inventory moved while the person looked: show the latest facts at once.
      if (needsReload(e)) await loadRef.current();
    }
    finally { setBusy((current) => current === ticket ? null : current); }
  }

  return (
    <div className="mw-page">
      <Link className="app-back" to={s.href('/m/projects')}>{text('→ المشاريع', '← Projects')}</Link>
      <div className="mw-section-head">
        <MarketingPageTitle>{name}</MarketingPageTitle>
        {canInventory && (canProjectTab
          ? <Link className="app-btn" to={`/projects-inventory/projects?detail=${projectId}&tab=marketing`}>{text('تبويب التسويق في المشروع', 'The project’s Marketing tab')} <ArrowUpRight size={14} aria-hidden /></Link>
          : <Link className="app-btn" to={`/model/all_projects/${projectId}`}>{text('المشروع في المخزون', 'The project in inventory')} <ArrowUpRight size={14} aria-hidden /></Link>)}
      </div>

      {errorNotice}
      <section className="mw-section" aria-labelledby="mw-facts">
        <div className="mw-section-head">
          <h2 id="mw-facts">{text('حقائق المشروع للتسويق', 'The project’s facts for marketing')}</h2>
          {!latest ? <Status tone="warning">{text('لم تُعتمد بعد', 'Not approved yet')}</Status>
            : changed ? <Status tone="danger">{text('ابتعد المخزون عن المعتمد', 'Inventory moved away from the approved facts')}</Status>
              : <Status tone="good">{text(`معتمدة · الإصدار ${n(true, latest.version)}`, `Approved · version ${latest.version}`)}</Status>}
        </div>
        <p className="app-muted">{text(
          'تأتي من سجل المشروع ووحداته المتاحة، وهي ما يقتبسه الكاتب. اعتمادها هنا سجل بأن مديرًا راجعها، وتنبّهك الرئيسية حين يبتعد المخزون عنها؛ كل تصميم ومنشور يُعتمد في صفحته. عدد الوحدات يظهر لكنه لا يجعل التصميم قديمًا؛ تغيّر السعر أو المساحة أو نوع الوحدات يفعل.',
          'They come from the project record and its available units, and they are what the writer quotes. Approving them here records that a manager checked them, and Home tells you when inventory moves away from them; each design and post is approved on its own page. Unit counts show but do not make a design out of date; a new price, area or unit type does.')}</p>
        <div className="app-table-wrap">
          <table className="app-table mw-facts-table">
            <thead><tr><th>{text('الحقيقة', 'Fact')}</th><th>{text('الآن في المخزون', 'Now in inventory')}</th>{latest && <th>{text('المعتمد', 'Approved')}</th>}</tr></thead>
            <tbody>
              {keys.map((k) => {
                const now = currentFile.live.quotable[k]; const was = approvedFacts[k];
                const nowMissing = now === undefined || now === null || now === '';
                const differs = latest && JSON.stringify(now ?? null) !== JSON.stringify(was ?? null);
                return (
                  <tr key={k} className={differs ? 'mw-differs' : undefined}>
                    <th scope="row">{factLabel(k, ar)}</th>
                    <td data-label={text('الآن في المخزون', 'Now in inventory')}>{nowMissing ? <span className="app-muted">{text('غير موجود في المخزون', 'Not in inventory')}</span> : factValue(k, now, ar, names)}</td>
                    {latest && <td data-label={text('المعتمد', 'Approved')}>{factValue(k, was, ar, names)}{differs && <> <Status tone="warning">{text('تغيّر', 'Changed')}</Status></>}</td>}
                  </tr>
                );
              })}
              <tr><th scope="row">{text('الوحدات المتاحة (لا تجعل العمل قديمًا)', 'Available units (never make work out of date)')}</th><td data-label={text('الآن في المخزون', 'Now in inventory')}>{n(ar, currentFile.live.counts.available_units)} {text(`من ${n(ar, currentFile.live.counts.unit_count)}`, `of ${n(ar, currentFile.live.counts.unit_count)}`)}</td>{latest && <td data-label={text('المعتمد', 'Approved')}>{n(ar, latest.facts.counts.available_units)}</td>}</tr>
            </tbody>
          </table>
        </div>
        {canApprove && !currentError && (!latest || changed) && (
          <div className="mw-approve">
            <div className="app-field">

              <MarketingFieldControl label={<><span>{text('ملاحظة للاعتماد (اختيارية)', 'Note with the approval (optional)')}</span></>} child={<input aria-label={text('ملاحظة للاعتماد (اختيارية)', 'Note with the approval (optional)')} value={currentNote} maxLength={500} onChange={(e) => setNote({ projectId, value: e.target.value })} placeholder={text('مثال: الأسعار بعد تحديث قائمة الأسعار', 'For example: prices after the new price list')} />} />
            </div>
            <MarketingButton className="app-btn primary" disabled={Boolean(currentBusy) || Boolean(currentReading)} onClick={() => void approve()}>
              <BadgeCheck size={16} aria-hidden /> {latest ? text('اعتمد الحقائق الحالية', 'Approve the current facts') : text('اعتمد هذه الحقائق', 'Approve these facts')}
            </MarketingButton>
          </div>
        )}
        {currentMessage && <p ref={messageRef} tabIndex={-1} className={`app-notice ${currentMessage.kind === 'error' ? 'danger' : ''}`} role={currentMessage.kind === 'error' ? 'alert' : 'status'}>{currentMessage.body}</p>}
        {currentFile.versions.length > 0 && (
          <details className="mw-history">
            <summary><History size={14} aria-hidden /> {text(`سجل الاعتماد (${n(ar, currentFile.versions.length)})`, `Approval history (${currentFile.versions.length})`)}</summary>
            <ol>{currentFile.versions.map((v) => (
              <li key={v.version}>
                <div>{text(`الإصدار ${n(true, v.version)}`, `Version ${v.version}`)} · {dateText(v.approved_at, ar, true)} · {s.personName(v.approved_by)}{v.note ? ` · ${v.note}` : ''}</div>
                <div className="app-muted">{factValue('price', v.facts.quotable.price, ar)} · {factValue('area', v.facts.quotable.area, ar)}</div>
              </li>
            ))}</ol>
          </details>
        )}
      </section>

      <section className="mw-section" aria-labelledby="mw-work">
        <div className="mw-section-head">
          <h2 id="mw-work">{text('ما صُنع للمشروع', 'What was made for it')}</h2>
          {canOpen('/m/content') && <Link className="app-btn" to={`/m/content?project=${projectId}`}>{text('كل الطلبات', 'All requests')}</Link>}
        </div>
        {content.length === 0 ? <p className="app-muted">{text('لا تصاميم أو منشورات بعد.', 'No designs or posts yet.')}</p> : (
          <ul className="mw-work">
            {content.map((c) => {
              const task = openTask(c, data.tasks);
              const f = freshnessOf(c.id);
              const posts = bookedOf(f)?.posts ?? [];
              return (
                <li key={c.id} className="mw-work-item">
                  {canOpen(`/m/content/${c.id}`) ? <Link to={`/m/content/${c.id}`} className="mw-work-title">{c.title}</Link> : <span className="mw-work-title">{c.title}</span>}
                  <span className="app-muted">{c.ref}</span>
                  {task ? <Status tone="info">{text('قيد العمل', 'In progress')}</Status> : c.data.app_approval && f ? <Status tone={FRESHNESS[f.state].tone}>{text(FRESHNESS[f.state].ar, FRESHNESS[f.state].en)}</Status> : c.data.app_approval ? <Status>{text('لم يُفحص', 'Not checked')}</Status> : <Status>{text('مسودة', 'Draft')}</Status>}
                  {!task && posts.length > 0 && <span className="mw-booked"><CalendarX size={14} aria-hidden /> {text('مجدول لدى المنصة: سيُنشر كما هو ما لم تُلغَ جدولته من صفحته', 'Scheduled at the platform: it goes out as it is unless its schedule is cancelled on its page')}</span>}
                  {!task && f && (f.state === 'stale' || f.state === 'unchecked') && <FreshnessNote contentId={c.id} freshness={f} onDone={load} projectId={projectId} title={c.title} />}
                  {!task && f?.state === 'confirmed' && <ConfirmedLine f={f} />}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <div className="mw-two">
        <section className="mw-section" aria-labelledby="mw-posts">
          <h2 id="mw-posts">{text('المنشورات', 'Posts')}</h2>
          {pubs.length === 0 ? <p className="app-muted">{text('لا منشورات مجدولة أو منشورة بعد.', 'Nothing scheduled or posted yet.')}</p> : (
            <ul className="mw-list">
              {pubs.map((p) => {
                const state = publicationState(p, data.execution.find((e) => e.publication_id === p.id));
                const c = content.find((x) => x.id === p.content_id);
                const old = state !== 'published' && blocksRelease(freshnessOf(p.content_id));
                return (
                  <li key={p.id}>
                    {c && canOpen(`/m/content/${c.id}`) ? <Link to={`/m/content/${c.id}`}>{c.title}</Link> : <span>{c?.title}</span>}
                    <span>{platformName(p.platform, ar)}</span>
                    {old && <Status tone="danger">{text('حقائقه قديمة', 'Out-of-date facts')}</Status>}
                    <Status tone={state === 'published' ? 'good' : state === 'attention' ? 'danger' : 'info'}>{text(STATE_AR[state] ?? state, STATE_EN[state] ?? state)}</Status>
                    <span className="app-muted">{dateText(p.published_at ?? p.scheduled_at, ar, true)}</span>
                    {p.external_url && <a href={p.external_url} target="_blank" rel="noreferrer">{text('الرابط', 'Link')}</a>}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
        <section className="mw-section" aria-labelledby="mw-campaigns">
          <h2 id="mw-campaigns">{text('الحملات', 'Campaigns')}</h2>
          {campaigns.length === 0 ? <p className="app-muted">{text('لا حملات لهذا المشروع بعد.', 'No campaigns for this project yet.')}</p> : (
            <ul className="mw-list">{campaigns.map((c) => <li key={c.id}>{canOpen(`/m/campaigns/${c.id}`) ? <Link to={`/m/campaigns/${c.id}`}>{c.name}</Link> : <span>{c.name}</span>}<span className="app-muted">{c.ref}</span></li>)}</ul>
          )}
          {canOpen('/m/results') && <Link className="app-btn" to={`/m/results?project=${projectId}`}>{text('النتائج: العملاء والزيارات والحجوزات', 'Results: clients, visits, reservations')}</Link>}
        </section>
      </div>
    </div>
  );
}

const STATE_AR: Record<string, string> = { published: 'منشور', scheduled: 'مجدول', publishing: 'قيد الإرسال', attention: 'يحتاج انتباهًا', draft: 'لم يُجدول', cancelled: 'أُلغي' };
const STATE_EN: Record<string, string> = { published: 'Posted', scheduled: 'Scheduled', publishing: 'Being sent', attention: 'Needs attention', draft: 'Not scheduled', cancelled: 'Cancelled' };
