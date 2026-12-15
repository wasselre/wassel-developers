/**
 * Home's one approvals list: plans, publishing, spend and reports sent for approval (app_mkt_approval_requests), and the
 * posts and designs waiting at an approval step of their workflow, each with what is approved and what is not, why, and
 * where it stands on its client's path. A request is decided here; a post opens on its own page, where its step is.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2 } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { StatusChip } from '@/components/ui/standard/Chips';
import { TextField } from '@/components/ui/standard/Field';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { HelpButton } from '@/components/ui/standard/HelpButton';
import { Overlay } from '@/components/ui/standard/Overlay';
import { LoadingShapes } from '@/components/ui/standard/States';
import { useHas } from '@/lib/access/useAccess';
import { useMarketingClient } from '@/lib/marketingClients';
import { openTask, stepsFor } from '@/lib/marketingOS/app';
import {
  REQUEST_STATUS, SUBJECT, amount, approvalsApi, planName, plansRefusal, rangeText,
  type ApprovalRequest, type ApprovalsInbox,
} from '@/lib/marketingPlans';
import { useStudio } from '../StudioWorkspace';
import '../plans/plans.css';
import { whenText } from '../plans/PlansPage';

type Decision = 'approved' | 'changes' | 'rejected';

/** A request may carry its wording in English as well (20261224100000); without it, the English screen shows the Arabic. */
type Worded = ApprovalRequest & { title_en?: string | null; summary_en?: string | null; scope_en?: string[] | null; excludes_en?: string[] | null; reason_en?: string | null };

/** A request's title, summary, scope, what it leaves out and why, in the screen's language where the request has it. */
export function requestWords(request: ApprovalRequest, ar: boolean) {
  const r = request as Worded;
  const en = (own: string | null | undefined, arabic: string | null) => (!ar && own?.trim() ? own.trim() : arabic);
  const list = (own: string[] | null | undefined, arabic: string[]) => (!ar && own?.length ? own : arabic);
  return {
    title: r.plan ? planName(r.plan, ar) : en(r.title_en, r.title) ?? r.title,
    summary: en(r.summary_en, r.summary),
    scope: list(r.scope_en, r.scope),
    excludes: list(r.excludes_en, r.excludes),
    reason: en(r.reason_en, r.reason),
  };
}

/** Notes the system writes when it closes a request itself, said in the screen's language. A person's own note stays as written. */
const SYSTEM_NOTES: Record<string, [string, string]> = {
  replaced: ['حلّ محلّه طلب أحدث', 'Replaced by a newer request'],
  'plan changed': ['تغيّرت الخطة بعد إرسالها', 'The plan changed after it was sent'],
};
export function decisionNote(note: string | null, ar: boolean): string | null {
  const own = note?.trim();
  if (!own) return null;
  const known = SYSTEM_NOTES[own];
  return known ? known[ar ? 0 : 1] : own;
}

/** Work the agent sent has nobody to go back to. */
const AGENT_TURN_DOWN: [string, string] = ['الرفض ينهي الطلب ولا يُعتمد العمل.', 'Turning it down ends the request, and the work is not approved.'];

/** What turning a request down does, for each kind of work. */
const TURN_DOWN: Record<ApprovalRequest['subject'], [string, string]> = {
  plan: ['الرفض ينهي الطلب ويعيد الخطة مسودة.', 'Turning it down ends the request and returns the plan to a draft.'],
  content: ['الرفض يعيد المحتوى إلى من أرسله مع ملاحظتك، ليعدّله ويرسله من جديد.', 'Turning it down sends the content back to whoever sent it, with your note, to fix and send again.'],
  publishing: ['الرفض يعيد المنشور إلى من أرسله مع ملاحظتك، ليعدّله ويرسله من جديد.', 'Turning it down sends the post back to whoever sent it, with your note, to fix and send again.'],
  spend: ['الرفض ينهي الطلب ولا تُعتمد الميزانية ولا الحملة المقترحة.', 'Turning it down ends the request, and neither the budget nor the proposed campaign is approved.'],
  report: ['الرفض يعيد التقرير إلى من أعدّه مع ملاحظتك، ليعدّله ويرسله من جديد.', 'Turning it down sends the report back to whoever prepared it, with your note, to fix and send again.'],
};

