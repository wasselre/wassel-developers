import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowUpRight, BadgeCheck, History } from 'lucide-react';
import { useHas } from '@/lib/access/useAccess';
import { openTask, publicationState } from '@/lib/marketingOS/app';
import { useStudio, Status, dateText, StudioEmpty } from '../StudioWorkspace';
import { platformName } from '../social/SocialPage';
import { explain, type Freshness, type ProjectFile, type ProjectSummary } from './api';
import { useWorkspace } from './context';
import { FRESHNESS, changeLines, factLabel, factValue } from './facts';
import { FreshnessNote } from './FreshnessBanner';

const n = (ar: boolean, v: number | string | undefined) => (v === undefined || v === null || v === '' ? '—' : new Intl.NumberFormat(ar ? 'ar-SA' : 'en-SA').format(Number(v)));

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
        <h1>{text('المشاريع', 'Projects')}</h1>
        <p className="app-muted">{text('ما يقوله التسويق عن كل مشروع يأتي من حقائقه المعتمدة. إذا تغيّر المخزون بعد الاعتماد، تظهر هنا الأعمال التي تحتاج مراجعة.', 'What marketing says about a project comes from its approved facts. When inventory changes after approval, the work that needs a look shows here.')}</p>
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
                <span className="app-muted">{factValue('price', p.live?.quotable.price, ar)} · {text(`${n(ar, p.live?.counts.available_units)} وحدة متاحة`, `${n(ar, p.live?.counts.available_units)} available units`)}</span>
                <span className="mw-project-counts">
                  {text(`${n(ar, p.content.in_progress)} قيد العمل · ${n(ar, p.content.approved)} معتمد`, `${p.content.in_progress} in progress · ${p.content.approved} approved`)}
                  {p.content.stale > 0 && <Status tone="danger">{text(`${n(ar, p.content.stale)} تحتاج مراجعة`, `${p.content.stale} need review`)}</Status>}
                  {' · '}{text(`${n(ar, p.campaigns)} حملة`, `${p.campaigns} campaign${p.campaigns === 1 ? '' : 's'}`)}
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
  const [file, setFile] = useState<ProjectFile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const { text, ar, data } = s;
  const load = useCallback(async () => {
    try { setFile(await w.api.view<ProjectFile>('project', { project_id: projectId })); setError(null); }
    catch (e) { console.error('[marketing] project', e); setError(explain(e, ar)); }
  }, [w.api, projectId, ar]);
  useEffect(() => { void load(); }, [load, s.data]);

  if (error && !file) return <div className="mw-page"><div className="app-notice danger" role="alert">{error}</div></div>;
  if (!file) return <div className="mw-page"><p className="app-muted" role="status">{text('جارٍ التحميل…', 'Loading…')}</p></div>;

  const name = s.projectName(projectId);
  const latest = file.versions[0] ?? null;
  const changed = latest && latest.fingerprint !== file.fingerprint;
  const approvedFacts = latest?.facts.quotable ?? {};
  const keys = [...new Set([...Object.keys(file.live.quotable), ...Object.keys(approvedFacts)])].sort((a, b) => factLabel(a, ar).localeCompare(factLabel(b, ar), ar ? 'ar' : 'en'));
  const content = data.content.filter((c) => c.project_id === projectId);
  const freshnessOf = (id: string): Freshness | undefined => file.content.find((c) => c.id === id)?.freshness ?? w.freshness[id];
  const pubs = data.publications.filter((p) => content.some((c) => c.id === p.content_id) && p.status !== 'cancelled');
  const campaigns = data.campaigns.filter((c) => c.project_id === projectId);

  async function approve() {
    setBusy(true); setMessage(null);
    try {
      const r = await w.api.act<{ version: number; unchanged: boolean }>('approve_facts', { project_id: projectId, fingerprint: file!.fingerprint, note });
      setNote('');
      setMessage(r.unchanged ? text('هذه الحقائق معتمدة بالفعل.', 'These facts are already approved.') : text(`اعتُمدت الحقائق · الإصدار ${n(true, r.version)}`, `Facts approved · version ${r.version}`));
      await load(); await w.refreshFreshness();
    } catch (e) { console.error('[marketing] approve facts', e); setMessage(explain(e, ar)); }
    finally { setBusy(false); }
  }

  return (
    <div className="mw-page">
      <Link className="app-back" to={s.href('/m/projects')}>{text('→ المشاريع', '← Projects')}</Link>
      <div className="mw-section-head">
        <h1>{name}</h1>
        <Link className="app-btn" to={`/model/all_projects/${projectId}`}>{text('المشروع في المخزون', 'The project in inventory')} <ArrowUpRight size={14} aria-hidden /></Link>
      </div>

      <section className="mw-section" aria-labelledby="mw-facts">
        <div className="mw-section-head">
          <h2 id="mw-facts">{text('الحقائق المعتمدة للتسويق', 'Facts marketing may use')}</h2>
          {!latest ? <Status tone="warning">{text('لم تُعتمد بعد', 'Not approved yet')}</Status>
            : changed ? <Status tone="danger">{text('المخزون تغيّر منذ الاعتماد', 'Inventory changed since approval')}</Status>
              : <Status tone="good">{text(`معتمدة · الإصدار ${n(true, latest.version)}`, `Approved · version ${latest.version}`)}</Status>}
        </div>
        <p className="app-muted">{text(
          'تأتي من سجل المشروع ووحداته المتاحة. عدد الوحدات يظهر هنا لكنه لا يجعل التصميم قديمًا؛ تغيّر السعر أو المساحة أو نوع الوحدات يفعل.',
          'They come from the project record and its available units. Unit counts show here but do not make a design out of date; a new price, area or unit type does.')}</p>
        <div className="app-table-wrap">
          <table className="app-table mw-facts-table">
            <thead><tr><th>{text('الحقيقة', 'Fact')}</th><th>{text('الآن في المخزون', 'Now in inventory')}</th>{latest && <th>{text('المعتمد', 'Approved')}</th>}</tr></thead>
            <tbody>
              {keys.map((k) => {
                const now = file.live.quotable[k]; const was = approvedFacts[k];
                const differs = latest && JSON.stringify(now ?? null) !== JSON.stringify(was ?? null);
                return (
                  <tr key={k} className={differs ? 'mw-differs' : undefined}>
                    <th scope="row">{factLabel(k, ar)}</th>
                    <td>{factValue(k, now, ar)}</td>
                    {latest && <td>{factValue(k, was, ar)}{differs && <span className="mw-sr"> {text('(تغيّر)', '(changed)')}</span>}</td>}
                  </tr>
                );
              })}
              <tr><th scope="row">{text('الوحدات المتاحة', 'Available units')}</th><td>{n(ar, file.live.counts.available_units)} {text(`من ${n(ar, file.live.counts.unit_count)}`, `of ${n(ar, file.live.counts.unit_count)}`)}</td>{latest && <td>{n(ar, latest.facts.counts.available_units)}</td>}</tr>
            </tbody>
          </table>
        </div>
        {canApprove && (!latest || changed) && (
          <div className="mw-approve">
            <label className="app-field">
              <span>{text('ملاحظة للاعتماد (اختيارية)', 'Note with the approval (optional)')}</span>
              <input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder={text('مثال: الأسعار بعد تحديث قائمة الأسعار', 'Example: prices after the new price list')} />
            </label>
            <button className="app-btn primary" disabled={busy} onClick={() => void approve()}>
              <BadgeCheck size={16} aria-hidden /> {latest ? text('اعتمد الحقائق الحالية', 'Approve the current facts') : text('اعتمد هذه الحقائق', 'Approve these facts')}
            </button>
          </div>
        )}
        {message && <p className="app-notice" role="status">{message}</p>}
        {file.versions.length > 0 && (
          <details className="mw-history">
            <summary><History size={14} aria-hidden /> {text(`سجل الاعتماد (${n(ar, file.versions.length)})`, `Approval history (${file.versions.length})`)}</summary>
            <ol>{file.versions.map((v) => (
              <li key={v.version}>{text(`الإصدار ${n(true, v.version)}`, `Version ${v.version}`)} · {dateText(v.approved_at, ar, true)} · {s.personName(v.approved_by)}{v.note ? ` · ${v.note}` : ''}</li>
            ))}</ol>
          </details>
        )}
      </section>

      <section className="mw-section" aria-labelledby="mw-work">
        <div className="mw-section-head">
          <h2 id="mw-work">{text('ما صُنع للمشروع', 'What was made for it')}</h2>
          <Link className="app-btn" to={`/m/content?project=${projectId}`}>{text('كل الطلبات', 'All requests')}</Link>
        </div>
        {content.length === 0 ? <p className="app-muted">{text('لا تصاميم أو منشورات بعد.', 'No designs or posts yet.')}</p> : (
          <ul className="mw-work">
            {content.map((c) => {
              const task = openTask(c, data.tasks);
              const f = freshnessOf(c.id);
              return (
                <li key={c.id} className="mw-work-item">
                  <Link to={`/m/content/${c.id}`} className="mw-work-title">{c.title}</Link>
                  <span className="app-muted">{c.ref}</span>
                  {task ? <Status tone="info">{text('قيد العمل', 'In progress')}</Status> : c.data.app_approval ? <Status tone={FRESHNESS[f?.state ?? 'unchecked'].tone}>{text(FRESHNESS[f?.state ?? 'unchecked'].ar, FRESHNESS[f?.state ?? 'unchecked'].en)}</Status> : <Status>{text('مسودة', 'Draft')}</Status>}
                  {f?.state === 'stale' && <FreshnessNote contentId={c.id} changes={changeLines(f.changes, ar)} onDone={load} />}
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
                return (
                  <li key={p.id}>
                    <span>{platformName(p.platform, ar)}</span>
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
            <ul className="mw-list">{campaigns.map((c) => <li key={c.id}><Link to={`/m/campaigns/${c.id}`}>{c.name}</Link><span className="app-muted">{c.ref}</span></li>)}</ul>
          )}
          <Link className="app-btn" to={`/m/results?project=${projectId}`}>{text('النتائج: العملاء والزيارات والحجوزات', 'Results: clients, visits, reservations')}</Link>
        </section>
      </div>
    </div>
  );
}

const STATE_AR: Record<string, string> = { published: 'منشور', scheduled: 'مجدول', publishing: 'قيد الإرسال', attention: 'يحتاج انتباهًا', draft: 'لم يُجدول', cancelled: 'أُلغي' };
const STATE_EN: Record<string, string> = { published: 'Posted', scheduled: 'Scheduled', publishing: 'Being sent', attention: 'Needs attention', draft: 'Not scheduled', cancelled: 'Cancelled' };
