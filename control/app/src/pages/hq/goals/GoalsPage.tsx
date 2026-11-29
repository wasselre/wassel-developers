// Development goals (owner decisions 2026-11-29): every product the team is building, its full end goal and the
// daily updates, so nothing gets lost between WhatsApp chats and meetings. Tabs: all goals (what needs the owner
// first), my goals (today's updates), this week (who wrote what), new asks (the inbox the owner decides) and finished.
import { ArrowDown, ArrowUp, Plus } from 'lucide-react';
import { useState } from 'react';
import { loadGoals, needsYou, orderGoals, postUpdate, type Goal, type GoalList } from '../../../data/goals';
import type { HqSource } from '../../../data/hq';
import { useHqText } from '../../../hqI18n';
import { formatNumber } from '../../../i18n';
import { useCan } from '../access';
import { HqLink, type GoalsTab, type HqRoute, type Navigate } from '../routes';
import { Busy, Denied, Empty, Loaded, Notice, PageTitle, TextField, mainButton, outlineButton, quietButton, useLoad } from '../ui';
import { useRefusal, useT } from '../dev/devUi';
import AsksTab from './AsksTab';
import GoalPage from './GoalPage';
import WeekTab from './WeekTab';
import { GoalCard } from './goalUi';

const TABS: { tab: GoalsTab; ar: string; en: string }[] = [
  { tab: 'all', ar: 'كل الأهداف', en: 'All goals' },
  { tab: 'mine', ar: 'أهدافي', en: 'My goals' },
  { tab: 'week', ar: 'هذا الأسبوع', en: 'This week' },
  { tab: 'asks', ar: 'الطلبات الجديدة', en: 'New asks' },
  { tab: 'finished', ar: 'المنجزة والملغاة', en: 'Finished' },
];

export default function GoalsPage({ source, route, navigate }: { source: HqSource; route: HqRoute; navigate: Navigate }) {
  const allowed = useCan('hq.dev.use');
  if (!allowed) return <Denied permission="hq.dev.use" />;
  if (route.name === 'goal') return <GoalPage key={route.id} source={source} id={route.id} navigate={navigate} />;
  if (route.name !== 'goals') return null;
  return <Home key={route.tab ?? 'all'} source={source} tab={route.tab ?? 'all'} navigate={navigate} />;
}

function Home({ source, tab, navigate }: { source: HqSource; tab: GoalsTab; navigate: Navigate }) {
  const T = useT();
  const { language } = useHqText();
  const canManage = useCan('hq.goals.manage');
  const filter = tab === 'mine' ? { person: 'me' } : tab === 'finished' ? { status: 'finished' as const } : {};
  const [state, reload, replace] = useLoad(() => loadGoals(source, filter), [source, tab]);
  const n = (v: number) => formatNumber(v, language);
  return (
    <>
      <PageTitle
        title={T('أهداف التطوير', 'Development goals')}
        hint={T('كل ما نبنيه، وهدفه النهائي كاملاً، وما حدث فيه كل يوم. يكتب كل شخص تحديثاً يومياً لكل هدف اشتغل عليه.', 'Everything we are building, its full end goal, and what happened each day. Everyone writes a daily update for each goal they worked on.')}
        actions={<>
          {canManage && <HqLink className={mainButton} navigate={navigate} to={{ name: 'goal', id: 'new' }}><Plus aria-hidden="true" size={18} />{T('هدف جديد', 'New goal')}</HqLink>}
          <button type="button" className={quietButton} onClick={reload}>{T('تحديث', 'Refresh')}</button>
        </>}
      />
      <Loaded state={state} onRetry={reload}>{(list) => {
        const active = list.goals.filter((g) => g.status !== 'done' && g.status !== 'dropped');
        return (
          <div className="mt-6 space-y-5">
            {tab !== 'finished' && (
              <ul className="flex flex-wrap gap-2" aria-label={T('بنظرة واحدة', 'At a glance')}>
                <Count value={n(active.length)} label={T('أهداف قائمة', 'active goals')} />
                <Count value={n(active.filter(needsYou).length)} label={T('تحتاجك', 'need you')} />
                <Count value={n(active.filter((g) => g.late).length)} label={T('متأخرة', 'late')} />
                <Count value={n(active.filter((g) => g.quiet).length)} label={T('هادئة', 'quiet')} />
                <Count value={n(list.openAsks)} label={T('طلبات جديدة', 'new asks')} />
              </ul>
            )}
            <nav aria-label={T('أقسام الأهداف', 'Goals sections')} className="border-b border-brand-earth/15">
              <ul className="flex flex-wrap gap-x-1">
                {TABS.map((item) => (
                  <li key={item.tab}>
                    <HqLink to={{ name: 'goals', tab: item.tab }} navigate={navigate}
                      className={`inline-flex min-h-11 items-center border-b-2 px-3 text-base font-bold focus-visible:outline-2 focus-visible:outline-brand-earth ${item.tab === tab ? 'border-brand-earth text-brand-shade' : 'border-transparent text-brand-earth'}`}>
                      <span aria-current={item.tab === tab ? 'page' : undefined}>{T(item.ar, item.en)}</span>
                      {item.tab === 'asks' && list.openAsks > 0 && <span className="ms-1 text-sm">({n(list.openAsks)})</span>}
                    </HqLink>
                  </li>
                ))}
              </ul>
            </nav>
            {tab === 'all' && <AllGoals source={source} list={list} navigate={navigate} canManage={canManage} onOrdered={replace} />}
            {tab === 'mine' && <MyGoals source={source} list={list} navigate={navigate} onPosted={reload} />}
            {tab === 'week' && <WeekTab source={source} today={list.today} navigate={navigate} />}
            {tab === 'asks' && <AsksTab source={source} canManage={canManage} navigate={navigate} today={list.today} />}
            {tab === 'finished' && (list.goals.length === 0
              ? <Empty title={T('لا أهداف منجزة بعد', 'No finished goals yet')} />
              : <Grid>{list.goals.map((goal) => <GoalCard key={goal.id} goal={goal} today={list.today} navigate={navigate} />)}</Grid>)}
          </div>
        );
      }}</Loaded>
    </>
  );
}

