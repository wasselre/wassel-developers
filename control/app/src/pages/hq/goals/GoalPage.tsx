// One goal: the full end goal (and how it was worded before), the done-when checks, today's update and the log,
// its status, links and the asks added to it. Whoever manages goals also creates, edits, finishes and deletes it.
// One main button per state (P1.2): "Save today's update" on a goal, "Create/Save the goal" in the form.
import { ArrowLeft, ArrowRight, ExternalLink, Plus, Trash2 } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { loadWorkspaces, type DevWorkspace } from '../../../data/dev';
import type { HqSource } from '../../../data/hq';
import {
  WORKING_STATUSES, addDays, confirmGoal, deleteCheck, deleteGoal, linkGoal, loadGoal, loadGoals, loadTeam, postUpdate, saveCheck, saveGoal,
  setGoalStatus, shortName, tickCheck, unlinkGoal, type GoalDetail, type GoalLink, type GoalPerson, type GoalStatus,
} from '../../../data/goals';
import { formatDay, useHqText } from '../../../hqI18n';
import { formatNumber } from '../../../i18n';
import { HqLink, type Navigate } from '../routes';
import { Busy, Chip, Choices, Empty, Loaded, Notice, PageTitle, TextField, card, dangerStyle, mainButton, useLoad } from '../ui';
import { ConfirmAction, Meta, PickOne, Section, formatDate, toLines, useRefusal, useT } from '../dev/devUi';
import { dangerButton, DayField, dayValid, DoneNotice, GoalFlags, goalStatusWords, outlineButton, q, quietButton, UpdateEntry, useDayWords, useDueWords, useEventWords, useMoveWords, Why, type Done } from './goalUi';

export default function GoalPage({ source, id, navigate }: { source: HqSource; id: string; navigate: Navigate }) {
  if (id === 'new') return <NewGoal source={source} navigate={navigate} />;
  return <ExistingGoal source={source} id={id} navigate={navigate} />;
}

function BackLink({ navigate }: { navigate: Navigate }) {
  const T = useT();
  const { language } = useHqText();
  const Icon = language === 'ar' ? ArrowRight : ArrowLeft;
  return (
    <HqLink to={{ name: 'goals' }} navigate={navigate} className={`${quietButton} -ms-4`}>
      <Icon aria-hidden="true" size={18} />{T('كل الأهداف', 'All goals')}
    </HqLink>
  );
}

/** A wide screen (two columns) or a phone (one column, today's update first). */
function useWide(): boolean {
  const query = '(min-width: 1024px)';
  const [wide, setWide] = useState(() => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const list = window.matchMedia(query);
    const change = () => setWide(list.matches);
    list.addEventListener?.('change', change);
    return () => list.removeEventListener?.('change', change);
  }, []);
  return wide;
}

/** The team, the workspaces and today's date for the forms. */
function useFormData(source: HqSource) {
  return useLoad(async () => {
    const [list, team, spaces] = await Promise.all([loadGoals(source), loadTeam(source), loadWorkspaces(source)]);
    return { today: list.today, me: list.me, team, spaces };
  }, [source]);
}

function NewGoal({ source, navigate }: { source: HqSource; navigate: Navigate }) {
  const T = useT();
  const [state, reload] = useFormData(source);
  return (
    <>
      <BackLink navigate={navigate} />
      <PageTitle title={T('هدف جديد', 'New goal')} hint={T('اكتب ما نبنيه وشكل النهاية كاملاً بكلام بسيط، حتى لا ننسى إلى أين نذهب.', 'Write what we are building and the full picture of done in plain words, so we do not forget where we are going.')} />
      <Loaded state={state} onRetry={reload}>{({ today, team, spaces }) => (
        <div className="mt-6 max-w-3xl">
          <GoalForm source={source} today={today} team={team} spaces={spaces} onSaved={(goalId) => navigate({ name: 'goal', id: goalId })} onCancel={() => navigate({ name: 'goals' })} />
        </div>
      )}</Loaded>
    </>
  );
}

