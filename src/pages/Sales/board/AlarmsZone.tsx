/**
 * The alarms view (board.alarms.view): everything open now, whatever the period, what was resolved
 * in the period, and the exceptions and disputes. Alarms close themselves when the problem is fixed.
 * One list per state, late first (the "now" urgency, then today, watch and system).
 */
import { useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/standard/Button';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { StatusChip } from '@/components/ui/standard/Chips';
import { EmptyState, FailedState, LoadingShapes } from '@/components/ui/standard/States';
import { loadAlarmBoard, type AlarmBoard, type BoardAlarm } from '@/lib/salesBoard/client';
import { sortAlarms } from '@/lib/salesBoard/order';
import { BoardGroup } from './BoardGroup';
import { ruleTitle, URGENCIES, urgencyLabel } from '@/lib/salesBoard/labels';
import AlarmRow from './AlarmRow';
import { BoardSection, useBoardWords } from './BoardParts';
import { n, when } from './boardFormat';

type Tab = 'open' | 'resolved' | 'answers';
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export default function AlarmsZone({ timeZone, from, to, person, version, onChanged }: { timeZone: string; from: string; to: string; person: string | null; version: number; onChanged: () => void }) {
  const { isAr, t } = useBoardWords();
  const [board, setBoard] = useState<AlarmBoard | null>(null);
  const [more, setMore] = useState<BoardAlarm[]>([]);
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  const [moreFailure, setMoreFailure] = useState<{ message: string; attempt: number } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [tab, setTab] = useState<Tab>('open');
  const failed = (e: unknown) => setFailure((f) => ({ message: t(`The alarms did not load: ${message(e)}. Nothing changed. Press “Try again”.`, `لم تُحمّل التنبيهات: ${message(e)}. لم يتغير شيء. اضغط «إعادة المحاولة».`), attempt: (f?.attempt ?? 0) + 1 }));
  useEffect(() => {
    let cancelled = false;
    setMore([]); setMoreFailure(null);
    void loadAlarmBoard(from, to, person).then((b) => { if (!cancelled) { setBoard(b); setFailure(null); } })
      .catch((e) => { if (!cancelled) failed(e); });
    return () => { cancelled = true; };
  }, [from, to, person, version]); // eslint-disable-line react-hooks/exhaustive-deps
  const open = useMemo(() => sortAlarms((board?.active ?? []).filter((a) => a.status === 'open')), [board]);
  const answered = useMemo(() => sortAlarms((board?.active ?? []).filter((a) => a.status !== 'open')), [board]);
  const byRule = useMemo(() => { const m = new Map<string, number>(); for (const a of open) m.set(a.rule, (m.get(a.rule) ?? 0) + 1); return [...m.entries()].sort((a, b) => b[1] - a[1]); }, [open]);
  const reload = async () => { const b = await loadAlarmBoard(from, to, person); setBoard(b); setFailure(null); };

  const title = t('Alarms', 'التنبيهات');
  if (failure && !board) return <BoardSection title={title}><FailedState message={failure.message} attempt={failure.attempt} onRetry={reload} /></BoardSection>;
  if (!board) return <BoardSection title={title}><LoadingShapes variant="list" rows={4} label={t('Loading the alarms', 'جارٍ تحميل التنبيهات')} /></BoardSection>;
  const resolved = [...board.resolved, ...more];
  const row = (a: BoardAlarm) => <AlarmRow key={a.id} alarm={a} timeZone={timeZone} answers={board.answers_enabled} onChanged={onChanged} maxDays={board.exception_max_days} />;
  const lastCheck = board.last_sweep_at ? when(board.last_sweep_at, timeZone, isAr) : null;
  const showAnswers = board.answers_enabled || answered.length > 0;
  const tabs = [
    { value: 'open', label: `${t('Open', 'مفتوحة')} ${n(open.length)}` },
    { value: 'resolved', label: `${t('Resolved in the period', 'عولجت في الفترة')} ${n(board.resolved_total)}` },
    ...(showAnswers ? [{ value: 'answers', label: `${t('Exceptions and disputes', 'استثناءات واعتراضات')} ${n(answered.length)}` }] : []),
  ];
  const loadMore = async () => {
    setLoadingMore(true);
    try { const b = await loadAlarmBoard(from, to, person, resolved.length); setMore((m) => [...m, ...b.resolved]); setMoreFailure(null); }
    catch (e) { setMoreFailure((f) => ({ message: message(e), attempt: (f?.attempt ?? 0) + 1 })); }
    finally { setLoadingMore(false); }
  };
  return (
    <BoardSection title={title} label={title} meta={lastCheck ? t(`Last check ${lastCheck}`, `آخر فحص ${lastCheck}`) : t('The checks have not run yet', 'لم تعمل الفحوصات بعد')}>
      <ChoiceButtons label={t('Alarm states', 'حالات التنبيهات')} options={tabs} value={tab} onChange={(v) => setTab(v as Tab)} />
      {tab === 'open' && <>
        {byRule.length > 0 && <div className="board__chips">{byRule.map(([rule, count]) => <StatusChip key={rule} tone="quiet">{ruleTitle(rule, isAr)} <bdi>{n(count)}</bdi></StatusChip>)}</div>}
        {!open.length && <EmptyState message={t('No open alarms.', 'لا تنبيهات مفتوحة.')} />}
        {URGENCIES.map((u) => <BoardGroup key={u} group={u} title={urgencyLabel(u, isAr)} items={open.filter((a) => a.urgency === u)} itemKey={(a) => a.id} renderItem={row} />)}
      </>}
      {tab === 'resolved' && <>
        {!resolved.length && <EmptyState message={t('No alarm was resolved in this period.', 'لم يُعالج تنبيه في هذه الفترة.')} />}
        <ul className="board__items">{resolved.map(row)}</ul>
        {moreFailure && <FailedState message={t(`More did not load: ${moreFailure.message}.`, `لم يُحمّل المزيد: ${moreFailure.message}.`)} attempt={moreFailure.attempt} onRetry={loadMore} />}
        {resolved.length < board.resolved_total && <Button tone="secondary" busy={loadingMore} onClick={() => void loadMore()}>{t('Show more', 'عرض المزيد')}</Button>}
      </>}
      {tab === 'answers' && (answered.length ? <BoardGroup group="answers" title={t('Exceptions and disputes', 'استثناءات واعتراضات')} items={answered} itemKey={(a) => a.id} renderItem={row} /> : <EmptyState message={t('No exceptions or disputes.', 'لا استثناءات ولا اعتراضات.')} />)}
    </BoardSection>
  );
}
