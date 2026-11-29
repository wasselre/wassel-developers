// New asks: whatever comes up on WhatsApp, on a call or in a meeting goes here in one line instead of being started.
// Whoever manages goals decides each one: a new goal, added to a goal (as a done-when check, a development ticket or
// just a note), later, or no. "Later" and "no" can be undone; a decided ask stays on screen with what happened.
import { Inbox, Plus } from 'lucide-react';
import { useState } from 'react';
import { loadWorkspaces, type DevWorkspace } from '../../../data/dev';
import type { HqSource } from '../../../data/hq';
import {
  ASK_WHERE, addDays, decideAsk, loadAsks, loadGoals, loadTeam, saveAsk, shortName, type Ask, type AskDecision, type AskWhere, type Goal, type GoalPerson,
} from '../../../data/goals';
import { useHqText } from '../../../hqI18n';
import { HqLink, type Navigate } from '../routes';
import { Busy, Chip, Choices, Empty, Loaded, Notice, TextField, card, mainButton, useLoad } from '../ui';
import { Meta, PickOne, formatDate, toLines, useRefusal, useT } from '../dev/devUi';
import { DayField, dayValid, DoneNotice, outlineButton, q, quietButton, whereWords, Why, type Done } from './goalUi';

type Filter = 'open' | 'decided';
type Extra = { goals: Goal[]; team: GoalPerson[]; spaces: DevWorkspace[] };

export default function AsksTab({ source, canManage, navigate, today, onCountsChanged }: {
  source: HqSource; canManage: boolean; navigate: Navigate; today: string;
  /** The tab's count of open asks lives on the goals list: refresh it after an ask is added or decided (G8). */
  onCountsChanged?: () => void;
}) {
  const T = useT();
  const [filter, setFilter] = useState<Filter>('open');
  const [state, reload, replace] = useLoad(() => loadAsks(source, filter), [source, filter]);
  const [extra] = useLoad<Extra>(async () => canManage
    ? { goals: (await loadGoals(source)).goals, team: await loadTeam(source), spaces: await loadWorkspaces(source) }
    : { goals: [], team: [], spaces: [] }, [source, canManage]);
  const data: Extra = extra.kind === 'ready' ? extra.data : { goals: [], team: [], spaces: [] };
  return (
    <div className="space-y-5">
      <AddAsk source={source} onAdded={(ask) => { if (filter === 'open' && state.kind === 'ready') replace([ask, ...state.data]); else reload(); onCountsChanged?.(); }} />
      <Choices label={T('اعرض', 'Show')} value={filter} onChange={setFilter} options={[
        { value: 'open' as const, label: T('تنتظر القرار', 'Waiting for a decision') },
        { value: 'decided' as const, label: T('تقرّر فيها', 'Decided') },
      ]} />
      {!canManage && <p className="text-base leading-7 text-brand-earth">{T('يقرّر فيها من لديه صلاحية إدارة الأهداف.', 'Whoever manages goals decides them.')}</p>}
      <Loaded state={state} onRetry={reload}>{(asks) => asks.length === 0
        ? <Empty icon={<Inbox aria-hidden="true" className="mx-auto text-brand-copper" size={24} />} title={filter === 'open' ? T('لا طلبات تنتظر', 'No asks waiting') : T('لم يُقرَّر في طلب بعد', 'No ask decided yet')} />
        : (
          <ul className="space-y-3">
            {asks.map((ask) => (
              <li key={ask.id}>
                <AskRow ask={ask} source={source} canManage={canManage} navigate={navigate} today={today} data={data}
                  onChanged={(next) => { replace(asks.map((a) => (a.id === next.id ? next : a))); onCountsChanged?.(); }} />
              </li>
            ))}
          </ul>
        )}
      </Loaded>
    </div>
  );
}

