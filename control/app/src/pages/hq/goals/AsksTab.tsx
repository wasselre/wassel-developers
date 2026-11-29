// New asks: whatever comes up on WhatsApp, on a call or in a meeting goes here in one line instead of being started.
// Whoever manages goals decides each one: a new goal, added to a goal, later, or no.
import { Inbox, Plus } from 'lucide-react';
import { useState } from 'react';
import type { HqSource } from '../../../data/hq';
import {
  ASK_WHERE, addDays, decideAsk, loadAsks, loadGoals, loadTeam, saveAsk, shortName, type Ask, type AskDecision, type AskWhere, type Goal, type GoalPerson,
} from '../../../data/goals';
import { useHqText } from '../../../hqI18n';
import { HqLink, type Navigate } from '../routes';
import { Busy, Chip, Choices, Empty, Loaded, Notice, TextField, card, mainButton, outlineButton, quietButton, useLoad } from '../ui';
import { Meta, PickOne, formatDate, useRefusal, useT } from '../dev/devUi';
import { DayField, dayValid, whereWords } from './goalUi';

type Filter = 'open' | 'decided';

export default function AsksTab({ source, canManage, navigate, today }: { source: HqSource; canManage: boolean; navigate: Navigate; today: string }) {
  const T = useT();
  const [filter, setFilter] = useState<Filter>('open');
  const [state, reload, replace] = useLoad(() => loadAsks(source, filter), [source, filter]);
  const [extra] = useLoad(async () => canManage ? { goals: (await loadGoals(source)).goals, team: await loadTeam(source) } : { goals: [] as Goal[], team: [] as GoalPerson[] }, [source, canManage]);
  return (
    <div className="space-y-5">
      <AddAsk source={source} onAdded={(ask) => { if (filter === 'open' && state.kind === 'ready') replace([ask, ...state.data]); else reload(); }} />
      <Choices label={T('اعرض', 'Show')} value={filter} onChange={setFilter} options={[
        { value: 'open' as const, label: T('تنتظر القرار', 'Waiting for a decision') },
        { value: 'decided' as const, label: T('تقرّر فيها', 'Decided') },
      ]} />
      <Loaded state={state} onRetry={reload}>{(asks) => asks.length === 0
        ? <Empty icon={<Inbox aria-hidden="true" className="mx-auto text-brand-copper" size={24} />} title={filter === 'open' ? T('لا طلبات تنتظر', 'No asks waiting') : T('لم يُقرَّر في طلب بعد', 'No ask decided yet')} />
        : (
          <ul className="space-y-3">
            {asks.map((ask) => (
              <li key={ask.id}>
                <AskRow ask={ask} source={source} canManage={canManage} navigate={navigate} today={today}
                  goals={extra.kind === 'ready' ? extra.data.goals : []} team={extra.kind === 'ready' ? extra.data.team : []}
                  onDecided={(next) => replace(asks.flatMap((a) => (a.id !== next.id ? [a] : filter === 'open' && next.decision !== 'later' ? [] : [next])))} />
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
  const save = async () => {
    setBusy(true); setMessage(null);
    try {
      const ask = await saveAsk(source, { title: title.trim(), askedBy: askedBy.trim(), whereFrom: where, note: note.trim() });
      setTitle(''); setAskedBy(''); setNote('');
      setMessage({ tone: 'success', text: T(`أضفنا «${ask.title}» إلى الطلبات الجديدة.`, `Added “${ask.title}” to New asks.`) });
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
      <button type="button" className={mainButton} disabled={busy || title.trim().length < 3} aria-disabled={busy || undefined} onClick={save}>
        <Busy busy={busy}><Plus aria-hidden="true" size={18} />{T('أضف إلى الطلبات الجديدة', 'Add to New asks')}</Busy>
      </button>
    </section>
  );
}

const decisionWords: Record<AskDecision, [string, string]> = {
  new_goal: ['صار هدفاً جديداً', 'Became a new goal'],
  added: ['أُضيف إلى هدف', 'Added to a goal'],
  later: ['لاحقاً', 'Later'],
  no: ['لا', 'No'],
};

function AskRow({ ask, source, canManage, navigate, today, goals, team, onDecided }: {
  ask: Ask; source: HqSource; canManage: boolean; navigate: Navigate; today: string; goals: Goal[]; team: GoalPerson[]; onDecided: (ask: Ask) => void;
}) {
  const T = useT();
  const { language } = useHqText();
  const refusal = useRefusal();
  const [mode, setMode] = useState<'none' | 'new_goal' | 'added'>('none');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [endGoal, setEndGoal] = useState('');
  const [owner, setOwner] = useState('');
  const [target, setTarget] = useState(addDays(today, 30));
  const [goalId, setGoalId] = useState('');
  const [asCheck, setAsCheck] = useState(true);
  const open = ask.decision === null || ask.decision === 'later';
  const decide = async (decision: AskDecision, extra: Record<string, unknown> = {}) => {
    setBusy(true); setError('');
    try {
      onDecided(await decideAsk(source, { id: ask.id, decision, ...extra }));
      setMode('none');
    } catch (failure) {
      setError(refusal(failure));
    } finally {
      setBusy(false);
    }
  };
  return (
    <article className={`${card} space-y-3 p-4`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-lg font-bold leading-7">{ask.title}</h3>
          <Meta parts={[ask.askedBy && T(`طلبه: ${ask.askedBy}`, `Asked by ${ask.askedBy}`), T(...whereWords[ask.whereFrom]), formatDate(ask.createdAt, language),
            ask.createdByEmail && T(`كتبه ${shortName(ask.createdByEmail)}`, `written by ${shortName(ask.createdByEmail)}`), ask.via === 'connector' && T('عبر Claude', 'via Claude')]} />
          {ask.note && <p className="mt-1 text-base leading-7">{ask.note}</p>}
        </div>
        {ask.decision && <Chip tone={ask.decision === 'no' ? 'neutral' : ask.decision === 'later' ? 'neutral' : 'success'}>{T(...decisionWords[ask.decision])}</Chip>}
      </div>
      {ask.goalId && <p className="text-base"><HqLink to={{ name: 'goal', id: ask.goalId }} navigate={navigate} className="font-bold text-brand-earth underline underline-offset-4">{ask.goalTitle}</HqLink></p>}
      {ask.decisionNote && <p className="text-base text-brand-earth">{ask.decisionNote}</p>}
      {canManage && open && mode === 'none' && (
        <div className="flex flex-wrap gap-2" role="group" aria-label={T('القرار', 'Decision')}>
          <button type="button" className={outlineButton} disabled={busy} onClick={() => setMode('new_goal')}>{T('هدف جديد', 'New goal')}</button>
          <button type="button" className={outlineButton} disabled={busy} onClick={() => setMode('added')}>{T('أضِفه إلى هدف', 'Add to a goal')}</button>
          {ask.decision !== 'later' && <button type="button" className={outlineButton} disabled={busy} onClick={() => decide('later')}>{T('لاحقاً', 'Later')}</button>}
          <button type="button" className={outlineButton} disabled={busy} onClick={() => decide('no')}>{T('لا', 'No')}</button>
        </div>
      )}
      {mode === 'new_goal' && (
        <div className="space-y-3 rounded-xl border border-brand-earth/20 p-3">
          <TextField id={`ask-end-${ask.id}`} label={T('الهدف النهائي: ما شكل النهاية؟', 'End goal: what does done look like?')} value={endGoal} onChange={setEndGoal} multiline />
          <PickOne id={`ask-owner-${ask.id}`} label={T('المسؤول', 'Responsible')} value={owner} onChange={setOwner} emptyLabel={T('لاحقاً', 'Later')}
            options={team.map((p) => ({ value: p.userId, label: shortName(p.email), hint: p.email }))} />
          <DayField id={`ask-target-${ask.id}`} label={T('التاريخ المستهدف', 'Target date')} value={target} onChange={setTarget} today={today} optional />
          <div className="flex flex-wrap gap-2">
            <button type="button" className={mainButton} disabled={busy || endGoal.trim().length < 10 || !dayValid(target, today, { optional: true })}
              onClick={() => decide('new_goal', { endGoal: endGoal.trim(), ...(owner ? { ownerId: owner } : {}), ...(target.trim() ? { targetOn: target.trim() } : {}) })}>
              <Busy busy={busy}>{T('أنشئ الهدف', 'Create the goal')}</Busy>
            </button>
            <button type="button" className={quietButton} onClick={() => setMode('none')}>{T('إلغاء', 'Cancel')}</button>
          </div>
        </div>
      )}
      {mode === 'added' && (
        <div className="space-y-3 rounded-xl border border-brand-earth/20 p-3">
          <PickOne id={`ask-goal-${ask.id}`} label={T('إلى أي هدف؟', 'To which goal?')} value={goalId} onChange={setGoalId}
            options={goals.map((g) => ({ value: g.id, label: g.title }))} />
          <label className="flex min-h-11 items-center gap-2 text-base">
            <input type="checkbox" className="size-5 accent-[#6B4226]" checked={asCheck} onChange={(event) => setAsCheck(event.target.checked)} />
            {T('أضِفه أيضاً نقطةً في «ينتهي عندما»', 'Also add it as a done-when check')}
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={mainButton} disabled={busy || !goalId} onClick={() => decide('added', { goalId, asCheck })}><Busy busy={busy}>{T('أضِفه إلى الهدف', 'Add it to the goal')}</Busy></button>
            <button type="button" className={quietButton} onClick={() => setMode('none')}>{T('إلغاء', 'Cancel')}</button>
          </div>
        </div>
      )}
      {error && <Notice tone="danger">{error}</Notice>}
    </article>
  );
}