function Count({ value, label }: { value: string; label: string }) {
  return <li className="rounded-xl border border-brand-earth/20 bg-white px-3 py-1.5 text-base"><strong className="text-lg tabular-nums">{value}</strong> {label}</li>;
}

function Grid({ children }: { children: React.ReactNode }) {
  return <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{children}</div>;
}

/** Needs-you first, then every active goal in the owner's order; managers move a goal up or down. */
function AllGoals({ source, list, navigate, canManage, onOrdered }: { source: HqSource; list: GoalList; navigate: Navigate; canManage: boolean; onOrdered: (list: GoalList) => void }) {
  const T = useT();
  const refusal = useRefusal();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const goals = list.goals;
  if (goals.length === 0) {
    return <Empty title={T('لا أهداف بعد', 'No goals yet')} hint={canManage ? T('ابدأ بأول هدف: اكتب ما نبنيه وشكل النهاية.', 'Start with the first goal: write what we are building and what done looks like.') : T('ينشئ صاحب الصلاحية الأهداف.', 'Goals are created by whoever manages them.')}
      action={canManage ? <HqLink className={mainButton} navigate={navigate} to={{ name: 'goal', id: 'new' }}><Plus aria-hidden="true" size={18} />{T('هدف جديد', 'New goal')}</HqLink> : undefined} />;
  }
  const urgent = goals.filter(needsYou);
  const move = async (goal: Goal, by: -1 | 1) => {
    const ids = goals.map((g) => g.id);
    const at = ids.indexOf(goal.id);
    const to = at + by;
    if (to < 0 || to >= ids.length) return;
    [ids[at], ids[to]] = [ids[to]!, ids[at]!];
    setBusy(true); setError('');
    try {
      await orderGoals(source, ids);
      onOrdered({ ...list, goals: ids.map((id) => goals.find((g) => g.id === id)!) });
    } catch (failure) {
      setError(refusal(failure));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-6">
      {urgent.length > 0 && (
        <section aria-labelledby="goals-urgent" className="space-y-3">
          <h2 id="goals-urgent" className="text-xl font-bold">{T('تحتاجك', 'Need you')}</h2>
          <p className="text-base text-brand-earth">{T('متوقفة، أو جاهزة لتأكيدك، أو متأخرة عن تاريخها.', 'Stuck, ready for you to check, or past their target date.')}</p>
          <Grid>{urgent.map((goal) => <GoalCard key={goal.id} goal={goal} today={list.today} navigate={navigate} />)}</Grid>
        </section>
      )}
      <section aria-labelledby="goals-all" className="space-y-3">
        <h2 id="goals-all" className="text-xl font-bold">{T('كل الأهداف بالترتيب', 'All goals in order')}</h2>
        {error && <Notice tone="danger">{error}</Notice>}
        <Grid>{goals.map((goal, index) => (
          <GoalCard key={goal.id} goal={goal} today={list.today} navigate={navigate} actions={canManage ? <>
            <button type="button" className={outlineButton} disabled={busy || index === 0} onClick={() => move(goal, -1)} aria-label={T(`انقل «${goal.title}» للأعلى`, `Move “${goal.title}” up`)}><ArrowUp aria-hidden="true" size={18} />{T('للأعلى', 'Up')}</button>
            <button type="button" className={outlineButton} disabled={busy || index === goals.length - 1} onClick={() => move(goal, 1)} aria-label={T(`انقل «${goal.title}» للأسفل`, `Move “${goal.title}” down`)}><ArrowDown aria-hidden="true" size={18} />{T('للأسفل', 'Down')}</button>
          </> : undefined} />
        ))}</Grid>
      </section>
    </div>
  );
}

/** The person's own goals with today's update one click away, and work outside the goals. */
function MyGoals({ source, list, navigate, onPosted }: { source: HqSource; list: GoalList; navigate: Navigate; onPosted: () => void }) {
  const T = useT();
  const { language } = useHqText();
  const mine = list.goals;
  const left = mine.filter((g) => !list.updatedToday.includes(g.id));
  return (
    <div className="space-y-6">
      <p className="text-base leading-7 text-brand-earth">
        {mine.length === 0
          ? T('لا أهداف مسندة إليك.', 'No goals are assigned to you.')
          : left.length === 0
            ? T('كتبت تحديث اليوم لكل أهدافك.', 'You wrote today’s update for all your goals.')
            : T(`آخر اليوم: اكتب تحديثاً لكل هدف اشتغلت عليه. بقي ${formatNumber(left.length, language)}.`, `At the end of the day, write an update for each goal you worked on. ${formatNumber(left.length, language)} left.`)}
        {' '}{T('ويمكن أن يكتبه Claude الخاص بك: قل له «اكتب تحديث اليوم».', 'Your Claude can write it too: tell it “write today’s update”.')}
      </p>
      {mine.length > 0 && (
        <Grid>{mine.map((goal) => (
          <GoalCard key={goal.id} goal={goal} today={list.today} navigate={navigate} updatedToday={list.updatedToday.includes(goal.id)}
            actions={<HqLink className={outlineButton} navigate={navigate} to={{ name: 'goal', id: goal.id }}>{list.updatedToday.includes(goal.id) ? T('افتح الهدف', 'Open the goal') : T('اكتب تحديث اليوم', 'Write today’s update')}</HqLink>} />
        ))}</Grid>
      )}
      <OutsideWork source={source} count={list.outsideToday} onPosted={onPosted} />
    </div>
  );
}

function OutsideWork({ source, count, onPosted }: { source: HqSource; count: number; onPosted: () => void }) {
  const T = useT();
  const { language } = useHqText();
  const refusal = useRefusal();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  const save = async () => {
    setBusy(true); setMessage(null);
    try {
      await postUpdate(source, { happened: text.trim() });
      setText('');
      setMessage({ tone: 'success', text: T('سجّلنا العمل خارج الأهداف.', 'Saved: work outside the goals.') });
      onPosted();
    } catch (failure) {
      setMessage({ tone: 'danger', text: refusal(failure) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <section aria-labelledby="goals-outside" className="space-y-3 rounded-2xl border border-brand-earth/20 bg-white p-4 sm:p-5">
      <h2 id="goals-outside" className="text-lg font-bold">{T('عمل خارج الأهداف', 'Work outside the goals')}</h2>
      <p className="text-base leading-7 text-brand-earth">{T('إن قضيت وقتاً على شيء ليس تحت أي هدف، اكتبه هنا حتى يُرى كم من الأسبوع ذهب خارج الخطة.', 'If you spent time on something under no goal, write it here so we can see how much of the week went off the plan.')}
        {count > 0 && <> {T(`كتبت اليوم ${formatNumber(count, language)}.`, `You wrote ${formatNumber(count, language)} today.`)}</>}</p>
      <TextField id="outside-text" label={T('ماذا عملت؟', 'What did you work on?')} value={text} onChange={setText} multiline />
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      <button type="button" className={mainButton} disabled={busy || text.trim().length < 3} aria-disabled={busy || undefined} onClick={save}>
        <Busy busy={busy}>{T('حفظ العمل خارج الأهداف', 'Save outside work')}</Busy>
      </button>
    </section>
  );
}