function GoalForm({ source, today, team, spaces, goal, onSaved, onCancel }: {
  source: HqSource; today: string; team: GoalPerson[]; spaces: DevWorkspace[]; goal?: GoalDetail; onSaved: (id: string) => void; onCancel: () => void;
}) {
  const T = useT();
  const { language } = useHqText();
  const refusal = useRefusal();
  const [title, setTitle] = useState(goal?.title ?? '');
  const [endGoal, setEndGoal] = useState(goal?.endGoal ?? '');
  const [checks, setChecks] = useState('');
  const [owner, setOwner] = useState(goal?.ownerId ?? '');
  const [helpers, setHelpers] = useState<string[]>(goal?.helpers.map((h) => h.userId) ?? []);
  const [start, setStart] = useState(goal?.startOn ?? today);
  const [target, setTarget] = useState(goal ? goal.targetOn ?? '' : addDays(today, 30));
  const [workspace, setWorkspace] = useState(goal?.workspace ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [left, setLeft] = useState<{ title?: boolean; end?: boolean }>({});
  const checkLines = toLines(checks);
  const titleBad = title.trim().length < 2;
  const endBad = endGoal.trim().length < 10;
  const startOk = dayValid(start, today, { allowPast: true });
  const targetOk = dayValid(target, today, { optional: true, allowPast: true }) && (!target.trim() || !startOk || target.trim() >= start.trim());
  const reason = title.trim().length < 2 ? T('اكتب اسم الهدف (حرفان على الأقل).', 'Write the goal’s name (at least 2 characters).')
    : endGoal.trim().length < 10 ? T('اكتب الهدف النهائي (10 أحرف على الأقل).', 'Write the end goal (at least 10 characters).')
    : !owner ? T('اختر المسؤول عن الهدف.', 'Choose who is responsible.')
    : !startOk ? T('اكتب تاريخ البدء بالشكل 2026-12-15.', 'Type the start date as 2026-12-15.')
    : !targetOk ? T('التاريخ المستهدف بالشكل 2026-12-15، في يوم البدء أو بعده.', 'The target date as 2026-12-15, on or after the start date.')
    : checkLines.length > 12 ? T('12 نقطة على الأكثر في «ينتهي عندما».', 'At most 12 done-when checks.') : null;
  const save = async () => {
    setBusy(true); setError('');
    try {
      const saved = await saveGoal(source, {
        ...(goal ? { id: goal.id, version: goal.version } : { checks: checkLines }),
        title: title.trim(), endGoal: endGoal.trim(), ownerId: owner, helpers: helpers.filter((h) => h !== owner),
        startOn: start.trim(), targetOn: target.trim() || null, workspace: workspace || null,
      });
      onSaved(saved.id);
    } catch (failure) {
      setError(refusal(failure));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className={`${card} space-y-4 p-4 sm:p-5`} onSubmit={(event) => { event.preventDefault(); if (!reason && !busy) void save(); }}>
      <div onBlur={() => setLeft((was) => ({ ...was, title: true }))}>
        <TextField id="goal-title" label={T('الاسم', 'Name')} value={title} onChange={setTitle} invalid={left.title && titleBad}
          hint={left.title && titleBad ? T('الاسم قصير: اكتب حرفين على الأقل.', 'The name is too short: write at least 2 characters.') : T('مثال: واتساب عبر Meta API', 'For example: WhatsApp through the Meta API')} />
      </div>
      <div onBlur={() => setLeft((was) => ({ ...was, end: true }))}>
      <TextField id="goal-end" label={T('الهدف النهائي', 'End goal')} multiline value={endGoal} onChange={setEndGoal} invalid={left.end && endBad}
        hint={left.end && endBad ? T('الهدف النهائي قصير: صف شكل النهاية في 10 أحرف على الأقل.', 'The end goal is too short: describe what done looks like in at least 10 characters.') : goal ? T('إن غيّرته يبقى النص القديم محفوظاً ويظهر للجميع. 10 أحرف على الأقل.', 'If you change it, the old words are kept and shown to everyone. At least 10 characters.') : T('الصورة الكاملة للنهاية: ماذا يستطيع العميل أو الفريق أن يفعل عندما ينتهي؟ 10 أحرف على الأقل.', 'The full picture of done: what can the client or the team do once it is finished? At least 10 characters.')} />
      </div>
      {!goal && (
        <TextField id="goal-checks" label={T('ينتهي عندما (نقطة في كل سطر)', 'Done when (one check per line)')} multiline value={checks} onChange={setChecks}
          hint={checkLines.length > 0 && (checkLines.length < 3 || checkLines.length > 6)
            ? T(`كتبت ${checkLines.length}. المتفق عليه من 3 إلى 6 نقاط.`, `You wrote ${checkLines.length}. The agreed range is 3 to 6 checks.`)
            : T('من 3 إلى 6 نقاط تقيس التقدّم. مثال: ربط رقم تجريبي.', '3 to 6 checks that measure progress. For example: test number connected.')} />
      )}
      <PickOne id="goal-owner" label={T('المسؤول (شخص واحد)', 'Responsible (one person)')} value={owner} onChange={setOwner}
        options={team.map((p) => ({ value: p.userId, label: shortName(p.email) }))} />
      <fieldset>
        <legend className="mb-2 text-sm font-bold text-brand-earth">{T('من يساعد (اختياري)', 'Who helps (optional)')}</legend>
        <div className="flex flex-wrap gap-2">
          {team.filter((p) => p.userId !== owner).map((p) => {
            const on = helpers.includes(p.userId);
            return (
              <button key={p.userId} type="button" aria-pressed={on} onClick={() => setHelpers(on ? helpers.filter((h) => h !== p.userId) : [...helpers, p.userId])}
                className={`min-h-11 rounded-xl border px-4 py-2 text-base font-bold text-brand-earth focus-visible:outline-2 focus-visible:outline-brand-earth sm:min-h-10 ${on ? 'border-2 border-brand-copper bg-brand-sand' : 'border-brand-earth/30 bg-white'}`}>
                <bdi>{shortName(p.email)}</bdi>
              </button>
            );
          })}
          {team.filter((p) => p.userId !== owner).length === 0 && <p className="text-base text-brand-earth">{T('لا أحد غيره في الفريق.', 'No one else in the team.')}</p>}
        </div>
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-2">
        <DayField id="goal-start" label={T('تاريخ البدء', 'Start date')} value={start} onChange={setStart} today={today} allowPast starting />
        <DayField id="goal-target" label={T('التاريخ المستهدف (اختياري)', 'Target date (optional)')} value={target} onChange={setTarget} today={today} allowPast optional />
      </div>
      <PickOne id="goal-workspace" label={T('مساحة العمل (اختياري)', 'Workspace (optional)')} value={workspace} onChange={setWorkspace} emptyLabel={T('بلا مساحة محدّدة', 'No particular workspace')}
        options={spaces.map((s) => ({ value: s.key, label: language === 'ar' ? s.nameAr : s.nameEn }))} />
      {error && <Notice tone="danger">{error}</Notice>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={mainButton} disabled={Boolean(reason) || busy} aria-disabled={busy || undefined}>
          <Busy busy={busy}>{goal ? T('حفظ الهدف', 'Save the goal') : T('أنشئ الهدف', 'Create the goal')}</Busy>
        </button>
        <button type="button" className={quietButton} onClick={onCancel}>{T('إلغاء', 'Cancel')}</button>
      </div>
      <Why reason={reason} />
    </form>
  );
}

function ExistingGoal({ source, id, navigate }: { source: HqSource; id: string; navigate: Navigate }) {
  const T = useT();
  const [state, reload, , refresh] = useLoad(async () => {
    const [goal, list] = await Promise.all([loadGoal(source, id), loadGoals(source, { status: 'finished' })]);
    return { goal, today: list.today };
  }, [source, id]);
  return (
    <>
      <BackLink navigate={navigate} />
      <Loaded state={state} onRetry={reload} missing={
        <Empty title={T('هذا الهدف لم يعد موجوداً', 'This goal no longer exists')} hint={T('ربما حُذف. ارجع إلى كل الأهداف.', 'It may have been deleted. Go back to all goals.')}
          action={<HqLink className={outlineButton} navigate={navigate} to={{ name: 'goals' }}>{T('كل الأهداف', 'All goals')}</HqLink>} />
      }>{({ goal, today }) => (
        <GoalView source={source} goal={goal} today={today} navigate={navigate} reload={refresh} />
      )}</Loaded>
    </>
  );
}

function GoalView({ source, goal, today, navigate, reload }: { source: HqSource; goal: GoalDetail; today: string; navigate: Navigate; reload: () => void }) {
  const T = useT();
  const { language } = useHqText();
  const due = useDueWords();
  const wide = useWide();
  const [editing, setEditing] = useState(false);
  const [form, reloadForm] = useFormData(source);
  const { moves, movesEn } = useMoveWords();
  const [confirmedDraft, setConfirmedDraft] = useState(false);
  const space = form.kind === 'ready' && goal.workspace ? form.data.spaces.find((w) => w.key === goal.workspace) : undefined;
  const workspaceName = space ? (language === 'ar' ? space.nameAr : space.nameEn) : null;
  const finished = goal.status === 'done' || goal.status === 'dropped';
  if (editing) {
    return (
      <>
        <PageTitle title={T(`تعديل «${q(goal.title)}»`, `Edit “${q(goal.title)}”`)} />
        <Loaded state={form} onRetry={reloadForm}>{({ team, spaces }) => (
          <div className="mt-6 max-w-3xl">
            <GoalForm source={source} today={today} team={team} spaces={spaces} goal={goal} onSaved={() => { setEditing(false); reload(); }} onCancel={() => setEditing(false)} />
          </div>
        )}</Loaded>
      </>
    );
  }
  const update = !finished ? <TodayUpdate key="update" source={source} goal={goal} onPosted={reload} /> : null;
  const details: ReactNode[] = [
    <EndGoal key="end" goal={goal} />,
    <Checks key="checks" source={source} goal={goal} onChanged={reload} />,
    <StatusBox key="status" source={source} goal={goal} onChanged={reload} />,
    <Links key="links" source={source} goal={goal} navigate={navigate} onChanged={reload} />,
    goal.asks.length > 0 ? (
      <Section key="asks" title={T('طلبات أُضيفت إليه', 'Asks added to it')}>
        <ul className="space-y-2">{goal.asks.map((ask) => <li key={ask.id} className="text-base leading-7"><bdi>{ask.title}</bdi> <span className="text-sm text-brand-earth">· {formatDate(ask.decidedAt, language)}</span></li>)}</ul>
      </Section>
    ) : null,
    goal.canManage ? <DeleteGoal key="delete" source={source} goal={goal} navigate={navigate} /> : null,
  ];
  const log = <Log key="log" source={source} goal={goal} today={today} onChanged={reload} />;
  return (
    <>
      <PageTitle title={q(goal.title)} actions={goal.canManage ? <button type="button" className={outlineButton} onClick={() => setEditing(true)}>{T('تعديل الهدف', 'Edit the goal')}</button> : undefined} />
      <div className="mt-3 flex flex-wrap gap-1.5"><GoalFlags goal={goal} /></div>
      {goal.draft && <DraftBanner source={source} goal={goal} onConfirmed={() => { setConfirmedDraft(true); reload(); }} />}
      {!goal.draft && confirmedDraft && <div className="mt-4"><Notice tone="success">{T('أكّدنا المسودة: صار هدفاً متفقاً عليه.', 'Draft confirmed: it is now an agreed goal.')}</Notice></div>}
      <Meta className="mt-2 text-base text-brand-earth" parts={[
        goal.ownerEmail ? T(`المسؤول: ${shortName(goal.ownerEmail)}`, `Responsible: ${shortName(goal.ownerEmail)}`) : T('بلا مسؤول', 'No one responsible'),
        workspaceName && T(`مساحة العمل: ${workspaceName}`, `Workspace: ${workspaceName}`),
        goal.helpers.length > 0 && T(`يساعد: ${goal.helpers.map((h) => shortName(h.email)).join('، ')}`, `Helping: ${goal.helpers.map((h) => shortName(h.email)).join(', ')}`),
        T(`بدأ ${formatDay(goal.startOn, language)}`, `Started ${formatDay(goal.startOn, language)}`),
        due(goal),
        goal.targetMoves > 0 && T(`تغيّر الموعد ${moves(goal.targetMoves)}`, `Target moved ${movesEn(goal.targetMoves)}`),
      ]} />
      {wide ? (
        <div className="mt-6 grid grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] items-start gap-5">
          <div className="min-w-0 space-y-5">{details}</div>
          <div className="min-w-0 space-y-5">{update}{log}</div>
        </div>
      ) : (
        // On a phone the day's job comes first: today's update, then the goal, then the log.
        <div className="mt-6 space-y-5">{update}{details}{log}</div>
      )}
    </>
  );
}


function EndGoal({ goal }: { goal: GoalDetail }) {
  const T = useT();
  const { language } = useHqText();
  const count = goal.endGoalHistory.length;
  return (
    <Section title={T('الهدف النهائي', 'End goal')}>
      <p dir="auto" className="whitespace-pre-line text-start text-lg leading-8">{goal.endGoal}</p>
      {count > 0 && (
        <details className="mt-3 rounded-xl border border-brand-earth/15 px-3">
          <summary className="min-h-11 cursor-pointer py-2 text-base font-bold text-brand-earth">
            {T(`تغيّر الهدف ${count === 1 ? 'مرة واحدة' : count === 2 ? 'مرتين' : `${count} مرات`} · عرض النص القديم`, `End goal changed ${count === 1 ? 'once' : `${count} times`} · see the old words`)}
          </summary>
          <ol className="space-y-3 pb-3">
            {goal.endGoalHistory.map((h, index) => (
              <li key={index} className="text-base leading-7">
                <p className="text-sm text-brand-earth">{formatDate(h.at, language)} · <bdi>{shortName(h.byEmail)}</bdi></p>
                <p><strong>{T('كان:', 'Was:')}</strong> <bdi>{h.oldText}</bdi></p>
              </li>
            ))}
          </ol>
        </details>
      )}
    </Section>
  );
}

function Checks({ source, goal, onChanged }: { source: HqSource; goal: GoalDetail; onChanged: () => void }) {
  const T = useT();
  const refusal = useRefusal();
  const [adding, setAdding] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const finished = goal.status === 'done' || goal.status === 'dropped';
  const run = async (key: string, work: () => Promise<unknown>) => {
    setBusy(key); setError('');
    try { await work(); onChanged(); } catch (failure) { setError(refusal(failure)); } finally { setBusy(''); }
  };
  const total = goal.checkList.length;
  return (
    <Section title={T('ينتهي عندما', 'Done when')}>
      {total === 0 && <p className="text-base text-brand-earth">{T('لا نقاط بعد. المتفق عليه من 3 إلى 6 نقاط.', 'No checks yet. The agreed range is 3 to 6.')}</p>}
      {total > 0 && (total < 3 || total > 6) && <p className="mb-2 text-sm text-brand-earth">{T(`${total} نقاط. المتفق عليه من 3 إلى 6.`, `${total} checks. The agreed range is 3 to 6.`)}</p>}
      <ul className="space-y-1">
        {goal.checkList.map((check) => (
          <li key={check.id} className="flex flex-wrap items-center justify-between gap-2">
            <label className="flex min-h-11 items-center gap-3 text-base">
              <input type="checkbox" className="size-5 accent-[#6B4226]" checked={check.done} disabled={Boolean(busy) || finished}
                onChange={(event) => run(check.id, () => tickCheck(source, check.id, event.target.checked))} />
              <bdi className={check.done ? 'text-brand-earth line-through' : ''}>{check.title}</bdi>
            </label>
            {goal.canManage && !finished && (
              <ConfirmAction label={<><Trash2 aria-hidden="true" size={18} /><span className="sr-only">{T(`احذف «${q(check.title)}»`, `Remove “${q(check.title)}”`)}</span></>}
                warning={T(`تُحذف النقطة «${q(check.title)}» من «ينتهي عندما». لا يمكن التراجع.`, `“${q(check.title)}” leaves the done-when list. This cannot be undone.`)}
                confirmLabel={T('احذف النقطة', 'Remove the check')} busy={Boolean(busy)}
                onConfirm={() => run(check.id, () => deleteCheck(source, check.id))} />
            )}
          </li>
        ))}
      </ul>
      {goal.canManage && !finished && (
        <div className="mt-3 space-y-2">
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-0 flex-1"><TextField id="check-new" label={T('نقطة جديدة', 'A new check')} value={adding} onChange={setAdding} /></div>
            <button type="button" className={outlineButton} disabled={Boolean(busy) || adding.trim().length < 2}
              onClick={() => run('new', async () => { await saveCheck(source, { goalId: goal.id, title: adding.trim() }); setAdding(''); })}>
              <Plus aria-hidden="true" size={18} />{T('أضف النقطة', 'Add the check')}
            </button>
          </div>
          <Why reason={adding.length > 0 && adding.trim().length < 2 ? T('النقطة حرفان على الأقل.', 'A check needs at least 2 characters.') : null} />
        </div>
      )}
      {error && <div className="mt-2"><Notice tone="danger">{error}</Notice></div>}
    </Section>
  );
}

const openChecks = (goal: GoalDetail) => goal.checkList.filter((c) => !c.done);

/** The done-when checks not ticked yet, said where someone is about to call the goal finished. */
function OpenChecks({ goal }: { goal: GoalDetail }) {
  const T = useT();
  const { language } = useHqText();
  const open = openChecks(goal);
  if (open.length === 0) return null;
  const n = (v: number) => formatNumber(v, language);
  return (
    <div className="rounded-xl px-4 py-2 text-base leading-7" style={{ backgroundColor: '#F6DED8', color: '#8E2F22' }}>
      <p className="font-bold">{T(`${n(open.length)} من ${n(goal.checkList.length)} نقاط لم تتحقق بعد:`, `${n(open.length)} of ${n(goal.checkList.length)} checks are not ticked yet:`)}</p>
      <ul className="list-disc ps-5">{open.map((c) => <li key={c.id}><bdi>{c.title}</bdi></li>)}</ul>
    </div>
  );
}

/** A goal Claude proposed: a manager reads it and confirms it as it stands, or edits it (saving confirms it too). */
function DraftBanner({ source, goal, onConfirmed }: { source: HqSource; goal: GoalDetail; onConfirmed: () => void }) {
  const T = useT();
  const refusal = useRefusal();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <div className={`${card} mt-4 space-y-2 border-brand-copper p-4`}>
      <p className="text-base font-bold leading-7">{T('مسودة كتبها Claude', 'A draft written by Claude')}</p>
      <p className="text-base leading-7">{goal.canManage
        ? T('راجع الهدف النهائي ونقاط «ينتهي عندما» والمسؤول والموعد. عدّل ما يلزم بزر «تعديل الهدف»، أو أكّده كما هو.', 'Check the end goal, the done-when checks, who is responsible and the date. Change what is needed with “Edit the goal”, or confirm it as it is.')
        : T('ينتظر تأكيد من يدير الأهداف.', 'Waiting for whoever manages goals to confirm it.')}</p>
      {goal.canManage && (
        <button type="button" className={outlineButton} disabled={busy} aria-disabled={busy || undefined}
          onClick={async () => { setBusy(true); setError(''); try { await confirmGoal(source, goal.id); onConfirmed(); } catch (failure) { setError(refusal(failure)); } finally { setBusy(false); } }}>
          <Busy busy={busy}>{T('أكّد المسودة كما هي', 'Confirm the draft as it is')}</Busy>
        </button>
      )}
      {error && <Notice tone="danger">{error}</Notice>}
    </div>
  );
}

function StatusBox({ source, goal, onChanged }: { source: HqSource; goal: GoalDetail; onChanged: () => void }) {
  const T = useT();
  const { language } = useHqText();
  const refusal = useRefusal();
  const [note, setNote] = useState('');
  const [finishing, setFinishing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<Done>(null);
  const finished = goal.status === 'done' || goal.status === 'dropped';
  const change = async (status: GoalStatus, withNote?: string) => {
    const before = goal.status;
    const beforeNote = goal.doneNote;
    setBusy(true); setError('');
    try {
      await setGoalStatus(source, goal.id, status, withNote, goal.version);
      setFinishing(false); setNote('');
      // Every status change can be taken back; going back from done or dropped is reopening, which managers do.
      const canUndo = !(status === 'done' || status === 'dropped') || goal.canManage;
      setDone({
        text: T(`غيّرنا الحالة إلى «${q(goalStatusWords[status][0])}».`, `Status changed to “${q(goalStatusWords[status][1])}”.`),
        // Back to done needs its confirmation note again: the one it had.
        undo: canUndo ? async () => { await setGoalStatus(source, goal.id, before, before === 'done' ? beforeNote || undefined : undefined); onChanged(); } : undefined,
      });
      onChanged();
    } catch (failure) {
      setError(refusal(failure));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section title={T('الحالة', 'Status')}>
      <div className="space-y-4">
        <DoneNotice done={done} onClear={() => setDone(null)} />
        {finished ? (
          <>
            <p className="text-base leading-7">{goal.status === 'done'
              ? T(`أُنجز ${formatDate(goal.doneAt, language)}`, `Done ${formatDate(goal.doneAt, language)}`)
              : T('أُلغي هذا الهدف', 'This goal was dropped')}</p>
            {goal.doneNote && <p className="text-base leading-7">{goal.doneNote}</p>}
            {goal.canManage && <button type="button" className={outlineButton} disabled={busy} onClick={() => change('on_track')}>{T('أعِد فتح الهدف', 'Reopen the goal')}</button>}
          </>
        ) : (
          <>
            <Choices label={T('غيّر الحالة', 'Change the status')} value={goal.status} disabled={busy} onChange={(status) => change(status)}
              options={WORKING_STATUSES.map((value) => ({ value, label: T(...goalStatusWords[value]) }))} />
            <p className="text-sm leading-6 text-brand-earth">{T('«جاهز للتأكيد» عندما تتحقق كل نقاط «ينتهي عندما». الإنجاز يؤكده من لديه صلاحية إدارة الأهداف.', '“Ready to check” once every done-when check is met. Done is confirmed by whoever manages goals.')}</p>
            {(goal.status === 'ready_to_check' || finishing) && <OpenChecks goal={goal} />}
            {goal.canManage && !finishing && (
              <button type="button" className={outlineButton} onClick={() => setFinishing(true)}>{goal.status === 'ready_to_check' ? T('أكّد الإنجاز…', 'Confirm it is done…') : T('إنهاء الهدف…', 'Finish the goal…')}</button>
            )}
            {goal.canManage && finishing && (
              <div className="space-y-2 rounded-xl border border-brand-earth/15 p-3">
                <TextField id="goal-done-note" label={openChecks(goal).length > 0 ? T('كيف تحققت أنه منجز، ولماذا بقيت نقاط مفتوحة؟', 'How did you check it is done, and why are checks still open?') : T('كيف تحققت أنه منجز؟', 'How did you check it is done?')} value={note} onChange={setNote} multiline />
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={outlineButton} disabled={busy || note.trim().length < 3} onClick={() => change('done', note.trim())}>{T('أكّد أنه منجز', 'Confirm it is done')}</button>
                  <button type="button" className={outlineButton} disabled={busy} onClick={() => change('dropped', note.trim() || undefined)}>{T('ألغِ الهدف', 'Drop the goal')}</button>
                  <button type="button" className={quietButton} onClick={() => setFinishing(false)}>{T('إلغاء', 'Cancel')}</button>
                </div>
                <Why reason={note.trim().length < 3 ? T('للتأكيد اكتب كيف تحققت (3 أحرف على الأقل). الإلغاء لا يحتاج سبباً.', 'To confirm, write how you checked (at least 3 characters). Dropping needs no reason.') : null} />
              </div>
            )}
          </>
        )}
        {error && <Notice tone="danger">{error}</Notice>}
      </div>
    </Section>
  );
}

function Links({ source, goal, navigate, onChanged }: { source: HqSource; goal: GoalDetail; navigate: Navigate; onChanged: () => void }) {
  const T = useT();
  const refusal = useRefusal();
  const [kind, setKind] = useState<'url' | 'ticket'>('url');
  const [url, setUrl] = useState('');
  const [label, setLabel] = useState('');
  const [number, setNumber] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<Done>(null);
  const finished = goal.status === 'done' || goal.status === 'dropped';
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true); setError('');
    try { await work(); onChanged(); } catch (failure) { setError(refusal(failure)); } finally { setBusy(false); }
  };
  const relink = (link: GoalLink) => linkGoal(source, link.kind === 'url'
    ? { goalId: goal.id, kind: 'url', url: link.url!, label: link.label }
    : link.kind === 'ticket' ? { goalId: goal.id, kind: 'ticket', id: link.ticketId! } : { goalId: goal.id, kind: 'process', id: link.processId! });
  const ticketNumber = Number(number.trim());
  const reason = kind === 'url'
    ? (!/^https:\/\/\S+$/.test(url.trim()) ? T('اكتب عنواناً كاملاً يبدأ بـ https://', 'Type a full address starting with https://') : null)
    : (!(Number.isInteger(ticketNumber) && ticketNumber > 0) ? T('اكتب رقم التذكرة.', 'Type the ticket number.') : null);
  return (
    <Section title={T('مرتبط بـ', 'Linked to')}>
      <DoneNotice done={done} onClear={() => setDone(null)} />
      {goal.links.length === 0 && <p className="text-base text-brand-earth">{T('لا روابط بعد: تذاكر تطوير، عمليات، أو روابط مثل طلب GitHub.', 'No links yet: development tickets, processes, or addresses such as a GitHub issue.')}</p>}
      <ul className="space-y-2">
        {goal.links.map((link) => {
          let body: ReactNode;
          if (link.kind === 'ticket') body = <HqLink to={{ name: 'devTicket', id: link.ticketId! }} navigate={navigate} className="font-bold text-brand-earth underline underline-offset-4">#{link.number} <bdi>{link.title}</bdi></HqLink>;
          else if (link.kind === 'process') body = <HqLink to={{ name: 'devProcess', id: link.processId! }} navigate={navigate} className="font-bold text-brand-earth underline underline-offset-4"><bdi>{link.title}</bdi></HqLink>;
          else body = <a href={link.url!} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-bold text-brand-earth underline underline-offset-4"><bdi>{link.label || link.url}</bdi><ExternalLink aria-hidden="true" size={16} /></a>;
          return (
            <li key={link.id} className="flex flex-wrap items-center justify-between gap-2 text-base">
              <span className="min-w-0 break-words">
                <Chip>{link.kind === 'ticket' ? T('تذكرة', 'Ticket') : link.kind === 'process' ? T('عملية', 'Process') : T('رابط', 'Link')}</Chip>{' '}{body}
                {link.ticketStatus && <span className="text-sm text-brand-earth"> · {link.ticketStatus === 'done' ? T('منجزة', 'done') : T('جارية', 'in progress')}</span>}
              </span>
              {!finished && (
                <button type="button" className={quietButton} disabled={busy} aria-label={T(`أزل الرابط «${q(link.title)}»`, `Remove the link “${q(link.title)}”`)}
                  onClick={() => run(async () => {
                    await unlinkGoal(source, link.id);
                    setDone({ text: T(`أزلنا «${q(link.title)}» من الهدف.`, `Removed “${q(link.title)}” from the goal.`), undo: async () => { await relink(link); onChanged(); } });
                  })}><Trash2 aria-hidden="true" size={18} /></button>
              )}
            </li>
          );
        })}
      </ul>
      {!finished && (
        <div className="mt-4 space-y-3 border-t border-brand-earth/10 pt-3">
          <Choices label={T('أضف رابطاً', 'Add a link')} value={kind} onChange={setKind} options={[
            { value: 'url' as const, label: T('عنوان https', 'https address') },
            { value: 'ticket' as const, label: T('تذكرة تطوير برقمها', 'Development ticket by number') },
          ]} />
          {kind === 'url' ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <TextField id="link-url" label={T('العنوان', 'Address')} value={url} onChange={setUrl} dir="ltr" />
              <TextField id="link-label" label={T('اسم قصير (اختياري)', 'Short name (optional)')} value={label} onChange={setLabel} />
            </div>
          ) : <TextField id="link-number" label={T('رقم التذكرة', 'Ticket number')} value={number} onChange={setNumber} latinDigits inputMode="decimal" dir="ltr" />}
          <button type="button" className={outlineButton} disabled={busy || Boolean(reason)}
            onClick={() => run(async () => {
              await linkGoal(source, kind === 'url' ? { goalId: goal.id, kind, url: url.trim(), label: label.trim() } : { goalId: goal.id, kind, number: ticketNumber });
              setUrl(''); setLabel(''); setNumber('');
            })}>
            <Plus aria-hidden="true" size={18} />{T('أضف الرابط', 'Add the link')}
          </button>
          <Why reason={reason} />
          <p className="text-sm leading-6 text-brand-earth">{T('لربط عملية من لوحة العمليات اطلب ذلك من Claude، مثلاً: «اربط عملية طلب الصيانة بهذا الهدف».', 'To link a process from the board, ask Claude, for example: “link the maintenance request process to this goal”.')}</p>
        </div>
      )}
      {error && <div className="mt-2"><Notice tone="danger">{error}</Notice></div>}
    </Section>
  );
}

/** Deleting a goal throws away its whole log, so the person types its name first (P3.3). */
function DeleteGoal({ source, goal, navigate }: { source: HqSource; goal: GoalDetail; navigate: Navigate }) {
  const T = useT();
  const refusal = useRefusal();
  const [asking, setAsking] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!asking) return <button type="button" className={quietButton} onClick={() => setAsking(true)}><Trash2 aria-hidden="true" size={18} />{T('حذف الهدف', 'Delete the goal')}</button>;
  const matches = typed.trim() === goal.title.trim();
  return (
    <div role="alert" className="space-y-3 rounded-xl p-3" style={dangerStyle}>
      <p className="text-base leading-7">{T('يُحذف الهدف مع سجله اليومي ونصوصه القديمة ونقاطه وروابطه، ولا يمكن التراجع. لإيقافه مع بقاء سجله اختر «إنهاء الهدف…» ثم «ألغِ الهدف».', 'The goal goes with its daily log, its earlier wording, checks and links, and this cannot be undone. To stop it and keep its log, use “Finish the goal…” then “Drop the goal”.')}</p>
      <TextField id="goal-delete-name" label={T(`اكتب اسم الهدف للتأكيد: ${q(goal.title)}`, `Type the goal’s name to confirm: ${q(goal.title)}`)} value={typed} onChange={setTyped} />
      {error && <Notice tone="danger">{error}</Notice>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={dangerButton} style={{ backgroundColor: '#8E2F22', color: '#FFFFFF' }} disabled={!matches || busy} aria-disabled={busy || undefined}
          onClick={async () => { setBusy(true); setError(''); try { await deleteGoal(source, goal.id); navigate({ name: 'goals' }); } catch (failure) { setError(refusal(failure)); setBusy(false); } }}>
          <Busy busy={busy}>{T('احذف الهدف وسجله نهائياً', 'Delete the goal and its log for good')}</Busy>
        </button>
        <button type="button" className={`${quietButton} bg-white`} onClick={() => { setAsking(false); setTyped(''); }}>{T('إلغاء', 'Cancel')}</button>
      </div>
    </div>
  );
}

type Draft = { happened: string; blocked: string; next: string; links: string };
const draftKey = (goalId: string) => `wassel-hq-goal-update:${goalId}`;
function readDraft(goalId: string): Draft | null {
  try {
    const raw = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(draftKey(goalId)) : null;
    return raw ? (JSON.parse(raw) as Draft) : null;
  } catch { return null; }
}
function writeDraft(goalId: string, draft: Draft | null) {
  try {
    if (typeof sessionStorage === 'undefined') return;
    if (!draft || Object.values(draft).every((v) => !v.trim())) sessionStorage.removeItem(draftKey(goalId));
    else sessionStorage.setItem(draftKey(goalId), JSON.stringify(draft));
  } catch { /* a private window keeps no draft */ }
}

function TodayUpdate({ source, goal, onPosted }: { source: HqSource; goal: GoalDetail; onPosted: () => void }) {
  const T = useT();
  const refusal = useRefusal();
  // What is typed survives leaving the page until it is saved (L4.4).
  const [draft] = useState(() => readDraft(goal.id));
  const [happened, setHappened] = useState(draft?.happened ?? '');
  const [blocked, setBlocked] = useState(draft?.blocked ?? '');
  const [next, setNext] = useState(draft?.next ?? '');
  const [links, setLinks] = useState(draft?.links ?? '');
  const [status, setStatus] = useState<GoalStatus | 'same'>('same');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  useEffect(() => { writeDraft(goal.id, { happened, blocked, next, links }); }, [goal.id, happened, blocked, next, links]);
  const linkLines = toLines(links);
  const linksOk = linkLines.length <= 5 && linkLines.every((line) => /^https:\/\/\S+$/.test(line));
  const reason = happened.trim().length < 3 ? T('اكتب ماذا حدث اليوم (3 أحرف على الأقل) لتحفظ.', 'Write what happened today (at least 3 characters) to save.')
    : next.trim().length < 3 ? T('اكتب الخطوة التالية (3 أحرف على الأقل) لتحفظ.', 'Write the next step (at least 3 characters) to save.')
    : !linksOk ? T('كل رابط يبدأ بـ https://، حتى 5 روابط.', 'Each link starts with https://, up to 5.') : null;
  const save = async () => {
    setBusy(true); setMessage(null);
    try {
      await postUpdate(source, { goalId: goal.id, happened: happened.trim(), blocked: blocked.trim(), next: next.trim(), ...(status !== 'same' ? { status } : {}), links: linkLines });
      setHappened(''); setBlocked(''); setNext(''); setStatus('same'); setLinks('');
      writeDraft(goal.id, null);
      setMessage({ tone: 'success', text: T('حفظنا تحديث اليوم. يمكنك تصحيحه اليوم من السجل.', 'Saved today’s update. You can correct it today from the log.') });
      onPosted();
    } catch (failure) {
      setMessage({ tone: 'danger', text: refusal(failure) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section title={T('تحديث اليوم', 'Today’s update')}>
      <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); if (!reason && !busy) void save(); }}>
        <TextField id="update-happened" label={T('ماذا حدث اليوم بالضبط؟', 'What happened today, exactly?')} value={happened} onChange={setHappened} multiline />
        <TextField id="update-blocked" label={T('ما الذي يوقفه؟ (اختياري)', 'What is blocking it? (optional)')} value={blocked} onChange={setBlocked} multiline />
        <TextField id="update-next" label={T('الخطوة التالية', 'Next step')} value={next} onChange={setNext} />
        <Choices label={T('الحالة (فقط إن تغيّرت)', 'Status (only if it changed)')} value={status} onChange={setStatus} options={[
          { value: 'same' as const, label: T('كما هي', 'Unchanged') },
          ...WORKING_STATUSES.filter((s) => s !== goal.status).map((value) => ({ value, label: T(...goalStatusWords[value]) })),
        ]} />
        <TextField id="update-links" label={T('روابط (اختياري، رابط في كل سطر)', 'Links (optional, one per line)')} value={links} onChange={setLinks} multiline dir="ltr" invalid={!linksOk}
          hint={T('صورة شاشة أو طلب دمج: عناوين تبدأ بـ https://، حتى 5.', 'A screenshot or pull request: addresses starting with https://, up to 5.')} />
        {message && <Notice tone={message.tone}>{message.text}</Notice>}
        {/* On a phone the save stays at the bottom of the screen while typing (L4.3). */}
        <div className="sticky bottom-0 -mx-4 space-y-1 border-t border-brand-earth/10 bg-white px-4 pt-2 pb-[max(8px,env(safe-area-inset-bottom))] lg:static lg:mx-0 lg:border-0 lg:px-0 lg:pb-0">
          <button type="submit" className={mainButton} disabled={Boolean(reason) || busy} aria-disabled={busy || undefined}><Busy busy={busy}>{T('حفظ تحديث اليوم', 'Save today’s update')}</Busy></button>
          <Why reason={reason} />
        </div>
      </form>
    </Section>
  );
}

function Log({ source, goal, today, onChanged }: { source: HqSource; goal: GoalDetail; today: string; onChanged: () => void }) {
  const T = useT();
  const { language } = useHqText();
  const dayWords = useDayWords();
  const words = useEventWords();
  return (
    <Section title={T('السجل', 'Log')}>
      {goal.log.length === 0 && <p className="text-base text-brand-earth">{T('لا شيء بعد.', 'Nothing yet.')}</p>}
      <ol>
        {goal.log.map((entry) => entry.kind === 'event'
          ? <li key={entry.id} className="border-b border-brand-earth/10 py-2 text-sm leading-6 text-brand-earth">{words(entry)} · <bdi>{shortName(entry.authorEmail)}</bdi>{entry.via === 'connector' && <> · {T('عبر Claude', 'via Claude')}</>} · {formatDate(entry.at, language)}</li>
          : <UpdateEntry key={entry.id} source={source} entry={entry} label={dayWords(entry.day, today)} onChanged={onChanged} frozen={goal.status === 'done' || goal.status === 'dropped'} />)}
      </ol>
    </Section>
  );
}
