/**
 * The duty roster on the Coverage tab (docs/level-zero.md, "Duty roster"):
 * "Right now" — each duty, who holds it until when, who is next, and a
 * warning when a duty has nobody inside its standard's hours (the people who
 * hold Inbound calls are the ones who must be logged in to the Maqsam app) —
 * and the week: people × seven days, blocks labelled by duty. Everything is
 * computed by the database (app_coverage_workspace: right_now, gaps, roster).
 */
import { useMemo } from 'react';
import { AlertTriangle, PhoneCall, Users } from 'lucide-react';
import type { CoverageConfig, WorkspaceConfig } from '@/lib/access/types';
import { DUTY_KEYS, DUTY_TONE, blockTone, dutyLabel, rosterGrid } from '@/lib/levelZero/duties';
import { dayShort } from '@/lib/levelZero/schedules';
import { Empty, Panel, nameOf, useIsAr } from './ui';
import { DutyChips } from './SchedulePanels';

type People = WorkspaceConfig['members'];

const useFormat = (tz: string) => {
  const isAr = useIsAr();
  return useMemo(() => {
    const time = new Intl.DateTimeFormat(isAr ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    const dayTime = new Intl.DateTimeFormat(isAr ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB', { timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    const dayOf = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date(iso));
    return { time: (iso: string) => time.format(new Date(iso)), dayTime: (iso: string) => dayTime.format(new Date(iso)), dayOf };
  }, [isAr, tz]);
};

export function RightNowPanel({ cov, people }: { cov: CoverageConfig; people: People }) {
  const isAr = useIsAr();
  const tz = cov.settings.timezone;
  const f = useFormat(tz);
  const person = (id: string) => nameOf(isAr, people.find((p) => p.user_id === id)) || (isAr ? 'شخص' : 'Someone');
  const now = cov.now ?? new Date().toISOString();
  const when = (iso: string) => (f.dayOf(iso) === f.dayOf(now) ? f.time(iso) : f.dayTime(iso));
  const rows = cov.right_now ?? [];
  const inbound = rows.find((r) => r.duty === 'inbound_calls');
  const gaps = cov.gaps ?? [];
  const alerts = cov.incoming_alerts;
  return (
    <Panel title={isAr ? 'الآن: من يتولى ماذا' : 'Right now: who holds which duty'}
      hint={isAr ? `بتوقيت ${tz} عند فتح الصفحة (${f.time(now)}). المسؤولية تأتي من هذا الجدول: داخل المهمة يذهب العمل لمالك العميل إن كان يتولاها، وإلا للأقل انشغالاً.`
        : `${tz} time when the page was opened (${f.time(now)}). Responsibility comes from this roster: inside a duty, work goes to the client’s owner when they hold it, else to the least busy holder.`}>
      <div className="rounded-xl border border-(--standard-sand) bg-(--standard-cream)/60 px-3 py-2.5 mb-3 text-sm text-(--standard-shade) flex gap-2 items-start">
        <PhoneCall size={17} className="mt-0.5 shrink-0" aria-hidden />
        <div className="min-w-0">
          <p className="font-bold">{isAr ? 'يجب أن يكون مسجلاً في تطبيق مقسم الآن: ' : 'Should be logged in to the Maqsam app now: '}
            {inbound?.holders.length ? inbound.holders.map((h) => person(h.user_id)).join(isAr ? '، ' : ', ') : (isAr ? 'لا أحد' : 'nobody')}</p>
          <p className="text-lg mt-0.5 text-(--standard-shade)/80">{isAr ? 'تُجاب مكالمات 9200 في تطبيق مقسم. يجب أن تطابق قائمة الانتظار في مقسم هذا الجدول يدوياً (لا مزامنة تلقائية). مهام المكالمات الفائتة والإشعارات تأتي من هذا التطبيق.'
            : '9200 calls are answered in the Maqsam app. Maqsam’s own queue must mirror this roster by hand (no automatic sync). Missed-call tasks and notifications come from this app.'}
            {alerts ? ` ${alerts.enabled
              ? (alerts.recipient_scope === 'inbound_calls_duty' ? (isAr ? 'تنبيهات المكالمات الواردة تصل أيضاً لمن يتولى المكالمات الواردة.' : 'Incoming-call alerts also reach whoever holds Inbound calls.') : (isAr ? 'تنبيهات المكالمات الواردة تصل للمستقبل المحدد فقط.' : 'Incoming-call alerts reach the chosen recipient only.'))
              : (isAr ? 'تنبيهات المكالمات الواردة متوقفة.' : 'Incoming-call alerts are off.')}` : ''}</p>
        </div>
      </div>
      {!rows.length ? <Empty>{isAr ? 'لا توجد مهام.' : 'No duties.'}</Empty> : (
        <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {rows.map((r) => (
            <li key={r.duty} className={`rounded-xl border p-3 text-sm min-w-0 ${r.gap ? 'border-(--standard-danger) bg-(--standard-danger-surface)' : 'border-sand/60 bg-white'}`}>
              <div className="flex items-center justify-between gap-2">
                <span className={`text-sm px-2 py-0.5 rounded-md border font-bold ${DUTY_TONE[r.duty]}`}>{dutyLabel(r.duty, isAr)}</span>
                {r.rule && <span className={`text-sm ${r.rule.in_hours ? 'text-(--standard-success)' : 'text-(--standard-earth)'}`}>{r.rule.in_hours ? (isAr ? 'ضمن أوقات المعيار' : 'standard’s hours') : (isAr ? 'خارج أوقات المعيار' : 'outside its hours')}</span>}
              </div>
              {r.gap && <p role="alert" className="mt-2 text-base font-bold text-(--standard-danger) flex items-center gap-1"><AlertTriangle size={14} aria-hidden />{isAr ? 'لا أحد يتولى هذه المهمة داخل أوقات المعيار' : 'Nobody holds this duty inside its standard’s hours'}</p>}
              <p className="mt-2 text-(--standard-earth)"><Users size={13} className="inline -mt-0.5 me-1" aria-hidden />
                {r.holders.length ? r.holders.map((h) => `${person(h.user_id)}${h.covering_for ? (isAr ? ` (يغطي ${person(h.covering_for)})` : ` (covering ${person(h.covering_for)})`) : ''}${h.until ? (isAr ? ` حتى ${when(h.until)}` : ` until ${when(h.until)}`) : ''}`).join(isAr ? '، ' : ', ')
                  : <span className="text-(--standard-earth)">{isAr ? 'لا أحد الآن' : 'Nobody now'}</span>}</p>
              {r.next && <p className="mt-1 text-sm text-(--standard-earth)">{isAr ? 'التالي' : 'Next'}: <bdi>{when(r.next.at)}</bdi> — {r.next.user_ids.map(person).join(isAr ? '، ' : ', ')}</p>}
            </li>
          ))}
        </ul>
      )}
      <div className="mt-4">
        <p className="text-base font-bold text-(--standard-earth) mb-1">{isAr ? 'فجوات هذا الأسبوع (داخل أوقات المعايير ولا أحد في المناوبة)' : 'Gaps this week (inside a standard’s hours with nobody on the duty)'}</p>
        {!gaps.length ? <p className="text-sm text-(--standard-success)">{isAr ? 'لا فجوات: كل ساعات المعايير مغطاة في الجدول.' : 'No gaps: every standard hour has someone on the duty.'}</p> : (
          <ul className="grid gap-1 text-sm">{gaps.map((g, i) => (
            <li key={i} className="text-(--standard-danger)"><bdi>{f.dayTime(g.starts_at)}–{f.dayOf(g.ends_at) === f.dayOf(g.starts_at) ? f.time(g.ends_at) : f.dayTime(g.ends_at)}</bdi> · {dutyLabel(g.duty, isAr)} · {isAr ? g.label_ar : g.label_en}</li>))}</ul>
        )}
        <p className="text-sm text-(--standard-earth) mt-1">{isAr ? 'الغياب دون تغطية يظهر في يومه في الجدول أدناه.' : 'Absences without a cover show on their day in the roster below.'}</p>
      </div>
    </Panel>
  );
}

export function RosterGrid({ cov, people }: { cov: CoverageConfig; people: People }) {
  const isAr = useIsAr();
  const tz = cov.settings.timezone;
  const grid = useMemo(() => rosterGrid(cov, tz, people), [cov, tz, people]);
  const person = (id: string) => nameOf(isAr, people.find((p) => p.user_id === id)) || (isAr ? 'شخص' : 'Someone');
  const fmtDay = new Intl.DateTimeFormat(isAr ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' });
  const localDay = (ms: number) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date(ms));
  const absentOn = (userId: string, date: string) => cov.absences.find((a) => a.user_id === userId
    && localDay(Date.parse(a.starts_at)) <= date && date <= localDay(Date.parse(a.ends_at) - 1));
  const closedOn = (date: string) => cov.closures.filter((c) => c.starts_on <= date && date <= c.ends_on);
  return (
    <Panel title={isAr ? 'جدول المناوبات: الأسبوع' : 'Duty roster: the week'}
      hint={isAr ? `الأيام السبعة القادمة بتوقيت ${tz}: لكل شخص ساعاته ومهامه، من أسبوع أدواره واستثناءاته والإجازات. الغياب يذهب لمن يغطيه.`
        : `The next seven days, ${tz} time: each person’s hours and duties, from their roles’ week, their overrides and closures. An absence goes to the cover.`}>
      <div className="flex flex-wrap gap-1.5 mb-3" aria-label={isAr ? 'دليل الألوان' : 'Legend'}>
        {DUTY_KEYS.map((d) => <span key={d} className={`text-sm px-1.5 py-0.5 rounded-md border ${DUTY_TONE[d]}`}>{dutyLabel(d, isAr)}</span>)}
      </div>
      {!grid.rows.length ? <Empty>{isAr ? 'لا أحد يتولى مهام هذا الأسبوع.' : 'Nobody holds a duty this week.'}</Empty> : <>
        <div className="hidden lg:grid lg:grid-cols-[9rem_repeat(7,minmax(0,1fr))] gap-1 text-base font-bold text-(--standard-earth) mb-1">
          <span />
          {grid.days.map((d) => <span key={d.date} className="px-1">{fmtDay.format(new Date(d.date + 'T12:00:00Z'))}</span>)}
        </div>
        <ul className="grid gap-3 lg:gap-1">
          {grid.rows.map((row) => (
            <li key={row.user_id} className="grid gap-1 sm:grid-cols-2 lg:grid-cols-[9rem_repeat(7,minmax(0,1fr))] border-t border-sand/40 pt-2 lg:pt-1 min-w-0">
              <span className="text-sm font-bold text-chocolate truncate sm:col-span-2 lg:col-span-1">{person(row.user_id)}</span>
              {row.days.map((blocks, i) => {
                const d = grid.days[i]!;
                const absent = absentOn(row.user_id, d.date);
                const closed = closedOn(d.date);
                return (
                  <div key={d.date} className={`rounded-lg p-1.5 min-w-0 ${blocks.length ? '' : 'bg-cream/40'} grid grid-cols-[3.5rem_1fr] lg:block gap-1 items-start`}>
                    <span className="text-sm text-(--standard-earth) lg:hidden">{dayShort(d.dow, isAr)}</span>
                    <div className="grid gap-1 min-w-0">
                      {absent && <span className="text-sm text-(--standard-earth) bg-(--standard-cream) rounded px-1">{isAr ? 'غائب' : 'Absent'}{absent.cover_user_id ? ` → ${person(absent.cover_user_id)}` : (isAr ? ' دون تغطية' : ' (no cover)')}</span>}
                      {closed.length > 0 && <span className="text-sm text-(--standard-earth)">{closed.map((c) => c.label).join(', ')}</span>}
                      {blocks.length ? blocks.map((b, j) => (
                        <div key={j} className={`rounded-md border px-1.5 py-1 ${blockTone(b.duties)} ${absent ? 'opacity-60' : ''}`}>
                          <bdi dir="ltr" className="block text-sm font-bold text-(--standard-earth)">{b.from}–{b.to}</bdi>
                          <DutyChips duties={b.duties} />
                        </div>)) : <span className="text-sm text-(--standard-earth)">—</span>}
                    </div>
                  </div>
                );
              })}
            </li>
          ))}
        </ul>
      </>}
    </Panel>
  );
}