/** Where a request opens: its plan, post or campaign. */
function requestLink(r: ApprovalRequest): string | null {
  if (r.link) return r.link;
  if (r.subject === 'plan') return `/m/plans/${r.subject_id}`;
  if (r.subject === 'content' || r.subject === 'publishing') return `/m/content/${r.subject_id}`;
  if (r.subject === 'spend') return `/m/campaigns/${r.subject_id}`;
  return null;
}

/** Deciding one request: what it covers and leaves out, why, the path so far, then approve, ask for changes or turn down. */
export function DecideDialog({ request: r, onClose, onDecided }: { request: ApprovalRequest; onClose: () => void; onDecided: () => Promise<void> }) {
  const s = useStudio();
  const { ar, text } = s;
  const [decision, setDecision] = useState<Decision>('approved');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const needsNote = decision !== 'approved';
  const submit = async () => {
    if (needsNote && !note.trim()) { setError(text('اكتب السبب ليعرف المرسل ما يجب تعديله.', 'Say why, so whoever sent it knows what to change.')); return; }
    setBusy(true); setError('');
    try { await approvalsApi.decide(r.id, decision, note.trim() || null); await onDecided(); onClose(); }
    catch (e) { setError(plansRefusal(e, ar, ['لم يُحفظ قرارك. حاول مرة أخرى.', 'Your decision was not saved. Try again.'])); }
    finally { setBusy(false); }
  };
  const label = decision === 'approved' ? text('اعتمد', 'Approve') : decision === 'changes' ? text('اطلب التعديلات', 'Ask for changes') : text('ارفض', 'Turn down');
  const link = requestLink(r);
  const words = requestWords(r, ar);
  const title = words.title;
  return (
    <Overlay open onClose={() => { if (!busy) onClose(); }} title={text(`${SUBJECT[r.subject][0]}: ${title}`, `${SUBJECT[r.subject][1]}: ${title}`)} size="wide"
      primary={{ label, busy, onClick: submit }} secondary={{ label: text('إلغاء', 'Cancel'), onClick: onClose }}>
      <div className="mp-form">
        <p className="mp-form__fixed">
          {r.plan && <>{text(`النسخة ${r.plan.version}`, `Version ${r.plan.version}`)} · {rangeText(r.plan.starts_on, r.plan.ends_on, ar)} · </>}
          {r.amount != null && <><bdi>{amount(r.amount, ar)}</bdi> · </>}
          {r.project_name && <><bdi>{r.project_name}</bdi> · </>}
          {r.by_agent ? text('أرسله الوكيل', 'Sent by the agent') : text(`أرسله ${r.requested_by_name ?? ''}`, `Sent by ${r.requested_by_name_en ?? r.requested_by_name ?? ''}`)} · {whenText(r.requested_at, ar)}
        </p>
        {/* A plan's request carries its kind as its summary, already said in the title. */}
        {words.summary && !r.plan && <p dir="auto">{words.summary}</p>}
        <div className="mp-decide">
          <div><h3 className="mp-form__group">{text('ما يشمله الاعتماد', 'What this approves')}</h3>
            {words.scope.length ? <ul className="mp-decide__list">{words.scope.map((x) => <li key={x} dir="auto">{x}</li>)}</ul> : <p className="mp-form__hint">{text('الخطة كما هي في نسختها المرسلة.', 'The plan as it is in the version sent.')}</p>}</div>
          {words.excludes.length > 0 && <div><h3 className="mp-form__group">{text('ما لا يشمله', 'What it does not approve')}</h3>
            <ul className="mp-decide__list">{words.excludes.map((x) => <li key={x} dir="auto">{x}</li>)}</ul></div>}
        </div>
        {words.reason && (r.plan || words.reason !== words.summary) && <p className="mp-form__hint"><strong>{text('السبب: ', 'Why: ')}</strong><span dir="auto">{words.reason}</span></p>}
        {r.state.path && r.state.steps.length > 0 && (
          <ol className="mp-path" aria-label={text('مسار الاعتماد', 'Approval path')}>
            {r.state.steps.map((st, i) => (
              <li key={i} data-done={st.decision ? true : undefined} data-now={i + 1 === r.state.next_step || undefined}>
                <span>{(ar ? st.name : st.name_en ?? st.name) ?? text('صاحب الخطوة', 'Step owner')}</span>
                {st.decision && <span className="mp-path__by">{st.decided_by_name ?? ''}{st.decided_at && ` · ${whenText(st.decided_at, ar)}`}</span>}
                {!st.decision && i + 1 === r.state.next_step && <StatusChip tone="sand">{text('دورك الآن', 'Your turn')}</StatusChip>}
              </li>
            ))}
          </ol>
        )}
        {link && <p><Link to={s.href(link)} onClick={onClose}>{text('افتحه لترى التفاصيل كاملة', 'Open it to see it in full')}</Link></p>}
        <ChoiceButtons label={text('قرارك', 'Your decision')} value={decision} onChange={(v) => { setDecision(v as Decision); setError(''); }}
          options={[{ value: 'approved', label: text('اعتماد', 'Approve') }, { value: 'changes', label: text('طلب تعديلات', 'Ask for changes') }, { value: 'rejected', label: text('رفض', 'Turn down') }]} />
        <TextField label={needsNote ? text('السبب *', 'Why *') : text('ملاحظة', 'Note')} value={note} onChange={setNote} textarea rows={3} optional={!needsNote}
          hint={decision === 'rejected' ? text(...(r.by_agent && r.subject !== 'plan' && r.subject !== 'spend' ? AGENT_TURN_DOWN : TURN_DOWN[r.subject])) : undefined} />
        {error && <p className="mp-form__error" role="alert">{error}</p>}
      </div>
    </Overlay>
  );
}

