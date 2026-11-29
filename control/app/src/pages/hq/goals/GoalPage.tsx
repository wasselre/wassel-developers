// One goal: the full end goal (and how it was worded before), the done-when checks, today's update and the log,
// its status, links and the asks added to it. Managers also create, edit, confirm done and delete it here.
import { ArrowLeft, ArrowRight, ExternalLink, Plus, Trash2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { loadWorkspaces, type DevWorkspace } from '../../../data/dev';
import type { HqSource } from '../../../data/hq';
import {
  WORKING_STATUSES, addDays, deleteCheck, deleteGoal, editUpdate, linkGoal, loadGoal, loadGoals, loadTeam, postUpdate, saveCheck, saveGoal,
  setGoalStatus, shortName, tickCheck, unlinkGoal, type GoalDetail, type GoalPerson, type GoalStatus, type GoalUpdate,
} from '../../../data/goals';
import { useHqText } from '../../../hqI18n';
import { HqLink, type Navigate } from '../routes';
import { Busy, Chip, Choices, Loaded, Notice, PageTitle, TextField, card, mainButton, outlineButton, quietButton, useLoad } from '../ui';
import { ConfirmAction, Meta, PickOne, Section, formatDate, toLines, useRefusal, useT } from '../dev/devUi';
import { DayField, GoalFlags, dayValid, goalStatusWords, useDayWords, useDueWords, useEventWords } from './goalUi';

type Message = { tone: 'success' | 'danger'; text: string } | null;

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

/** The team and today's date for the forms. */
function useFormData(source: HqSource) {
  return useLoad(async () => {
    const [list, team, spaces] = await Promise.all([loadGoals(source), loadTeam(source), loadWorkspaces(source)]);
    return { today: list.today, team, spaces };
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
  const [target, setTarget] = useState(goal?.targetOn ?? addDays(today, 30));
  const [workspace, setWorkspace] = useState(goal?.workspace ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const checkLines = toLines(checks);
  const startOk = dayValid(start, today, { allowPast: true });
  const targetOk = dayValid(target, today, { optional: true, allowPast: true }) && (!target.trim() || !startOk || target.trim() >= start.trim());
  const ready = title.trim().length >= 2 && endGoal.trim().length >= 10 && startOk && targetOk && checkLines.length <= 12;
  const save = async () => {
    setBusy(true); setError('');
    try {
      const saved = await saveGoal(source, {
        ...(goal ? { id: goal.id, version: goal.version } : { checks: checkLines }),
        title: title.trim(), endGoal: endGoal.trim(), ownerId: owner || null, helpers: helpers.filter((h) => h !== owner),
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
    <form className={`${card} space-y-4 p-4 sm:p-5`} onSubmit={(event) => { event.preventDefault(); if (ready && !busy) void save(); }}>
      <TextField id="goal-title" label={T('الاسم', 'Name')} hint={T('مثال: واتساب عبر Meta API', 'For example: WhatsApp through the Meta API')} value={title} onChange={setTitle} />
      <TextField id="goal-end" label={T('الهدف النهائي', 'End goal')} multiline value={endGoal} onChange={setEndGoal}
        hint={goal ? T('إن غيّرته يبقى النص القديم محفوظاً ويظهر للجميع.', 'If you change it, the old words are kept and shown to everyone.') : T('الصورة الكاملة للنهاية: ماذا يستطيع العميل أو الفريق أن يفعل عندما ينتهي؟', 'The full picture of done: what can the client or the team do once it is finished?')} />
      {!goal && <TextField id="goal-checks" label={T('ينتهي عندما (نقطة في كل سطر)', 'Done when (one check per line)')} multiline value={checks} onChange={setChecks}
        hint={T('من 3 إلى 6 نقاط تقيس التقدّم. مثال: ربط رقم تجريبي.', '3 to 6 checks that measure progress. For example: test number connected.')} />}
      <PickOne id="goal-owner" label={T('المسؤول', 'Responsible')} value={owner} onChange={setOwner} emptyLabel={T('لم يُحدَّد', 'Not set')}
        options={team.map((p) => ({ value: p.userId, label: shortName(p.email), hint: p.email }))} />
      <fieldset>
        <legend className="mb-2 text-sm font-bold text-brand-earth">{T('من يساعد', 'Who helps')}</legend>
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
        <DayField id="goal-start" label={T('تاريخ البدء', 'Start date')} value={start} onChange={setStart} today={today} allowPast />
        <DayField id="goal-target" label={T('التاريخ المستهدف', 'Target date')} value={target} onChange={setTarget} today={today} allowPast optional />
      </div>
      {!targetOk && target.trim() && <Notice tone="danger">{T('التاريخ المستهدف يكون بعد تاريخ البدء.', 'The target date comes after the start date.')}</Notice>}
      <PickOne id="goal-workspace" label={T('مساحة العمل (اختياري)', 'Workspace (optional)')} value={workspace} onChange={setWorkspace} emptyLabel={T('أكثر من مساحة أو لا شيء', 'Several or none')}
        options={spaces.map((s) => ({ value: s.key, label: language === 'ar' ? s.nameAr : s.nameEn }))} />
      {error && <Notice tone="danger">{error}</Notice>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={mainButton} disabled={!ready || busy} aria-disabled={busy || undefined}>
          <Busy busy={busy}>{goal ? T('حفظ الهدف', 'Save the goal') : T('أنشئ الهدف', 'Create the goal')}</Busy>
        </button>
        <button type="button" className={quietButton} onClick={onCancel}>{T('إلغاء', 'Cancel')}</button>
      </div>
    </form>
  );
}

function ExistingGoal({ source, id, navigate }: { source: HqSource; id: string; navigate: Navigate }) {
  const [state, reload, replace, refresh] = useLoad(() => loadGoal(source, id), [source, id]);
  const [today] = useLoad(async () => (await loadGoals(source, { status: 'finished' })).today, [source]);
  return (
    <>
      <BackLink navigate={navigate} />
      <Loaded state={state} onRetry={reload}>{(goal) => (
        <GoalView source={source} goal={goal} today={today.kind === 'ready' ? today.data : goal.startOn} navigate={navigate} reload={refresh} replace={replace} />
      )}</Loaded>
    </>
  );
}

function GoalView({ source, goal, today, navigate, reload }: { source: HqSource; goal: GoalDetail; today: string; navigate: Navigate; reload: () => void; replace: (goal: GoalDetail) => void }) {
  const T = useT();
  const { language } = useHqText();
  const due = useDueWords();
  const refusal = useRefusal();
  const [editing, setEditing] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [form] = useFormData(source);
  const finished = goal.status === 'done' || goal.status === 'dropped';
  if (editing) {
    return (
      <>
        <PageTitle title={T(`تعديل «${goal.title}»`, `Edit “${goal.title}”`)} />
        <Loaded state={form} onRetry={reload}>{({ team, spaces }) => (
          <div className="mt-6 max-w-3xl">
            <GoalForm source={source} today={today} team={team} spaces={spaces} goal={goal} onSaved={() => { setEditing(false); reload(); }} onCancel={() => setEditing(false)} />
          </div>
        )}</Loaded>
      </>
    );
  }
  return (
    <>
      <PageTitle title={goal.title} actions={goal.canManage ? <button type="button" className={outlineButton} onClick={() => setEditing(true)}>{T('تعديل الهدف', 'Edit the goal')}</button> : undefined} />
      <div className="mt-3 flex flex-wrap gap-1.5"><GoalFlags goal={goal} /></div>
      <Meta className="mt-2 text-base text-brand-earth" parts={[
        goal.ownerEmail ? T(`المسؤول: ${shortName(goal.ownerEmail)}`, `Responsible: ${shortName(goal.ownerEmail)}`) : T('بلا مسؤول', 'No one responsible'),
        goal.helpers.length > 0 && T(`يساعد: ${goal.helpers.map((h) => shortName(h.email)).join('، ')}`, `Helping: ${goal.helpers.map((h) => shortName(h.email)).join(', ')}`),
        T(`بدأ ${formatDayShort(goal.startOn, language)}`, `Started ${formatDayShort(goal.startOn, language)}`),
        due(goal),
      ]} />
      <div className="mt-6 grid gap-5 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-5">
          <EndGoal goal={goal} />
          <Checks source={source} goal={goal} onChanged={reload} />
          <StatusBox source={source} goal={goal} onChanged={reload} />
          <Links source={source} goal={goal} navigate={navigate} onChanged={reload} />
          {goal.asks.length > 0 && (
            <Section title={T('طلبات أُضيفت إليه', 'Asks added to it')}>
              <ul className="space-y-2">{goal.asks.map((ask) => <li key={ask.id} className="text-base leading-7">{ask.title} <span className="text-sm text-brand-earth">· {formatDate(ask.decidedAt, language)}</span></li>)}</ul>
            </Section>
          )}
          {goal.canManage && (
            <ConfirmAction label={<><Trash2 aria-hidden="true" size={18} />{T('حذف الهدف', 'Delete the goal')}</>}
              warning={T('يُحذف الهدف مع سجله ونقاطه وروابطه، ولا يمكن التراجع. لإيقافه مع بقاء سجله اجعله «ملغى».', 'The goal goes with its log, checks and links, and this cannot be undone. To stop it and keep its log, set it to Dropped.')}
              confirmLabel={T('احذفه نهائياً', 'Delete it for good')}
              onConfirm={async () => { setDeleteError(''); try { await deleteGoal(source, goal.id); navigate({ name: 'goals' }); } catch (failure) { setDeleteError(refusal(failure)); } }} />
          )}
          {deleteError && <Notice tone="danger">{deleteError}</Notice>}
        </div>
        <div className="min-w-0 space-y-5">
          {!finished && <TodayUpdate source={source} goal={goal} onPosted={reload} />}
          <Log source={source} goal={goal} today={today} onChanged={reload} />
        </div>
      </div>
    </>
  );
}

function formatDayShort(day: string, language: 'ar' | 'en') {
  return new Intl.DateTimeFormat(language === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`));
}

function EndGoal({ goal }: { goal: GoalDetail }) {
  const T = useT();
  const { language } = useHqText();
  return (
    <Section title={T('الهدف النهائي', 'End goal')}>
      <p className="whitespace-pre-line text-lg leading-8">{goal.endGoal}</p>
      {goal.endGoalHistory.length > 0 && (
        <details className="mt-3 rounded-xl border border-brand-earth/15 px-3">
          <summary className="min-h-11 cursor-pointer py-2 text-base font-bold text-brand-earth">
            {T(`تغيّر الهدف ${goal.endGoalHistory.length === 1 ? 'مرة واحدة' : `${goal.endGoalHistory.length} مرات`} · عرض النص القديم`, `End goal changed ${goal.endGoalHistory.length === 1 ? 'once' : `${goal.endGoalHistory.length} times`} · see the old words`)}
          </summary>
          <ol className="space-y-3 pb-3">
            {goal.endGoalHistory.map((h, index) => (
              <li key={index} className="text-base leading-7">
                <p className="text-sm text-brand-earth">{formatDate(h.at, language)} · <bdi>{shortName(h.byEmail)}</bdi></p>
                <p><strong>{T('كان:', 'Was:')}</strong> {h.oldText}</p>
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
  const run = async (key: string, work: () => Promise<unknown>) => {
    setBusy(key); setError('');
    try { await work(); onChanged(); } catch (failure) { setError(refusal(failure)); } finally { setBusy(''); }
  };
  return (
    <Section title={T('ينتهي عندما', 'Done when')}>
      {goal.checkList.length === 0 && <p className="text-base text-brand-earth">{T('لا نقاط بعد.', 'No checks yet.')}</p>}
      <ul className="space-y-1">
        {goal.checkList.map((check) => (
          <li key={check.id} className="flex flex-wrap items-center justify-between gap-2">
            <label className="flex min-h-11 items-center gap-3 text-base">
              <input type="checkbox" className="size-5 accent-[#6B4226]" checked={check.done} disabled={Boolean(busy)}
                onChange={(event) => run(check.id, () => tickCheck(source, check.id, event.target.checked))} />
              <span className={check.done ? 'text-brand-earth line-through' : ''}>{check.title}</span>
            </label>
            {goal.canManage && (
              <button type="button" className={quietButton} disabled={Boolean(busy)} aria-label={T(`احذف النقطة «${check.title}»`, `Remove the check “${check.title}”`)}
                onClick={() => run(check.id, () => deleteCheck(source, check.id))}><Trash2 aria-hidden="true" size={18} /></button>
            )}
          </li>
        ))}
      </ul>
      {goal.canManage && (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <div className="min-w-0 flex-1"><TextField id="check-new" label={T('نقطة جديدة', 'A new check')} value={adding} onChange={setAdding} /></div>
          <button type="button" className={outlineButton} disabled={Boolean(busy) || adding.trim().length < 2}
            onClick={() => run('new', async () => { await saveCheck(source, { goalId: goal.id, title: adding.trim() }); setAdding(''); })}>
            <Plus aria-hidden="true" size={18} />{T('أضف النقطة', 'Add the check')}
          </button>
        </div>
      )}
      {error && <div className="mt-2"><Notice tone="danger">{error}</Notice></div>}
    </Section>
  );
}

function StatusBox({ source, goal, onChanged }: { source: HqSource; goal: GoalDetail; onChanged: () => void }) {
  const T = useT();
  const { language } = useHqText();
  const refusal = useRefusal();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  const finished = goal.status === 'done' || goal.status === 'dropped';
  const change = async (status: GoalStatus, withNote?: string) => {
    setBusy(true); setMessage(null);
    try {
      await setGoalStatus(source, goal.id, status, withNote, goal.version);
      onChanged();
    } catch (failure) {
      setMessage({ tone: 'danger', text: refusal(failure) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section title={T('الحالة', 'Status')}>
      {finished ? (
        <div className="space-y-3">
          <p className="text-base leading-7">{goal.status === 'done'
            ? T(`أُنجز ${formatDate(goal.doneAt, language)}.`, `Done ${formatDate(goal.doneAt, language)}.`)
            : T('أُلغي هذا الهدف.', 'This goal was dropped.')}</p>
          {goal.doneNote && <p className="text-base leading-7">{goal.doneNote}</p>}
          {goal.canManage && <button type="button" className={outlineButton} disabled={busy} onClick={() => change('on_track')}>{T('أعِد فتح الهدف', 'Reopen the goal')}</button>}
        </div>
      ) : (
        <div className="space-y-4">
          <Choices label={T('غيّر الحالة', 'Change the status')} value={goal.status} disabled={busy} onChange={(status) => change(status)}
            options={WORKING_STATUSES.map((value) => ({ value, label: T(...goalStatusWords[value]) }))} />
          <p className="text-sm leading-6 text-brand-earth">{T('«جاهز للتأكيد» عندما تتحقق كل نقاط «ينتهي عندما». الإنجاز يؤكده صاحب صلاحية إدارة الأهداف.', '“Ready to check” once every done-when check is met. Done is confirmed by whoever manages goals.')}</p>
          {goal.canManage && (
            <div className="space-y-2 rounded-xl border border-brand-earth/15 p-3">
              <TextField id="goal-done-note" label={T('ملاحظة التأكيد (كيف تحققت؟)', 'Confirmation note (how did you check?)')} value={note} onChange={setNote} multiline />
              <div className="flex flex-wrap gap-2">
                <button type="button" className={mainButton} disabled={busy || note.trim().length < 3} onClick={() => change('done', note.trim())}>{T('أكّد أنه منجز', 'Confirm it is done')}</button>
                <button type="button" className={outlineButton} disabled={busy} onClick={() => change('dropped', note.trim() || undefined)}>{T('ألغِ الهدف', 'Drop the goal')}</button>
              </div>
            </div>
          )}
        </div>
      )}
      {message && <div className="mt-2"><Notice tone={message.tone}>{message.text}</Notice></div>}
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
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true); setError('');
    try { await work(); onChanged(); } catch (failure) { setError(refusal(failure)); } finally { setBusy(false); }
  };
  const ticketNumber = Number(number.trim());
  return (
    <Section title={T('مرتبط بـ', 'Linked to')}>
      {goal.links.length === 0 && <p className="text-base text-brand-earth">{T('لا روابط بعد: تذاكر تطوير، عمليات، أو روابط مثل طلب GitHub.', 'No links yet: development tickets, processes, or addresses such as a GitHub issue.')}</p>}
      <ul className="space-y-2">
        {goal.links.map((link) => {
          let body: ReactNode;
          if (link.kind === 'ticket') body = <HqLink to={{ name: 'devTicket', id: link.ticketId! }} navigate={navigate} className="font-bold text-brand-earth underline underline-offset-4">#{link.number} {link.title}</HqLink>;
          else if (link.kind === 'process') body = <HqLink to={{ name: 'devProcess', id: link.processId! }} navigate={navigate} className="font-bold text-brand-earth underline underline-offset-4">{link.title}</HqLink>;
          else body = <a href={link.url!} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-bold text-brand-earth underline underline-offset-4"><bdi>{link.label || link.url}</bdi><ExternalLink aria-hidden="true" size={16} /></a>;
          return (
            <li key={link.id} className="flex flex-wrap items-center justify-between gap-2 text-base">
              <span className="min-w-0 break-words">
                <Chip>{link.kind === 'ticket' ? T('تذكرة', 'Ticket') : link.kind === 'process' ? T('عملية', 'Process') : T('رابط', 'Link')}</Chip>{' '}{body}
                {link.ticketStatus && <span className="text-sm text-brand-earth"> · {link.ticketStatus === 'done' ? T('منجزة', 'done') : T('جارية', 'in progress')}</span>}
              </span>
              <button type="button" className={quietButton} disabled={busy} aria-label={T('أزل الرابط', 'Remove the link')} onClick={() => run(() => unlinkGoal(source, link.id))}><Trash2 aria-hidden="true" size={18} /></button>
            </li>
          );
        })}
      </ul>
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
        <button type="button" className={outlineButton}
          disabled={busy || (kind === 'url' ? !/^https:\/\/\S+$/.test(url.trim()) : !(Number.isInteger(ticketNumber) && ticketNumber > 0))}
          onClick={() => run(async () => {
            await linkGoal(source, kind === 'url' ? { goalId: goal.id, kind, url: url.trim(), label: label.trim() } : { goalId: goal.id, kind, number: ticketNumber });
            setUrl(''); setLabel(''); setNumber('');
          })}>
          <Plus aria-hidden="true" size={18} />{T('أضف الرابط', 'Add the link')}
        </button>
        <p className="text-sm leading-6 text-brand-earth">{T('لربط عملية من لوحة العمليات اطلب ذلك من Claude، مثلاً: «اربط عملية طلب الصيانة بهذا الهدف».', 'To link a process from the board, ask Claude, for example: “link the maintenance request process to this goal”.')}</p>
        {error && <Notice tone="danger">{error}</Notice>}
      </div>
    </Section>
  );
}

function TodayUpdate({ source, goal, onPosted }: { source: HqSource; goal: GoalDetail; onPosted: () => void }) {
  const T = useT();
  const refusal = useRefusal();
  const [happened, setHappened] = useState('');
  const [blocked, setBlocked] = useState('');
  const [next, setNext] = useState('');
  const [status, setStatus] = useState<GoalStatus | 'same'>('same');
  const [links, setLinks] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  const linkLines = toLines(links);
  const linksOk = linkLines.length <= 5 && linkLines.every((line) => /^https:\/\/\S+$/.test(line));
  const ready = happened.trim().length >= 3 && next.trim().length >= 3 && linksOk;
  const save = async () => {
    setBusy(true); setMessage(null);
    try {
      await postUpdate(source, { goalId: goal.id, happened: happened.trim(), blocked: blocked.trim(), next: next.trim(), ...(status !== 'same' ? { status } : {}), links: linkLines });
      setHappened(''); setBlocked(''); setNext(''); setStatus('same'); setLinks('');
      setMessage({ tone: 'success', text: T('حفظنا تحديث اليوم.', 'Saved today’s update.') });
      onPosted();
    } catch (failure) {
      setMessage({ tone: 'danger', text: refusal(failure) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section title={T('تحديث اليوم', 'Today’s update')}>
      <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); if (ready && !busy) void save(); }}>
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
        <button type="submit" className={mainButton} disabled={!ready || busy} aria-disabled={busy || undefined}><Busy busy={busy}>{T('حفظ تحديث اليوم', 'Save today’s update')}</Busy></button>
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
      <ol className="space-y-1">
        {goal.log.map((entry) => entry.kind === 'event'
          ? <li key={entry.id} className="border-b border-brand-earth/10 py-2 text-sm leading-6 text-brand-earth">{words(entry)} · <bdi>{shortName(entry.authorEmail)}</bdi> · {formatDate(entry.at, language)}</li>
          : <UpdateEntry key={entry.id} source={source} entry={entry} label={dayWords(entry.day, today)} onChanged={onChanged} />)}
      </ol>
    </Section>
  );
}

function UpdateEntry({ source, entry, label, onChanged }: { source: HqSource; entry: GoalUpdate; label: string; onChanged: () => void }) {
  const T = useT();
  const refusal = useRefusal();
  const [editing, setEditing] = useState(false);
  const [happened, setHappened] = useState(entry.happened);
  const [blocked, setBlocked] = useState(entry.blocked);
  const [next, setNext] = useState(entry.next);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    setBusy(true); setError('');
    try { await editUpdate(source, { id: entry.id, happened: happened.trim(), blocked: blocked.trim(), next: next.trim() }); setEditing(false); onChanged(); }
    catch (failure) { setError(refusal(failure)); } finally { setBusy(false); }
  };
  return (
    <li className="border-b border-brand-earth/10 py-3 text-base leading-7">
      <p className="text-sm font-bold text-brand-earth">{label} · <bdi>{shortName(entry.authorEmail)}</bdi>
        {entry.via === 'connector' && <> · {T('عبر Claude', 'via Claude')}</>}
        {entry.editedAt && <> · {T('عُدّل', 'edited')}</>}
        {entry.statusTo && <> · {T(`الحالة: ${goalStatusWords[entry.statusTo][0]}`, `Status: ${goalStatusWords[entry.statusTo][1]}`)}</>}
      </p>
      {editing ? (
        <div className="mt-2 space-y-2">
          <TextField id={`edit-h-${entry.id}`} label={T('ماذا حدث', 'What happened')} value={happened} onChange={setHappened} multiline />
          <TextField id={`edit-b-${entry.id}`} label={T('ما الذي يوقفه', 'What is blocking it')} value={blocked} onChange={setBlocked} />
          <TextField id={`edit-n-${entry.id}`} label={T('الخطوة التالية', 'Next step')} value={next} onChange={setNext} />
          {error && <Notice tone="danger">{error}</Notice>}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={mainButton} disabled={busy || happened.trim().length < 3 || (entry.goalId !== null && next.trim().length < 3)} onClick={save}><Busy busy={busy}>{T('حفظ التصحيح', 'Save the correction')}</Busy></button>
            <button type="button" className={quietButton} onClick={() => setEditing(false)}>{T('إلغاء', 'Cancel')}</button>
          </div>
        </div>
      ) : (
        <>
          <p className="whitespace-pre-line">{entry.happened}</p>
          {entry.blocked && <p><strong>{T('يوقفه:', 'Blocked by:')}</strong> {entry.blocked}</p>}
          {entry.next && <p className="text-brand-earth"><strong>{T('التالي:', 'Next:')}</strong> {entry.next}</p>}
          {entry.links.length > 0 && (
            <ul className="mt-1 space-y-1">{entry.links.map((link) => (
              <li key={link}><a href={link} target="_blank" rel="noreferrer" className="inline-flex max-w-full items-center gap-1 break-all text-sm font-bold text-brand-earth underline underline-offset-4"><bdi>{link}</bdi><ExternalLink aria-hidden="true" size={14} /></a></li>
            ))}</ul>
          )}
          {entry.canEdit && <button type="button" className={`${quietButton} -ms-4`} onClick={() => setEditing(true)}>{T('صحّح تحديثك (اليوم فقط)', 'Correct your update (today only)')}</button>}
        </>
      )}
    </li>
  );
}
