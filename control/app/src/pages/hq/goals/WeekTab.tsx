// This week: everyone on the team, day by day, with work outside the goals shown apart. Whoever wrote nothing is
// listed too, because that is the drift worth seeing. One's own lines can be corrected the same day.
import type { HqSource } from '../../../data/hq';
import { loadWeek, shortName } from '../../../data/goals';
import { useHqText } from '../../../hqI18n';
import { formatNumber } from '../../../i18n';
import type { Navigate } from '../routes';
import { Empty, Loaded, card, useLoad } from '../ui';
import { useT } from '../dev/devUi';
import { UpdateEntry, useDayWords, useDays } from './goalUi';

export default function WeekTab({ source, today, navigate }: { source: HqSource; today: string; navigate: Navigate }) {
  const T = useT();
  const { language } = useHqText();
  const dayWords = useDayWords();
  const days = useDays();
  const [state, reload, , refresh] = useLoad(() => loadWeek(source), [source]);
  const n = (v: number) => formatNumber(v, language);
  return (
    <Loaded state={state} onRetry={reload}>{(week) => week.people.length === 0
      ? <Empty title={T('لا أحد في الفريق بعد', 'No one in the team yet')} />
      : (
        <div className="space-y-5">
          <p className="text-base leading-7 text-brand-earth">{T(`آخر 7 أيام، فيها من أيام العمل: ${n(week.workingDays)}. الأحدث أولاً.`, `The last 7 days, with ${days(week.workingDays)} of work. Newest first.`)}</p>
          {week.people.map((person) => {
            const dayList = [...new Set(person.updates.map((u) => u.day))];
            const silent = person.days === 0;
            return (
              <section key={person.userId} aria-labelledby={`week-${person.userId}`} className={`${card} p-4 sm:p-5 ${silent ? 'border-[#8E2F22]' : ''}`}>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 id={`week-${person.userId}`} className="text-lg font-bold"><bdi>{shortName(person.email)}</bdi></h2>
                  <p className="text-sm text-brand-earth">
                    {T(`أيام كتب فيها: ${n(person.days)} من ${n(week.workingDays)} · على الأهداف: ${n(person.onGoals)} · خارجها: ${n(person.outside)} · أهدافه القائمة: ${n(person.goals)}`,
                      `Wrote on ${days(person.days)} of ${days(week.workingDays)} · ${n(person.onGoals)} on goals · ${n(person.outside)} outside · ${n(person.goals)} active goals`)}
                  </p>
                </div>
                {silent
                  ? <p className="mt-2 text-base" style={{ color: '#8E2F22' }}>{T('لا تحديثات هذا الأسبوع.', 'No updates this week.')}</p>
                  : (
                    <div className="mt-3 space-y-4">
                      {dayList.map((day) => (
                        <div key={day}>
                          <h3 className="text-base font-bold text-brand-earth">{dayWords(day, today)}</h3>
                          <ul>
                            {person.updates.filter((u) => u.day === day).map((u) => (
                              <UpdateEntry key={u.id} source={source} entry={u} label="" onChanged={refresh} showGoal navigate={navigate} />
                            ))}
                          </ul>
                        </div>
                      ))}
                    </div>
                  )}
              </section>
            );
          })}
        </div>
      )}
    </Loaded>
  );
}