function AddAsk({ source, onAdded }: { source: HqSource; onAdded: (ask: Ask) => void }) {
  const T = useT();
  const refusal = useRefusal();
  const [title, setTitle] = useState('');
  const [askedBy, setAskedBy] = useState('');
  const [where, setWhere] = useState<AskWhere>('whatsapp');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  const reason = title.trim().length < 3 ? T('اكتب المطلوب (3 أحرف على الأقل) لتضيفه.', 'Write what is asked (at least 3 characters) to add it.') : null;
  const save = async () => {
    setBusy(true); setMessage(null);
    try {
      const ask = await saveAsk(source, { title: title.trim(), askedBy: askedBy.trim(), whereFrom: where, note: note.trim() });
      setTitle(''); setAskedBy(''); setNote('');
      setMessage({ tone: 'success', text: T(`أضفنا «${q(ask.title)}» إلى الطلبات الجديدة.`, `Added “${q(ask.title)}” to New asks.`) });
      onAdded(ask);
    } catch (failure) {
      setMessage({ tone: 'danger', text: refusal(failure) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <section aria-labelledby="ask-add" className={`${card} space-y-3 p-4 sm:p-5`}>
      <h2 id="ask-add" className="text-lg font-bold">{T('طلب جديد', 'A new ask')}</h2>
      <p className="text-base leading-7 text-brand-earth">{T('سطر واحد بدل أن نبدأ فيه مباشرة. لا يبدأ المطوّر في طلب لم يُقرَّر فيه.', 'One line instead of starting on it. The developer does not start on an ask that has not been decided.')}</p>
      <TextField id="ask-title" label={T('ما المطلوب؟', 'What is asked?')} value={title} onChange={setTitle} />
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField id="ask-by" label={T('من طلبه؟ (اختياري)', 'Who asked? (optional)')} value={askedBy} onChange={setAskedBy} />
        <Choices label={T('أين؟', 'Where?')} value={where} onChange={setWhere} options={ASK_WHERE.map((value) => ({ value, label: T(...whereWords[value]) }))} />
      </div>
      <TextField id="ask-note" label={T('ملاحظة (اختياري)', 'Note (optional)')} value={note} onChange={setNote} multiline />
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      <button type="button" className={mainButton} disabled={busy || Boolean(reason)} aria-disabled={busy || undefined} onClick={save}>
        <Busy busy={busy}><Plus aria-hidden="true" size={18} />{T('أضف إلى الطلبات الجديدة', 'Add to New asks')}</Busy>
      </button>
      <Why reason={reason} />
    </section>
  );
}

const decisionWords: Record<AskDecision, [string, string]> = {
  new_goal: ['صار هدفاً جديداً', 'Became a new goal'],
  added: ['أُضيف إلى هدف', 'Added to a goal'],
  later: ['لاحقاً', 'Later'],
  no: ['لا', 'No'],
};

type Mode = 'none' | 'new_goal' | 'added' | 'no';
type AddAs = 'check' | 'ticket' | 'note';

function AskRow({ ask, source, canManage, navigate, today, data, onChanged }: {
  ask: Ask; source: HqSource; canManage: boolean; navigate: Navigate; today: string; data: Extra; onChanged: (ask: Ask) => void;
}) {
  const T = useT();
  const { language } = useHqText();
  const refusal = useRefusal();
  const [mode, setMode] = useState<Mode>('none');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<Done>(null);
  // New goal
  const [title, setTitle] = useState(ask.title);
  const [endGoal, setEndGoal] = useState('');
  const [owner, setOwner] = useState('');
  const [target, setTarget] = useState(addDays(today, 30));
  const [checks, setChecks] = useState('');
  // Add to a goal
  const [goalId, setGoalId] = useState('');
  const [addAs, setAddAs] = useState<AddAs>('check');
  const [workspace, setWorkspace] = useState('');
  // No
  const [why, setWhy] = useState('');
  const open = ask.decision === null || ask.decision === 'later' || ask.decision === 'no';
  const chosenGoal = data.goals.find((g) => g.id === goalId);
  const ticketSpace = workspace || chosenGoal?.workspace || '';

  const decide = async (decision: AskDecision, extra: Record<string, unknown> = {}) => {
    setBusy(true); setError('');
    try {
      const next = await decideAsk(source, { id: ask.id, decision, ...extra });
      onChanged(next);
      setMode('none');
      if (decision === 'later' || decision === 'no') {
        setDone({
          text: decision === 'later' ? T(`أجّلنا «${q(ask.title)}».`, `Moved “${q(ask.title)}” to later.`) : T(`قرّرنا: لا لـ«${q(ask.title)}».`, `Decided no on “${q(ask.title)}”.`),
          undo: async () => { onChanged(await decideAsk(source, { id: ask.id, decision: 'reopen' })); },
        });
      } else {
        setDone({ text: decision === 'new_goal' ? T(`صار «${q(next.goalTitle)}» هدفاً جديداً.`, `“${q(next.goalTitle)}” is now a goal.`) : T(`أضفناه إلى «${q(next.goalTitle)}».`, `Added it to “${q(next.goalTitle)}”.`) });
      }
    } catch (failure) {
      setError(refusal(failure));
    } finally {
      setBusy(false);
    }
  };

  const checkLines = toLines(checks);
  const newReason = title.trim().length < 2 ? T('اكتب اسم الهدف.', 'Write the goal’s name.')
    : endGoal.trim().length < 10 ? T('اكتب الهدف النهائي (10 أحرف على الأقل).', 'Write the end goal (at least 10 characters).')
    : !owner ? T('اختر المسؤول عن الهدف.', 'Choose who is responsible.')
    : !dayValid(target, today, { optional: true }) ? T('اكتب التاريخ المستهدف بالشكل 2026-12-15، من اليوم أو بعده.', 'Type the target date as 2026-12-15, today or later.')
    : checkLines.length > 12 ? T('12 نقطة على الأكثر.', 'At most 12 checks.') : null;
  const addReason = !goalId ? T('اختر الهدف.', 'Choose the goal.') : addAs === 'ticket' && !ticketSpace ? T('اختر مساحة العمل للتذكرة.', 'Choose the ticket’s workspace.') : null;

  return (
    <article className={`${card} space-y-3 p-4`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 dir="auto" className="text-start text-lg font-bold leading-7">{ask.title}</h3>
          <Meta parts={[ask.askedBy && T(`طلبه: ${ask.askedBy}`, `Asked by ${ask.askedBy}`), T(...whereWords[ask.whereFrom]), formatDate(ask.createdAt, language),
            ask.createdByEmail && T(`كتبه ${shortName(ask.createdByEmail)}`, `written by ${shortName(ask.createdByEmail)}`), ask.via === 'connector' && T('عبر Claude', 'via Claude')]} />
          {ask.note && <p dir="auto" className="mt-1 text-start text-base leading-7">{ask.note}</p>}
        </div>
        {ask.decision && <Chip tone={ask.decision === 'new_goal' || ask.decision === 'added' ? 'success' : 'neutral'}>{T(...decisionWords[ask.decision])}</Chip>}
      </div>
      {ask.goalId && <p className="text-base"><HqLink to={{ name: 'goal', id: ask.goalId }} navigate={navigate} className="font-bold text-brand-earth underline underline-offset-4">{T('افتح الهدف', 'Open the goal')}: <bdi>{ask.goalTitle}</bdi></HqLink></p>}
      {ask.decisionNote && <p className="text-base text-brand-earth">{T('السبب:', 'Reason:')} {ask.decisionNote}</p>}
      <DoneNotice done={done} onClear={() => setDone(null)} />
      {canManage && open && mode === 'none' && (
        <div className="flex flex-wrap gap-2" role="group" aria-label={T('القرار', 'Decision')}>
          <button type="button" className={outlineButton} disabled={busy} onClick={() => setMode('new_goal')}>{T('هدف جديد', 'New goal')}</button>
          <button type="button" className={outlineButton} disabled={busy} onClick={() => setMode('added')}>{T('أضِفه إلى هدف', 'Add to a goal')}</button>
          {ask.decision !== 'later' && <button type="button" className={outlineButton} disabled={busy} onClick={() => decide('later')}>{T('لاحقاً', 'Later')}</button>}
          {ask.decision !== 'no' && <button type="button" className={outlineButton} disabled={busy} onClick={() => setMode('no')}>{T('لا', 'No')}</button>}
        </div>
      )}
      {mode === 'no' && (
        <div className="space-y-3 rounded-xl border border-brand-earth/20 p-3">
          <TextField id={`ask-why-${ask.id}`} label={T('لماذا؟ (اختياري، يراه من كتب الطلب)', 'Why? (optional, the person who wrote it sees it)')} value={why} onChange={setWhy} />
          <div className="flex flex-wrap gap-2">
            <button type="button" className={outlineButton} disabled={busy} onClick={() => decide('no', why.trim() ? { note: why.trim() } : {})}><Busy busy={busy}>{T('قرّر: لا', 'Decide no')}</Busy></button>
            <button type="button" className={quietButton} onClick={() => setMode('none')}>{T('إلغاء', 'Cancel')}</button>
          </div>
        </div>
      )}
      {mode === 'new_goal' && (
        <div className="space-y-3 rounded-xl border border-brand-earth/20 p-3">
          <TextField id={`ask-title-${ask.id}`} label={T('اسم الهدف', 'Goal name')} value={title} onChange={setTitle} />
          <TextField id={`ask-end-${ask.id}`} label={T('الهدف النهائي: ما شكل النهاية؟ (10 أحرف على الأقل)', 'End goal: what does done look like? (at least 10 characters)')} value={endGoal} onChange={setEndGoal} multiline />
          <TextField id={`ask-checks-${ask.id}`} label={T('ينتهي عندما (نقطة في كل سطر، من 3 إلى 6)', 'Done when (one check per line, 3 to 6)')} value={checks} onChange={setChecks} multiline />
          <PickOne id={`ask-owner-${ask.id}`} label={T('المسؤول', 'Responsible')} value={owner} onChange={setOwner}
            options={data.team.map((p) => ({ value: p.userId, label: shortName(p.email) }))} />
          <DayField id={`ask-target-${ask.id}`} label={T('التاريخ المستهدف', 'Target date')} value={target} onChange={setTarget} today={today} optional />
          <div className="flex flex-wrap gap-2">
            <button type="button" className={outlineButton} disabled={busy || Boolean(newReason)}
              onClick={() => decide('new_goal', { title: title.trim(), endGoal: endGoal.trim(), ownerId: owner, checks: checkLines, ...(target.trim() ? { targetOn: target.trim() } : {}) })}>
              <Busy busy={busy}>{T('أنشئ الهدف', 'Create the goal')}</Busy>
            </button>
            <button type="button" className={quietButton} onClick={() => setMode('none')}>{T('إلغاء', 'Cancel')}</button>
          </div>
          <Why reason={newReason} />
        </div>
      )}
      {mode === 'added' && (
        <div className="space-y-3 rounded-xl border border-brand-earth/20 p-3">
          <PickOne id={`ask-goal-${ask.id}`} label={T('إلى أي هدف؟', 'To which goal?')} value={goalId} onChange={setGoalId}
            options={data.goals.map((g) => ({ value: g.id, label: g.title }))} />
          <Choices label={T('كيف؟', 'How?')} value={addAs} onChange={setAddAs} options={[
            { value: 'check' as const, label: T('نقطة في «ينتهي عندما»', 'A done-when check') },
            { value: 'ticket' as const, label: T('تذكرة تطوير', 'A development ticket') },
            { value: 'note' as const, label: T('ملاحظة في سجل الهدف', 'A note in the goal’s log') },
          ]} />
          {addAs === 'ticket' && (
            <PickOne id={`ask-space-${ask.id}`} label={T('مساحة العمل للتذكرة', 'The ticket’s workspace')} value={ticketSpace} onChange={setWorkspace}
              options={data.spaces.map((s) => ({ value: s.key, label: language === 'ar' ? s.nameAr : s.nameEn }))} />
          )}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={outlineButton} disabled={busy || Boolean(addReason)}
              onClick={() => decide('added', { goalId, asCheck: addAs === 'check', asTicket: addAs === 'ticket', ...(addAs === 'ticket' ? { workspace: ticketSpace } : {}) })}>
              <Busy busy={busy}>{T('أضِفه إلى الهدف', 'Add it to the goal')}</Busy>
            </button>
            <button type="button" className={quietButton} onClick={() => setMode('none')}>{T('إلغاء', 'Cancel')}</button>
          </div>
          <Why reason={addReason} />
        </div>
      )}
      {error && <Notice tone="danger">{error}</Notice>}
    </article>
  );
}
