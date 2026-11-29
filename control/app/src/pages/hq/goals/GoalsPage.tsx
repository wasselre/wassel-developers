// Development goals (owner decisions 2026-11-29): every product the team is building, its full end goal and the
// daily updates, so nothing gets lost between WhatsApp chats and meetings. Tabs: all goals (with filters for what
// needs attention), my goals (today's updates), this week (who wrote what), new asks (the inbox whoever manages goals
// decides) and finished.
import { ArrowDown, ArrowUp, ListChecks, Plus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { loadGoals, needsYou, orderGoals, postUpdate, type Goal, type GoalList } from '../../../data/goals';
import type { HqSource } from '../../../data/hq';
import { useHqText } from '../../../hqI18n';
import { formatNumber } from '../../../i18n';
import { useCan } from '../access';
import { HqLink, type GoalsTab, type HqRoute, type Navigate } from '../routes';
import { Busy, Denied, Empty, Loaded, Notice, PageTitle, TextField, mainButton, useLoad } from '../ui';
import { useRefusal, useT } from '../dev/devUi';
import AsksTab from './AsksTab';
import GoalPage from './GoalPage';
import WeekTab from './WeekTab';
import { GoalCard, outlineButton, q, quietButton, Why } from './goalUi';

// The short words fit three sections and «المزيد» on one line of a phone (P6.1, P6.3).
const TABS: { tab: GoalsTab; ar: string; en: string; arShort: string; enShort: string }[] = [
  { tab: 'all', ar: 'كل الأهداف', en: 'All goals', arShort: 'الكل', enShort: 'All' },
  { tab: 'mine', ar: 'أهدافي', en: 'My goals', arShort: 'أهدافي', enShort: 'Mine' },
  { tab: 'asks', ar: 'الطلبات الجديدة', en: 'New asks', arShort: 'الطلبات', enShort: 'Asks' },
  { tab: 'week', ar: 'هذا الأسبوع', en: 'This week', arShort: 'الأسبوع', enShort: 'Week' },
  { tab: 'finished', ar: 'المنجزة والملغاة', en: 'Finished', arShort: 'المنجزة', enShort: 'Finished' },
];

/** On a phone: the first two sections, then the one shown if it is further along (else the third). */
function phoneTabs(tab: GoalsTab): GoalsTab[] {
  const third = TABS.findIndex((item) => item.tab === tab) >= 2 ? tab : TABS[2]!.tab;
  return [TABS[0]!.tab, TABS[1]!.tab, third];
}

type Filter = 'attention' | 'late' | 'quiet' | null;

/** «المزيد» on a phone: the other sections in a panel right under the tab row (P6.1). HQ keeps no overlays
 * (fleet-view design test), so the "sheet" opens in place instead of over the page; Escape or «إغلاق» closes it. */
function MoreSheet({ tab, openAsks, navigate, onClose }: { tab: GoalsTab; openAsks: number; navigate: Navigate; onClose: (back: boolean) => void }) {
  const T = useT();
  const { language } = useHqText();
  const first = useRef<HTMLAnchorElement | null>(null);
  useEffect(() => {
    first.current?.focus();
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(true); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);
  const rest = TABS.filter((item) => !phoneTabs(tab).includes(item.tab));
  return (
    <div id="goals-more" className="mt-2 rounded-2xl border border-brand-earth/15 bg-white p-3 shadow-sm sm:hidden">
      <ul className="space-y-1">
        {rest.map((item, index) => (
          <li key={item.tab}>
            <HqLink to={{ name: 'goals', tab: item.tab }} navigate={(to) => { onClose(false); navigate(to); }} linkRef={index === 0 ? (node) => { first.current = node; } : undefined}
              className="flex min-h-12 items-center rounded-xl px-3 text-lg font-bold text-brand-shade focus-visible:outline-2 focus-visible:outline-brand-earth">
              {T(item.ar, item.en)}
              {item.tab === 'asks' && openAsks > 0 && <span className="ms-1 text-sm">({formatNumber(openAsks, language)})</span>}
            </HqLink>
          </li>
        ))}
      </ul>
      <button type="button" className={`${quietButton} mt-1 w-full`} onClick={() => onClose(true)}>{T('إغلاق', 'Close')}</button>
    </div>
  );
}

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
  const [filter, setFilter] = useState<Filter>(null);
  const [more, setMore] = useState(false);
  // Closing «المزيد» with Escape or «إغلاق» gives focus back to its button (DUI2-2).
  const moreButton = useRef<HTMLButtonElement | null>(null);
  const scope = tab === 'mine' ? { person: 'me' } : tab === 'finished' ? { status: 'finished' as const } : {};
  const [state, reload, replace, refresh] = useLoad(() => loadGoals(source, scope), [source, tab]);
  const n = (v: number) => formatNumber(v, language);
  const attentionWord = canManage ? T('تحتاجك', 'need you') : T('تحتاج انتباهاً', 'need attention');
  return (
    <>
      <PageTitle
        title={T('أهداف التطوير', 'Development goals')}
        hint={T('كل ما نبنيه، وهدفه النهائي كاملاً، وما حدث فيه كل يوم. يكتب كل شخص تحديثاً يومياً لكل هدف اشتغل عليه.', 'Everything we are building, its full end goal, and what happened each day. Everyone writes a daily update for each goal they worked on.')}
        actions={<>
          {canManage && tab === 'all' && <HqLink className={mainButton} navigate={navigate} to={{ name: 'goal', id: 'new' }}><Plus aria-hidden="true" size={18} />{T('هدف جديد', 'New goal')}</HqLink>}
          <button type="button" className={quietButton} onClick={reload}>{T('إعادة التحميل', 'Reload')}</button>
        </>}
      />
      <Loaded state={state} onRetry={reload}>{(list) => {
        const active = list.goals.filter((g) => g.status !== 'done' && g.status !== 'dropped');
        const counts: { key: Exclude<Filter, null>; value: number; label: string }[] = [
          { key: 'attention', value: active.filter((g) => needsYou(g, canManage)).length, label: attentionWord },
          { key: 'late', value: active.filter((g) => g.late).length, label: T('متأخرة', 'late') },
          { key: 'quiet', value: active.filter((g) => g.quiet).length, label: T('بلا تحديث', 'without updates') },
        ];
        return (
          <div className="mt-6 space-y-5">
            {tab === 'all' && (
              <div className="flex flex-wrap gap-2" role="group" aria-label={T('اعرض فقط', 'Show only')}>
                {counts.map((count) => (
                  <button key={count.key} type="button" aria-pressed={filter === count.key} onClick={() => setFilter(filter === count.key ? null : count.key)}
                    className={`min-h-11 rounded-xl border px-3 py-1.5 text-base text-brand-earth focus-visible:outline-2 focus-visible:outline-brand-earth sm:min-h-10 ${filter === count.key ? 'border-2 border-brand-copper bg-brand-sand' : 'border-brand-earth/20 bg-white'}`}>
                    <strong className="text-lg tabular-nums text-brand-shade">{n(count.value)}</strong> {count.label}
                  </button>
                ))}
                <HqLink to={{ name: 'goals', tab: 'asks' }} navigate={navigate}
                  className="inline-flex min-h-11 items-center rounded-xl border border-brand-earth/20 bg-white px-3 py-1.5 text-base text-brand-earth focus-visible:outline-2 focus-visible:outline-brand-earth sm:min-h-10">
                  <strong className="me-1 text-lg tabular-nums text-brand-shade">{n(list.openAsks)}</strong>{T('طلبات جديدة', 'new asks')}
                </HqLink>
              </div>
            )}
            <nav aria-label={T('أقسام الأهداف', 'Goals sections')} className="border-b border-brand-earth/15">
              <ul className="flex flex-nowrap gap-x-1 sm:flex-wrap">
                {TABS.map((item) => {
                  // A phone shows three sections and "More" (P6.1); the section shown always stays visible.
                  const tucked = !phoneTabs(tab).includes(item.tab);
                  return (
                    <li key={item.tab} className={tucked ? 'hidden sm:block' : 'shrink-0'}>
                      <HqLink to={{ name: 'goals', tab: item.tab }} navigate={navigate} current={item.tab === tab}
                        className={`inline-flex min-h-11 items-center whitespace-nowrap border-b-2 px-2 text-base font-bold focus-visible:outline-2 focus-visible:outline-brand-earth sm:px-3 ${item.tab === tab ? 'border-brand-earth text-brand-shade' : 'border-transparent text-brand-earth'}`}>
                        <span className="sm:hidden">{T(item.arShort, item.enShort)}</span><span className="hidden sm:inline">{T(item.ar, item.en)}</span>
                        {item.tab === 'asks' && list.openAsks > 0 && <span className="ms-1 text-sm">({n(list.openAsks)})</span>}
                      </HqLink>
                    </li>
                  );
                })}
                <li className="shrink-0 sm:hidden"><button ref={moreButton} type="button" aria-expanded={more} aria-controls="goals-more" className="inline-flex min-h-11 items-center whitespace-nowrap px-2 text-base font-bold text-brand-earth focus-visible:outline-2 focus-visible:outline-brand-earth" onClick={() => setMore(!more)}>{T('المزيد', 'More')}</button></li>
              </ul>
              {more && <MoreSheet tab={tab} openAsks={list.openAsks} navigate={navigate} onClose={(back) => { setMore(false); if (back) moreButton.current?.focus(); }} />}
            </nav>
            {tab === 'all' && <AllGoals source={source} list={list} navigate={navigate} canManage={canManage} filter={filter} onOrdered={replace} />}
            {tab === 'mine' && <MyGoals source={source} list={list} navigate={navigate} onPosted={refresh} />}
            {tab === 'week' && <WeekTab source={source} today={list.today} navigate={navigate} />}
            {tab === 'asks' && <AsksTab source={source} canManage={canManage} navigate={navigate} today={list.today} onCountsChanged={refresh} />}
            {tab === 'finished' && (list.goals.length === 0
              ? <Empty title={T('لا أهداف منجزة بعد', 'No finished goals yet')} />
              : <Grid>{list.goals.map((goal) => <GoalCard key={goal.id} goal={goal} today={list.today} navigate={navigate} />)}</Grid>)}
          </div>
        );
      }}</Loaded>
    </>
  );
}

function Grid({ children }: { children: React.ReactNode }) {
  return <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{children}</div>;
}

/** Every active goal in the owner's order, numbered; a filter narrows to what needs attention, is late or is quiet.
 * Whoever manages goals moves a goal earlier or later in the order (a single list, so "earlier" is unambiguous). */
function AllGoals({ source, list, navigate, canManage, filter, onOrdered }: {
  source: HqSource; list: GoalList; navigate: Navigate; canManage: boolean; filter: Filter; onOrdered: (list: GoalList) => void;
}) {
  const T = useT();
  const refusal = useRefusal();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [arranging, setArranging] = useState(false);
  const goals = list.goals;
  if (goals.length === 0) {
    return <Empty title={T('لا أهداف بعد', 'No goals yet')} hint={canManage ? T('ابدأ بأول هدف: اكتب ما نبنيه وشكل النهاية.', 'Start with the first goal: write what we are building and what done looks like.') : T('ينشئ الأهداف من لديه صلاحية إدارتها.', 'Goals are created by whoever manages them.')} />;
  }
  const shown = goals.filter((g) => filter === null || (filter === 'attention' ? needsYou(g, canManage) : filter === 'late' ? g.late : g.quiet));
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
    <section aria-labelledby="goals-all" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="goals-all" className="text-xl font-bold">{filter === null ? T('كل الأهداف بالترتيب', 'All goals in order') : T('الأهداف المختارة', 'Goals shown')}</h2>
        {canManage && filter === null && (
          <button type="button" className={outlineButton} aria-pressed={arranging} onClick={() => setArranging(!arranging)}>
            <ListChecks aria-hidden="true" size={18} />{arranging ? T('انتهيت من الترتيب', 'Done arranging') : T('رتّب الأهداف', 'Arrange the goals')}
          </button>
        )}
      </div>
      <p className="text-base text-brand-earth">{T('أعلى 3 أهداف لكل شخص تحمل «الآن».', 'Each person’s top 3 goals are marked “Now”.')}</p>
      {error && <Notice tone="danger">{error}</Notice>}
      {shown.length === 0 && <Empty title={T('لا شيء هنا الآن', 'Nothing here right now')} />}
      {arranging ? (
        <ol className="space-y-2">
          {goals.map((goal, index) => (
            <li key={goal.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-brand-earth/20 bg-white px-3 py-2">
              <span className="min-w-0 text-base font-bold"><span className="me-2 text-brand-earth">{formatNumber(index + 1, 'en')}.</span><bdi>{goal.title}</bdi></span>
              <span className="flex gap-2">
                <button type="button" className={outlineButton} disabled={busy || index === 0} onClick={() => move(goal, -1)} aria-label={T(`انقل «${q(goal.title)}» قبل الذي فوقه`, `Move “${q(goal.title)}” earlier`)}><ArrowUp aria-hidden="true" size={18} />{T('قبله', 'Earlier')}</button>
                <button type="button" className={outlineButton} disabled={busy || index === goals.length - 1} onClick={() => move(goal, 1)} aria-label={T(`انقل «${q(goal.title)}» بعد الذي تحته`, `Move “${q(goal.title)}” later`)}><ArrowDown aria-hidden="true" size={18} />{T('بعده', 'Later')}</button>
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <Grid>{shown.map((goal) => <GoalCard key={goal.id} goal={goal} today={list.today} navigate={navigate} position={goals.indexOf(goal) + 1} />)}</Grid>
      )}
    </section>
  );
}

/** The person's own goals with today's update one click away, and work outside the goals. */
function MyGoals({ source, list, navigate, onPosted }: { source: HqSource; list: GoalList; navigate: Navigate; onPosted: () => void }) {
  const T = useT();
  const { language } = useHqText();
  const mine = list.goals;
  const left = mine.filter((g) => g.status !== 'paused' && !list.updatedToday.includes(g.id));
  return (
    <div className="space-y-6">
      {mine.length === 0
        ? <Empty title={T('لا أهداف مسندة إليك', 'No goals are assigned to you')} hint={T('يمكنك كتابة العمل خارج الأهداف أدناه، أو إضافة طلب جديد.', 'You can still write work outside the goals below, or add a new ask.')}
            action={<HqLink className={outlineButton} navigate={navigate} to={{ name: 'goals', tab: 'asks' }}>{T('أضف طلباً جديداً', 'Add a new ask')}</HqLink>} />
        : (
          <p className="text-base leading-7 text-brand-earth">
            {left.length === 0
              ? T('كتبت تحديث اليوم لكل أهدافك.', 'You wrote today’s update for all your goals.')
              : T(`آخر اليوم: اكتب تحديثاً لكل هدف اشتغلت عليه. بقي ${formatNumber(left.length, language)}.`, `At the end of the day, write an update for each goal you worked on. ${formatNumber(left.length, language)} left.`)}
            {' '}{T('ويمكن أن يكتبه Claude الخاص بك: قل له «اكتب تحديث اليوم».', 'Your Claude can write it too: tell it “write today’s update”.')}
          </p>
        )}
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
  const reason = text.trim().length < 3 ? T('اكتب ما عملت عليه (3 أحرف على الأقل) لتحفظ.', 'Write what you worked on (at least 3 characters) to save.') : null;
  const save = async () => {
    setBusy(true); setMessage(null);
    try {
      await postUpdate(source, { happened: text.trim() });
      setText('');
      setMessage({ tone: 'success', text: T('سجّلنا العمل خارج الأهداف. صحّحه اليوم من «هذا الأسبوع».', 'Saved your outside work. Correct it today from “This week”.') });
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
      <button type="button" className={mainButton} disabled={busy || Boolean(reason)} aria-disabled={busy || undefined} onClick={save}>
        <Busy busy={busy}>{T('حفظ العمل خارج الأهداف', 'Save outside work')}</Busy>
      </button>
      <Why reason={reason} />
    </section>
  );
}
