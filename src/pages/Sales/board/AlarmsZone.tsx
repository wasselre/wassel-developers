/**
 * The alarms view (board.alarms.view): everything open now, whatever the period, what was resolved
 * in the period, and the exceptions and disputes. Alarms close themselves when the problem is fixed.
 */
import { useEffect, useMemo, useState } from 'react';
import { loadAlarmBoard, type AlarmBoard, type BoardAlarm } from '@/lib/salesBoard/client';
import { countText, ruleTitle, URGENCIES, urgencyLabel } from '@/lib/salesBoard/labels';
import AlarmRow from './AlarmRow';

type Tab = 'open' | 'resolved' | 'answers';

export default function AlarmsZone({ isAr, timeZone, from, to, person, version, onChanged }: { isAr: boolean; timeZone: string; from: string; to: string; person: string | null; version: number; onChanged: () => void }) {
  const t = (en: string, ar: string) => (isAr ? ar : en);
  const [board, setBoard] = useState<AlarmBoard | null>(null);
  const [more, setMore] = useState<BoardAlarm[]>([]);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<Tab>('open');
  useEffect(() => {
    let cancelled = false;
    setMore([]);
    void loadAlarmBoard(from, to, person).then((b) => { if (!cancelled) { setBoard(b); setError(''); } })
      .catch((e) => { if (!cancelled) setError(e instanceof Error ? e.message : String(e)); });
    return () => { cancelled = true; };
  }, [from, to, person, version]);
  const open = useMemo(() => (board?.active ?? []).filter((a) => a.status === 'open'), [board]);
  const answered = useMemo(() => (board?.active ?? []).filter((a) => a.status !== 'open'), [board]);
  const byRule = useMemo(() => { const m = new Map<string, number>(); for (const a of open) m.set(a.rule, (m.get(a.rule) ?? 0) + 1); return [...m.entries()].sort((a, b) => b[1] - a[1]); }, [open]);
  if (error) return <p role="alert" className="lz-banner">{error}</p>;
  if (!board) return <p role="status" className="app-muted">{t('Loading…', 'جارٍ التحميل…')}</p>;
  const resolved = [...board.resolved, ...more];
  const row = (a: BoardAlarm) => <AlarmRow key={a.id} alarm={a} isAr={isAr} timeZone={timeZone} answers={board.answers_enabled} onChanged={onChanged} />;
  const empty = (en: string, ar: string) => <p className="app-empty">{t(en, ar)}</p>;
  const lastCheck = board.last_sweep_at ? new Date(board.last_sweep_at).toLocaleString(isAr ? 'ar-SA' : 'en-GB', { timeZone, dateStyle: 'short', timeStyle: 'short' }) : null;
  return (
    <section className="grid gap-3" aria-label={t('Alarms', 'التنبيهات')}>
      <div className="flex flex-wrap items-center gap-2">
        <div className="lz-ranges" role="group" aria-label={t('Alarm states', 'حالات التنبيهات')}>
          <button type="button" aria-pressed={tab === 'open'} onClick={() => setTab('open')}>{t('Open', 'مفتوحة')} {countText(open.length, isAr)}</button>
          <button type="button" aria-pressed={tab === 'resolved'} onClick={() => setTab('resolved')}>{t('Resolved in the period', 'عولجت في الفترة')} {countText(board.resolved_total, isAr)}</button>
          {(board.answers_enabled || answered.length > 0) && <button type="button" aria-pressed={tab === 'answers'} onClick={() => setTab('answers')}>{t('Exceptions and disputes', 'استثناءات واعتراضات')} {countText(answered.length, isAr)}</button>}
        </div>
        <span className="text-[11px] text-charcoal/60">{lastCheck ? t(`Last check ${lastCheck}`, `آخر فحص ${lastCheck}`) : t('The checks have not run yet', 'لم تعمل الفحوصات بعد')}</span>
      </div>
      {tab === 'open' && <>
        {byRule.length > 0 && <p className="lz-facts">{byRule.map(([rule, n]) => <span key={rule} className="lz-fact">{ruleTitle(rule, isAr)} {countText(n, isAr)}</span>)}</p>}
        {!open.length && empty('No open alarms.', 'لا تنبيهات مفتوحة.')}
        {URGENCIES.map((u) => { const items = open.filter((a) => a.urgency === u); return items.length ? <div key={u} className="grid gap-2"><h4 className="text-xs font-bold text-[#6b4226]">{urgencyLabel(u, isAr)} · {countText(items.length, isAr)}</h4><ul className="grid gap-2">{items.map(row)}</ul></div> : null; })}
      </>}
      {tab === 'resolved' && <>
        {!resolved.length && empty('No alarm was resolved in this period.', 'لم يُعالج تنبيه في هذه الفترة.')}
        <ul className="grid gap-2">{resolved.map(row)}</ul>
        {resolved.length < board.resolved_total && <button type="button" className="app-secondary justify-self-start" onClick={() => void loadAlarmBoard(from, to, person, resolved.length).then((b) => setMore((m) => [...m, ...b.resolved])).catch((e) => setError(e instanceof Error ? e.message : String(e)))}>{t('Show more', 'عرض المزيد')}</button>}
      </>}
      {tab === 'answers' && (answered.length ? <ul className="grid gap-2">{answered.map(row)}</ul> : empty('No exceptions or disputes.', 'لا استثناءات ولا اعتراضات.'))}
    </section>
  );
}