interface Row { key: string; title: string; kind: string; meta: string; to: string | null; request?: ApprovalRequest; mine: boolean }

/** Home's approvals card. Hidden without `approvals.view`. */
export function ApprovalsCard() {
  const s = useStudio();
  const { ar, text, data, userId } = s;
  const { clientId } = useMarketingClient();
  const canView = useHas('marketing', 'approvals.view');
  const [inbox, setInbox] = useState<ApprovalsInbox | null>(null);
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  const [deciding, setDeciding] = useState<ApprovalRequest | null>(null);
  const [all, setAll] = useState(false);
  const ticket = useRef(0);
  const read = useCallback(async () => {
    const mine = ++ticket.current;
    try {
      const next = await approvalsApi.inbox(clientId);
      if (mine === ticket.current) { setInbox(next); setFailure(null); }
      return true;
    } catch (e) {
      console.error('[marketing] approvals', e);
      if (mine === ticket.current) setFailure((was) => ({ message: plansRefusal(e, ar, ['تعذّر التحقق مما ينتظر الاعتماد.', 'What waits for approval could not be checked.']), attempt: (was?.attempt ?? 0) + 1 }));
      return false;
    }
  }, [clientId, ar]);
  useEffect(() => { if (!canView) return undefined; void read(); return () => { ticket.current += 1; }; }, [read, canView, data]);
  if (!canView) return null;

  const clientOf = (row: unknown) => (row as { mkt_client_id?: string | null }).mkt_client_id ?? null;
  // Posts and designs at an approval step of their workflow, for this client.
  const contentRows: Row[] = data.content.filter((c) => (!clientId || clientOf(c) === clientId) && (!s.project || c.project_id === s.project)).flatMap((c) => {
    const task = openTask(c, data.tasks);
    const step = task && stepsFor(c, data.versions).find((st) => st.key === task.step_key);
    if (!task || !step?.is_approval) return [];
    return [{ key: `c${c.id}`, title: c.title, kind: text('محتوى', 'Content'), to: `/m/content/${c.id}`, mine: !task.assignee_user_id || task.assignee_user_id === userId,
      meta: [ar ? step.label_ar : step.label_en, c.project_id ? s.projectName(c.project_id) : ''].filter(Boolean).join(' · ') }];
  });
  const requestRows: Row[] = (inbox?.waiting ?? []).filter((r) => !s.project || !r.project_id || r.project_id === s.project).map((r) => ({
    key: r.id, title: requestWords(r, ar).title, kind: text(...SUBJECT[r.subject]), to: requestLink(r), request: r, mine: r.state.can_decide,
    meta: [r.amount != null ? amount(r.amount, ar) : '', r.project_name ?? '', r.by_agent ? text('من الوكيل', 'From the agent') : (ar ? r.requested_by_name : r.requested_by_name_en ?? r.requested_by_name) ?? '', whenText(r.requested_at, ar)].filter(Boolean).join(' · '),
  }));
  const rows = [...requestRows.filter((r) => r.mine), ...contentRows.filter((r) => r.mine), ...requestRows.filter((r) => !r.mine), ...contentRows.filter((r) => !r.mine)];
  const shown = all ? rows : rows.slice(0, 6);
  const decided = (inbox?.decided ?? []).slice(0, 3);

  return (
    <section className="mw-home-card" aria-labelledby="mw-approvals">
      <div className="mw-home-card__head">
        <div className="mw-home-card__title"><h2 id="mw-approvals">{text('الاعتمادات', 'Approvals')}</h2>
          <HelpButton topic={text('الاعتمادات', 'Approvals')}><p>{text('كل ما ينتظر اعتمادًا في مكان واحد: الخطط والمحتوى والنشر والإنفاق. ما ينتظر قرارك يأتي أولًا، وما ينتظر غيرك بعده لتعرف أين يقف.',
            'Everything waiting for approval in one place: plans, content, publishing and spend. What waits on you comes first; what waits on others follows, so you know where it stands.')}</p></HelpButton></div>
      </div>
      {failure ? (
        <FailureBanner placement="in-place" attempt={failure.attempt} message={failure.message} onRetry={async () => { if (!await read()) throw new Error('marketing_approvals_read_refused'); }} />
      ) : inbox === null ? <LoadingShapes variant="list" rows={3} label={text('جارٍ التحقق مما ينتظر الاعتماد', 'Checking what waits for approval')} /> : (
        <>
          {rows.length === 0 && <p className="mw-home__calm"><CheckCircle2 aria-hidden /> {text('لا شيء ينتظر الاعتماد.', 'Nothing is waiting for approval.')}</p>}
          {rows.length > 0 && (
            <ul className="mp-approvals">
              {shown.map((row) => (
                <li key={row.key} className="mp-approval" data-mine={row.mine || undefined}>
                  <span className="mp-approval__text">
                    <span className="mp-approval__title"><StatusChip tone="quiet">{row.kind}</StatusChip> {row.to ? <Link to={s.href(row.to)}><bdi>{row.title}</bdi></Link> : <bdi>{row.title}</bdi>}</span>
                    {row.meta && <span className="mp-approval__meta">{row.meta}</span>}
                    {!row.mine && <span className="mp-approval__meta">{text('بانتظار غيرك', 'Waiting on someone else')}</span>}
                  </span>
                  {row.mine && (row.request
                    ? <Button tone="secondary" onClick={() => setDeciding(row.request!)}>{text('راجع وقرّر', 'Review')}</Button>
                    : row.to && <Link className="standard-button standard-button--secondary" to={s.href(row.to)}>{text('راجع', 'Review')}</Link>)}
                </li>
              ))}
            </ul>
          )}
          {!all && rows.length > shown.length && <div className="mw-home__more"><Button tone="quiet" onClick={() => setAll(true)}>{text('عرض المزيد', 'Show more')} ({rows.length - shown.length})</Button></div>}
          {decided.length > 0 && (
            <details className="mp-decided">
              <summary>{text('ما قُرّر مؤخرًا', 'Decided lately')}</summary>
              <ul className="mp-approvals">{decided.map((r) => {
                const [la, le, tone] = REQUEST_STATUS[r.status];
                return <li key={r.id} className="mp-approval"><span className="mp-approval__text">
                  <span className="mp-approval__title"><bdi>{requestWords(r, ar).title}</bdi> <StatusChip tone={tone}>{ar ? la : le}</StatusChip></span>
                  <span className="mp-approval__meta">{[(ar ? r.decided_by_name : r.decided_by_name_en ?? r.decided_by_name) ?? '', r.decided_at ? whenText(r.decided_at, ar) : '', decisionNote(r.decision_note, ar) ?? ''].filter(Boolean).join(' · ')}</span>
                </span></li>;
              })}</ul>
            </details>
          )}
        </>
      )}
      {deciding && <DecideDialog request={deciding} onClose={() => setDeciding(null)} onDecided={async () => { await read(); }} />}
    </section>
  );
}
