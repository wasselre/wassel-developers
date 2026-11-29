// This week: what each person wrote in the last 7 days, day by day, with work outside the goals shown apart.
import type { HqSource } from '../../../data/hq';
import { loadWeek, shortName, type GoalUpdate } from '../../../data/goals';
import { useHqText } from '../../../hqI18n';
import { formatNumber } from '../../../i18n';
import { HqLink, type Navigate } from '../routes';
import { Chip, Empty, Loaded, card, useLoad } from '../ui';
import { useT } from '../dev/devUi';
import { goalStatusWords, useDayWords } from './goalUi';

export default function WeekTab({ source, today, navigate }: { source: HqSource; today: string; navigate: Navigate }) {
  const T = useT();
  const { language } = useHqText();
  const dayWords = useDayWords();
  const [state, reload] = useLoad(() => loadWeek(source), [source]);
  const n = (v: number) => formatNumber(v, language);
  return (
    <Loaded state={state} onRetry={reload}>{(week) => week.people.length === 0
      ? <Empty title={T('لم يكتب أحد تحديثاً هذا الأسبوع', 'Nobody wrote an update this week')} />
      : (
        <div className="space-y-5">
          <p className="text-base leading-7 text-brand-earth">{T('آخر 7 أيام. الأحدث أولاً.', 'The last 7 days, newest first.')}</p>
          {week.people.map((person) => {
            const days = [...new Set(person.updates.map((u) => u.day))];
            return (
              <section key={person.userId} aria-labelledby={`week-${person.userId}`} className={`${card} p-4 sm:p-5`}>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 id={`week-${person.userId}`} className="text-lg font-bold"><bdi>{shortName(person.email)}</bdi></h2>
                  <p className="text-sm text-brand-earth">
                    {T(`${person.days === 1 ? 'يوم واحد' : `${n(person.days)} أيام`} فيه تحديث · ${n(person.onGoals)} على الأهداف · ${n(person.outside)} خارجها`,
                      `${n(person.days)} ${person.days === 1 ? 'day' : 'days'} with updates · ${n(person.onGoals)} on goals · ${n(person.outside)} outside`)}
                  </p>
                </div>
                <div className="mt-3 space-y-4">
                  {days.map((day) => (
                    <div key={day}>
                      <h3 className="text-base font-bold text-brand-earth">{dayWords(day, today)}</h3>
                      <ul className="mt-1 space-y-2">
                        {person.updates.filter((u) => u.day === day).map((u) => <WeekLine key={u.id} update={u} navigate={navigate} />)}
                      </ul>
                    </div>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </Loaded>
  );
}

function WeekLine({ update, navigate }: { update: GoalUpdate; navigate: Navigate }) {
  const T = useT();
  return (
    <li className="rounded-xl border border-brand-earth/10 px-3 py-2 text-base leading-7">
      <p className="flex flex-wrap items-center gap-2 text-sm font-bold">
        {update.goalId
          ? <HqLink to={{ name: 'goal', id: update.goalId }} navigate={navigate} className="text-brand-earth underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-brand-earth">{update.goalTitle}</HqLink>
          : <Chip>{T('خارج الأهداف', 'Outside the goals')}</Chip>}
        {update.via === 'connector' && <span className="text-brand-earth">{T('عبر Claude', 'via Claude')}</span>}
        {update.statusTo && <span className="text-brand-earth">{T(`← ${goalStatusWords[update.statusTo][0]}`, `→ ${goalStatusWords[update.statusTo][1]}`)}</span>}
      </p>
      <p>{update.happened}</p>
      {update.blocked && <p><strong>{T('يوقفه:', 'Blocked by:')}</strong> {update.blocked}</p>}
      {update.next && <p className="text-brand-earth"><strong>{T('التالي:', 'Next:')}</strong> {update.next}</p>}
    </li>
  );
}
