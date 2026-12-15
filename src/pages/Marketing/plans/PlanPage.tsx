/**
 * /m/plans/:planId — one plan (P13.K1): its figures, then the work of its kind in the main column (a launch's stages, a
 * season's projects, the year's allocation, the month's weeks), and its details and versions beside it. A change to an
 * approved plan opens its next version as a draft; the approved version stays on record and can be compared.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { EmptyLine } from '@/components/ui/standard/EmptyLine';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { amountOnly } from '@/components/ui/standard/format';
import { KeyFigures, type KeyFigureItem } from '@/components/ui/standard/KeyFigure';
import type { PageTag } from '@/components/ui/standard/PageTop';
import { FailedState, LoadingShapes, NoAccessState } from '@/components/ui/standard/States';
import { useUndoableAction } from '@/components/ui/standard/useUndoableAction';
import { useHas } from '@/lib/access/useAccess';
import { clientName, useMarketingClient } from '@/lib/marketingClients';
import {
  KIND_PLAN, STATUS, campaignCount, postCount, approvalsApi, changeText, currentStage, dayText, planName, plansApi, plansRefusal, rangeText, refusalCode, todayRiyadh,
  type ApprovalRequest, type PlanFile, type PlanSummary, type PlanWarning,
} from '@/lib/marketingPlans';
import { DecideDialog } from '../home/Approvals';
import { MarketingPageHead } from '../MarketingPageHead';
import { useStudio } from '../StudioWorkspace';
import { CompareDialog, DetailsDialog, MoveDialog, SendDialog } from './PlanDialogs';
import { Warnings, whenText } from './PlansPage';
import { AllocationCard, IdeaCard, ItemsCard, LinkedCard, SharesCard, StagesCard } from './PlanSections';
import { MonthSections } from './MonthSections';
import './plans.css';

type Dialog = 'details' | 'send' | 'move' | 'archive' | 'withdraw' | { decide: ApprovalRequest } | { compare: string };

export function PlanPage() {
  const { planId = '' } = useParams();
  const s = useStudio();
  const { ar, text } = s;
  const navigate = useNavigate();
  const { clients } = useMarketingClient();
  const canApprovals = useHas('marketing', 'approvals.view');
  const [file, setFile] = useState<PlanFile | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const [request, setRequest] = useState<ApprovalRequest | null>(null);
  const [annuals, setAnnuals] = useState<PlanSummary[]>([]);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [actFailure, setActFailure] = useState<{ message: string; attempt: number } | null>(null);

  const ticket = useRef(0);
  const read = useCallback(async () => {
    const mine = ++ticket.current;
    setFailed(null);
    try {
      const next = await plansApi.file(planId);
      if (mine !== ticket.current) return;
      setFile(next);
      // The request waiting on this plan, for the approver's buttons; and the annual plans it may take its budget from.
      const [inbox, year] = await Promise.all([
        canApprovals && next.status === 'pending' ? approvalsApi.inbox(next.mkt_client_id).catch(() => null) : Promise.resolve(null),
        next.kind !== 'annual' ? plansApi.list({ client: next.mkt_client_id, from: `${next.starts_on.slice(0, 4)}-01-01`, to: `${next.ends_on.slice(0, 4)}-12-31` }).catch(() => null) : Promise.resolve(null),
      ]);
      if (mine !== ticket.current) return;
      setRequest(inbox?.waiting.find((r) => r.subject === 'plan' && r.subject_id === next.id) ?? null);
      setAnnuals(year?.plans.filter((p) => p.kind === 'annual') ?? []);
    } catch (e) {
      console.error('[marketing] plan', e);
      if (mine === ticket.current) setFailed(e);
      throw e;
    }
  }, [planId, canApprovals]);
  useEffect(() => { setFile(null); void read().catch(() => undefined); return () => { ticket.current += 1; }; }, [read]);
  const reload = useCallback(async () => { await read(); }, [read]);
  const fail = (e: unknown, words: [string, string]) => setActFailure((was) => ({ message: plansRefusal(e, ar, words), attempt: (was?.attempt ?? 0) + 1 }));

  const undoable = useUndoableAction();
  const applySuggestion = (w: PlanWarning) => {
    if (!file || !w.suggested || w.plan_id !== file.id) { navigate(s.href(`/m/plans/${w.plan_id}`)); return; }
    const was = file.starts_on;
    void undoable.run({
      message: text(`نُقلت الخطة إلى ${dayText(w.suggested, true)}`, `The plan moved to ${dayText(w.suggested, false)}`),
      action: async () => { await plansApi.move(file.id, w.suggested!, text('اقتراح الوكيل', 'The agent’s suggestion')); await reload(); },
      undo: async () => { await plansApi.move(file.id, was, text('تراجع عن اقتراح الوكيل', 'Undid the agent’s suggestion')); await reload(); },
    }).catch((e: unknown) => fail(e, ['تعذّر نقل الخطة. لم يتغيّر شيء.', 'The plan could not be moved. Nothing changed.']));
  };

  const Back = ar ? ArrowRight : ArrowLeft;
  const back = <Link className="standard-button standard-button--secondary standard-icon-button" to={s.href('/m/plans')} aria-label={text('الخطط', 'Plans')} title={text('الخطط', 'Plans')}><Back size={20} aria-hidden /></Link>;

  if (failed && !file) {
    const code = refusalCode(failed);
    return <div className="mw-page mp-page"><MarketingPageHead title={text('الخطة', 'Plan')} back={back} />
      {code === 'access_denied' || code === 'mkt_client_denied' || code === 'permission_required'
        ? <NoAccessState message={plansRefusal(failed, ar, ['ليست لديك صلاحية لهذه الخطة.', 'You do not have access to this plan.'])} />
        : <FailedState message={plansRefusal(failed, ar, ['تعذّر تحميل الخطة.', 'The plan could not be loaded.'])} onRetry={read} />}</div>;
  }
  if (!file) return <div className="mw-page mp-page"><MarketingPageHead title={text('الخطة', 'Plan')} back={back} /><LoadingShapes variant="record" /></div>;

  const can = file.can;
  const archived = Boolean(file.archived_at);
  const editable = can.manage && !archived;
  const editReason = archived ? text('الخطة مؤرشفة.', 'The plan is archived.') : !can.manage ? text('يحتاج صلاحية «إدارة خطط التسويق».', 'Needs the Manage marketing plans permission.') : undefined;
  const [sa, se, tone] = STATUS[file.status];
  const tags: PageTag[] = [{ key: 'status', label: ar ? sa : se, tone }, { key: 'version', label: text(`النسخة ${file.version}`, `Version ${file.version}`) }];
  if (file.drafted_by_agent && file.status === 'draft') tags.push({ key: 'agent', label: text('مسودة الوكيل', 'Agent draft') });

  // One main button for the state the plan is in (P1.2): send a draft, or answer the request waiting on you.
  // The button stays where it is and says why it waits (owner rule 3).
  const primary = request?.state.can_decide
    ? { label: text('راجع واعتمد', 'Review and approve'), onClick: () => setDialog({ decide: request }) }
    : { label: text('أرسل للاعتماد', 'Send for approval'), onClick: () => setDialog('send'),
        disabledReason: editReason ?? (file.status === 'pending' ? text('أُرسلت وتنتظر الاعتماد.', 'Sent and waiting for approval.')
          : file.status === 'approved' ? text('هذه النسخة معتمدة. عدّل التواريخ أو الميزانية لتفتح نسخة جديدة.', 'This version is approved. Change the dates or budget to open a new version.') : undefined) };
  const menu = [
    { key: 'edit', label: text('تعديل الخطة', 'Edit plan'), onClick: () => setDialog('details'), disabledReason: editReason },
    ...(file.kind !== 'monthly' ? [{ key: 'move', label: text('نقل الخطة', 'Move plan'), onClick: () => setDialog('move'), disabledReason: editReason }] : []),
    { key: 'withdraw', label: text('سحب طلب الاعتماد', 'Withdraw the approval request'), onClick: () => setDialog('withdraw'),
      disabledReason: editReason ?? (file.status === 'pending' && file.request?.status === 'waiting' ? undefined : text('لا طلب اعتماد ينتظر.', 'No approval request is waiting.')) },
    { key: 'archive', label: text('أرشفة الخطة', 'Archive plan'), onClick: () => setDialog('archive'), disabledReason: editReason },
  ];

  const today = todayRiyadh();
  const stage = file.kind === 'launch' ? currentStage(file.stages, today) : undefined;
  // A year's money: its own work plus what the plans under it take, against its budget.
  const yearLeft = Number(file.budget ?? 0) - Number(file.allocated ?? 0) - Number(file.committed);
  const committedHint = file.unpriced ? text(`${campaignCount(file.unpriced)} بلا ميزانية بعد`, `${file.unpriced} ${file.unpriced === 1 ? 'campaign' : 'campaigns'} with no budget yet`)
    : text('كل حملة وكل عمل يُحسب مرة واحدة', 'Each campaign and line counted once');
  const figures: KeyFigureItem[] = [
    { key: 'budget', label: text('الميزانية (ر.س)', 'Budget (SAR)'), value: file.budget != null ? amountOnly(Number(file.budget)) : '—',
      hint: file.parent ? text(`من ${planName({ name: file.parent.name }, true)}`, `from ${planName({ name: file.parent.name }, false)}`) : undefined },
    file.kind === 'annual'
      ? { key: 'allocated', label: text('للخطط التابعة (ر.س)', 'Taken by plans under it (SAR)'), value: amountOnly(Number(file.allocated ?? 0)),
        hint: file.budget != null ? text(`يبقى ${amountOnly(Math.max(0, yearLeft))}`, `${amountOnly(Math.max(0, yearLeft))} left`) : undefined,
        tone: file.budget != null && yearLeft < 0 ? 'danger' : 'default' }
      : { key: 'committed', label: text('الملتزم به (ر.س)', 'Committed (SAR)'), value: amountOnly(Number(file.committed)),
        tone: file.budget != null && Number(file.committed) > Number(file.budget) ? 'danger' : 'default', hint: committedHint },
    { key: 'spent', label: text('المصروف (ر.س)', 'Spent (SAR)'), value: file.kind === 'monthly' ? (file.gathered?.spent != null ? amountOnly(Number(file.gathered.spent)) : '—') : file.spent != null ? amountOnly(Number(file.spent)) : '—',
      hint: (file.kind === 'monthly' ? file.gathered?.spent : file.spent) == null ? text('لم يُسجَّل إنفاق بعد', 'No spend recorded yet') : undefined },
    file.kind === 'annual'
      ? { key: 'own', label: text('أعمالها المباشرة (ر.س)', 'Its own work (SAR)'), value: amountOnly(Number(file.committed)), hint: committedHint }
    : file.kind === 'launch'
      ? { key: 'stage', label: text('المرحلة الحالية', 'Stage now'), value: stage?.name ?? '—', hint: stage ? rangeText(stage.starts_on, stage.ends_on, ar) : text('لا مراحل بعد', 'No stages yet') }
      : file.kind === 'monthly'
        ? { key: 'posts', label: text('منشورات الشهر', 'The month’s posts'), value: file.gathered?.posts.length ?? 0, hint: text(`${file.gathered?.posts.filter((p) => !p.plan_id).length ?? 0} خارج أي خطة`, `${file.gathered?.posts.filter((p) => !p.plan_id).length ?? 0} in no plan`) }
        : { key: 'work', label: text('الأعمال', 'Work'), value: file.counts.items + file.counts.campaigns + file.counts.posts,
          hint: text(`${campaignCount(file.counts.campaigns)} · ${postCount(file.counts.posts)}`, `${file.counts.campaigns} campaigns · ${file.counts.posts} posts`) },
  ];
  // Market's approved suggestions stay on show until the plan is next changed, moved or sent (changes are newest first).
  const lastTouch = file.changes.findIndex((c) => c.kind === 'edited' || c.kind === 'moved' || c.kind === 'sent');
  const suggestions = file.changes.slice(0, lastTouch < 0 ? undefined : lastTouch).filter((c) => c.kind === 'market_suggestion');
  const lastAsk = file.status === 'changes' ? file.changes.find((c) => c.kind === 'changes' || c.kind === 'rejected') : undefined;
  const client = clients.find((c) => c.id === file.mkt_client_id);

  return (
    <div className="mw-page mp-page">
      <MarketingPageHead title={planName(file, ar)} back={back} kind={text(...KIND_PLAN[file.kind])} tags={tags} primary={primary} menu={menu} refresh={{ onClick: () => { void read().catch(() => undefined); } }} />
      {lastAsk && <p className="mp-line mp-line--ask" role="status"><strong>{changeText(lastAsk, ar)}</strong>{lastAsk.reason && <>: {lastAsk.reason}</>}</p>}
      {suggestions.map((c) => <p key={c.id} className="mp-line mp-line--ask" role="status"><strong dir="auto">{changeText(c, ar)}</strong>{c.reason && <> · <span dir="auto">{c.reason}</span></>}</p>)}
      {file.status === 'pending' && !request?.state.can_decide && <p className="mp-line">{text('أُرسلت للاعتماد. تغيير التواريخ أو الميزانية أو المراحل الآن يسحب الطلب ويفتح نسخة جديدة، أما إنجاز أعمالها فلا يغيّر شيئًا.', 'Sent for approval. Changing the dates, budget or stages now withdraws the request and opens a new version; doing its work changes nothing.')}</p>}
      {actFailure && <FailureBanner message={actFailure.message} attempt={actFailure.attempt} onClose={() => setActFailure(null)} />}
      <KeyFigures label={text('أرقام الخطة', 'Plan figures')} items={figures} />
      <div className="mp-columns">
        <div className="mp-column">
          {file.warnings.length > 0 && (
            <section className="mp-card mp-card--warn" aria-label={text('تنبيهات الوكيل', 'The agent’s warnings')}>
              <Warnings compact warnings={file.warnings} plans={[file]} canMove={editable} onApply={applySuggestion} />
            </section>
          )}
          {file.kind === 'monthly' ? <MonthSections plan={file} editable={editable} reload={reload} onFail={fail} /> : <>
            {file.kind === 'annual' && <AllocationCard plan={file} />}
            {(file.kind === 'seasonal' || file.kind === 'launch') && file.idea && <IdeaCard plan={file} />}
            {(file.kind === 'launch' || file.kind === 'annual') && <StagesCard plan={file} editable={editable} reload={reload} onFail={fail} />}
            {(file.kind === 'seasonal' || file.kind === 'annual') && <SharesCard plan={file} editable={editable} reload={reload} onFail={fail} />}
            <ItemsCard plan={file} editable={editable} reload={reload} onFail={fail} />
            <LinkedCard plan={file} />
          </>}
        </div>
        <aside className="mp-column mp-column--side">
          <section className="mp-card" aria-labelledby="mp-details">
            <div className="mp-card__head"><h2 id="mp-details">{text('التفاصيل', 'Details')}</h2></div>
            <dl className="mp-facts">
              <div><dt>{text('الفترة', 'Period')}</dt><dd>{rangeText(file.starts_on, file.ends_on, ar)}</dd></div>
              {file.project_name && <div><dt>{text('المشروع', 'Project')}</dt><dd><bdi>{file.project_name}</bdi></dd></div>}
              {file.project_ids.length > 0 && <div><dt>{text('المشاريع', 'Projects')}</dt><dd>{file.project_ids.map((id) => s.projectName(id)).join('، ')}</dd></div>}
              {file.parent && <div><dt>{text('تأخذ ميزانيتها من', 'Takes its budget from')}</dt><dd><Link to={s.href(`/m/plans/${file.parent.id}`)}><bdi>{planName({ name: file.parent.name }, ar)}</bdi></Link></dd></div>}
              {client && clients.length > 1 && <div><dt>{text('العميل', 'Client')}</dt><dd><bdi>{clientName(client, ar)}</bdi></dd></div>}
              {file.goal?.text && <div className="mp-facts__wide"><dt>{text('الهدف', 'Goal')}</dt><dd dir="auto">{file.goal.text}</dd></div>}
              {file.approved_at && <div><dt>{text('اعتُمدت', 'Approved')}</dt><dd>{text(`النسخة ${file.approved_version}`, `Version ${file.approved_version}`)} · {dayText(file.approved_at, ar)}</dd></div>}
            </dl>
          </section>
          <section className="mp-card" aria-labelledby="mp-versions">
            <div className="mp-card__head"><h2 id="mp-versions">{text('النسخ والتغييرات', 'Versions and changes')}</h2></div>
            {file.changes.length === 0 ? <EmptyLine message={text('لا تغييرات بعد.', 'No changes yet.')} /> : (
              <ul className="mp-changes">
                {file.changes.slice(0, 8).map((c) => (
                  <li key={c.id} className="mp-change mp-change--still">
                    <span className="mp-change__what">{text(`النسخة ${c.version}`, `Version ${c.version}`)}: {changeText(c, ar)}</span>
                    <span className="mp-change__who">{c.by_agent ? text('الوكيل', 'The agent') : (ar ? c.by_name : c.by_name_en) ?? ''}{(c.by_agent || c.by_name) && ' · '}{whenText(c.at, ar)}</span>
                    {c.reason && <span className="mp-change__why" dir="auto">{c.reason}</span>}
                    {c.has_snapshot && <button type="button" className="standard-button standard-button--quiet mp-change__compare" onClick={() => setDialog({ compare: c.id })}>{text('قارنها بالخطة الحالية', 'Compare with now')}</button>}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      </div>

      {dialog === 'details' && <DetailsDialog plan={file} annuals={annuals} onClose={() => setDialog(null)} onSaved={reload} />}
      {dialog === 'send' && <SendDialog plan={file} onClose={() => setDialog(null)} onSent={reload} />}
      {dialog === 'move' && <MoveDialog plan={file} onClose={() => setDialog(null)} onSaved={reload} />}
      {dialog && typeof dialog === 'object' && 'decide' in dialog && <DecideDialog request={dialog.decide} onClose={() => setDialog(null)} onDecided={reload} />}
      {dialog && typeof dialog === 'object' && 'compare' in dialog && <CompareDialog plan={file} changeId={dialog.compare} onClose={() => setDialog(null)} />}
      <ConfirmAction open={dialog === 'archive'} onClose={() => setDialog(null)} title={text('أرشفة الخطة', 'Archive the plan')}
        consequence={text('تخرج الخطة من الخط الزمني، وتبقى منشوراتها وحملاتها كما هي لكن دون خطة، والخطط التي تأخذ منها ميزانيتها تُفصل عنها. ولا يمكن استرجاعها بعد الأرشفة.',
          'The plan leaves the timeline; its posts and campaigns stay as they are but in no plan, and plans taking their budget from it are unlinked. An archived plan does not come back.')}
        actionLabel={text('أرشف الخطة', 'Archive plan')} onConfirm={async () => { await plansApi.archive(file.id); setDialog(null); navigate(s.href('/m/plans')); }} />
      <ConfirmAction open={dialog === 'withdraw'} onClose={() => setDialog(null)} title={text('سحب طلب الاعتماد', 'Withdraw the approval request')}
        consequence={text('يختفي الطلب من قائمة الاعتمادات، وتعود الخطة مسودة لتعدّلها وترسلها من جديد. وتُلغى ردود من أجابوا في مسار الاعتماد هذه المرة.',
          'The request leaves the approvals list and the plan goes back to a draft to change and send again. Answers given on the path in this round are dropped.')}
        actionLabel={text('اسحب الطلب', 'Withdraw request')} onConfirm={async () => { if (file.request) await approvalsApi.withdraw(file.request.id); setDialog(null); await reload(); }} />
    </div>
  );
}
