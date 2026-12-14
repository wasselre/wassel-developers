/**
 * Sales → «لوحة المدير»: one board for the manager (docs/sales/manager-board.md). What needs them
 * now stays on top whatever the period; below it, how sales is going, the deals and the alarms.
 * Each zone opens with its own permission and shows what that permission's own, team or all
 * allows; the database enforces both. Every number comes from SQL.
 *
 * On the design standard (SPEC L3): the page title, at most four counters (red only for late), the
 * person chips, then one list of what needs you, late first. The views follow as tabs; on a computer
 * the salespeople × stages grid lists a cell's clients beside it. `?view=` picks the view and
 * `?view=deals&deal=<id>` opens a deal, as before.
 */
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { RefreshCw, Settings2 } from 'lucide-react';
import { useCanAccessPage } from '@/hooks/usePermission';
import { useAccessStore, useCan, useHas } from '@/lib/access/useAccess';
import { Button } from '@/components/ui/standard/Button';
import { FilterChip } from '@/components/ui/standard/Chips';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { Overlay } from '@/components/ui/standard/Overlay';
import { PageTop } from '@/components/ui/standard/PageTop';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { LoadingShapes, NoAccessState } from '@/components/ui/standard/States';
import { Tabs } from '@/components/ui/standard/Tabs';
import { standardDirection } from '@/components/ui/standard/language';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { customRange, RANGES, rangeFor, zonedDate, type RangeKey, type UserRef } from '@/lib/levelZero/report';
import { loadAttention, loadBoardPeople, type Attention } from '@/lib/salesBoard/client';
import AttentionZone, { AttentionCounters, type AttentionKind } from './AttentionZone';
import PerformanceZone from './PerformanceZone';
import AlarmsZone from './AlarmsZone';
import BoardTools from './BoardTools';
import { Notice, useBoardWords } from './BoardParts';
import { latin } from './boardFormat';
import './board.css';

const DealsPage = lazy(() => import('../Deals/DealsPage'));
const ManagerBoardSettings = lazy(() => import('@/pages/Settings/Workspaces/ManagerBoardSection'));
type View = 'performance' | 'deals' | 'alarms';
const EVERYONE = '';
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export default function ManagerBoard() {
  const { isAr, t } = useBoardWords();
  const narrow = useNarrowScreen();
  const accessReady = useAccessStore((s) => s.status === 'ready');
  const canAttention = useCanAccessPage('sw_board_attention');
  const canPerformance = useCanAccessPage('sw_board_performance');
  const canAlarms = useCanAccessPage('sw_board_alarms');
  const canDeals = useCanAccessPage('sw_deals');
  const dealsScope = useCan('sales', 'deals.view');
  const canSettings = useHas('sales', 'board.settings.manage');
  // The old overview's tools keep the page key that opened them.
  const canTools = useCanAccessPage('sw_overview');
  const [params, setParams] = useSearchParams();
  const views = useMemo(() => ([
    canPerformance && (['performance', t('How sales is going', 'كيف تسير المبيعات')] as const),
    canDeals && (['deals', t('Deals', 'الصفقات')] as const),
    canAlarms && (['alarms', t('Alarms', 'التنبيهات')] as const),
  ].filter(Boolean) as ReadonlyArray<readonly [View, string]>), [canPerformance, canDeals, canAlarms, isAr]); // eslint-disable-line react-hooks/exhaustive-deps
  const asked = params.get('view');
  const view: View | undefined = views.find(([k]) => k === asked)?.[0] ?? views[0]?.[0];
  const setView = (k: View) => setParams((p) => { const n = new URLSearchParams(p); n.set('view', k); n.delete('deal'); return n; }, { replace: true });

  const [timezone, setTimezone] = useState('Asia/Riyadh');
  const [people, setPeople] = useState<UserRef[]>([]);
  const [person, setPerson] = useState<string | null>(null);
  const [rangeKey, setRangeKey] = useState<RangeKey>('last_7_days');
  const today = zonedDate(new Date(), timezone);
  const [custom, setCustom] = useState({ from: today, to: today });
  const [version, setVersion] = useState(0);
  const [loading, setLoading] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [attention, setAttention] = useState<Attention | null>(null);
  const [attentionFailure, setAttentionFailure] = useState<{ message: string; attempt: number } | null>(null);
  const [attentionLoading, setAttentionLoading] = useState(false);
  const [kind, setKind] = useState<AttentionKind | null>(null);
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  const range = useMemo(() => (rangeKey === 'custom' ? customRange(custom.from, custom.to, timezone) : rangeFor(rangeKey, new Date(), timezone)), [rangeKey, custom, timezone, version]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let cancelled = false;
    void loadBoardPeople().then((r) => { if (!cancelled) { setTimezone(r.timezone); setPeople(r.people); } })
      .catch((e) => { console.error('[ManagerBoard] could not load the people list:', e); });
    return () => { cancelled = true; };
  }, []);
  const attentionFailed = useCallback((e: unknown) => setAttentionFailure((f) => ({
    message: isAr ? `لم يُحمّل ما يحتاجك: ${message(e)}. لم يتغير شيء. اضغط «إعادة المحاولة».` : `What needs you did not load: ${message(e)}. Nothing changed. Press “Try again”.`,
    attempt: (f?.attempt ?? 0) + 1,
  })), [isAr]);
  useEffect(() => {
    if (!canAttention) return;
    let cancelled = false;
    setAttentionLoading(true);
    void loadAttention().then((d) => { if (!cancelled) { setAttention(d); setAttentionFailure(null); } })
      .catch((e) => { if (!cancelled) attentionFailed(e); })
      .finally(() => { if (!cancelled) setAttentionLoading(false); });
    return () => { cancelled = true; };
  }, [version, canAttention, attentionFailed]);
  const retryAttention = async () => { const d = await loadAttention(); setAttention(d); setAttentionFailure(null); };

  const title = t('Manager board', 'لوحة المدير');
  const dir = standardDirection(isAr ? 'ar' : 'en');
  if (!canAttention && !views.length) {
    return (
      <div className={`board${narrow ? ' board--phone' : ''}`} dir={dir}>
        <PageTop title={title} phone={narrow} />
        {accessReady
          ? <NoAccessState message={t('This board is not open for your account.', 'هذه اللوحة غير متاحة لحسابك.')} />
          : <LoadingShapes variant="cards" label={t('Loading…', 'جارٍ التحميل…')} />}
      </div>
    );
  }
  const showsPeriod = view === 'performance' || view === 'alarms';
  // MB-BW-2: the Deals tab has its own salesperson filter, so the board's person choice is neither shown nor applied there.
  const attentionPerson = view === 'deals' ? null : person;
  const busy = loading || attentionLoading;
  const refresh = <Button icon={<RefreshCw aria-hidden="true" />} busy={busy} onClick={reload}>{t('Refresh', 'تحديث')}</Button>;
  const settingsButton = canSettings && <Button tone="secondary" icon={<Settings2 aria-hidden="true" />} onClick={() => setSettingsOpen(true)}>{t('Rules and targets', 'القواعد والأهداف')}</Button>;
  const personName = (p: UserRef) => (isAr ? p.ar : p.en);
  const everyone = t('Everyone in my view', 'كل من في نطاقي');
  const pickPerson = (id: string) => setPerson(id || null);
  // L3.2: person chips on a phone (they swipe, P8.3); on a computer the same choice as buttons, or a picker past 7 (P4.2).
  const personControl = people.length > 1 && (narrow
    ? <div className="board__people" role="group" aria-label={t('Salesperson', 'الموظف')}>
      <FilterChip pressed={!person} onChange={() => pickPerson(EVERYONE)}>{everyone}</FilterChip>
      {people.map((p) => <FilterChip key={p.id} pressed={person === p.id} onChange={(on) => pickPerson(on ? p.id : EVERYONE)}>{personName(p)}</FilterChip>)}
    </div>
    : people.length + 1 <= 7
      ? <ChoiceButtons label={t('Salesperson', 'الموظف')} options={[{ value: EVERYONE, label: everyone }, ...people.map((p) => ({ value: p.id, label: personName(p) }))]} value={person ?? EVERYONE} onChange={pickPerson} />
      : <div className="board__period"><SearchPicker label={t('Salesperson', 'الموظف')} recentKey="sales-board-person"
        options={[{ value: EVERYONE, label: everyone }, ...people.map((p) => ({ value: p.id, label: personName(p) }))]}
        value={person ?? EVERYONE} valueLabel={person ? personName(people.find((p) => p.id === person) ?? { id: person, en: person, ar: person }) : everyone} onChange={pickPerson} /></div>);

  const period = showsPeriod && (
    <div className="board__section">
      <ChoiceButtons label={t('Date range', 'الفترة')} options={RANGES.map(([k, en, ar]) => ({ value: k, label: latin(isAr ? ar : en) }))} value={rangeKey} onChange={(v) => setRangeKey(v as RangeKey)} />
      {rangeKey === 'custom' && <div className="board__period">
        <DatePicker label={t('From', 'من')} value={custom.from} max={custom.to} allowPast onChange={(v) => v && setCustom({ ...custom, from: v })} />
        <DatePicker label={t('To', 'إلى')} value={custom.to} min={custom.from} allowPast onChange={(v) => v && setCustom({ ...custom, to: v })} />
      </div>}
      {rangeKey === 'custom' && !range && <Notice role="alert">{t('Choose a valid date range.', 'اختر فترة صحيحة.')}</Notice>}
    </div>
  );
  const content = (k: View) => (
    <div className="board">
      {(k === 'performance' || k === 'alarms') && period}
      {k === 'performance' && range && <PerformanceZone from={range.from} to={range.to} person={person} version={version} onPickPerson={setPerson} onLoading={setLoading} onReload={reload} />}
      {k === 'deals' && <Suspense fallback={<LoadingShapes variant="list" label={t('Loading…', 'جارٍ التحميل…')} />}><DealsPage refresh={version} /></Suspense>}
      {k === 'alarms' && range && <AlarmsZone timeZone={timezone} from={range.from} to={range.to} person={person} version={version} onChanged={reload} />}
      {k === 'performance' && canTools && <BoardTools />}
    </div>
  );

  return (
    <div className={`board${narrow ? ' board--phone' : ''}`} dir={dir}>
      <PageTop title={title} phone={narrow}
        help={{topic:title,content:<><p>{t('What needs you, and how sales is going', 'ما يحتاجك، وكيف تسير المبيعات')} · {t('Open any figure to see the records behind it.', 'افتح أي رقم لترى السجلات خلفه.')}</p>
          {/* UI-DL-2: the Deals tab's own explanation, which left with its header, says whose reservations it lists. */}
          {canDeals && <p>{t('Deals', 'الصفقات')}: {dealsScope === 'all'
            ? t('every reservation in Sales, from the reservation to the handover, and what each deal waits for.', 'كل حجوزات المبيعات من الحجز حتى التسليم، وما تنتظره كل صفقة.')
            : t('your clients’ reservations, from the reservation to the handover, and what each deal waits for.', 'حجوزات عملائك من الحجز حتى التسليم، وما تنتظره كل صفقة.')}</p>}</>}}
        action={narrow ? undefined : <span className="board__tools">{settingsButton}{refresh}</span>} />
      {narrow && <div className="board__tools">{refresh}{settingsButton}</div>}

      {canAttention && <AttentionCounters data={attention} person={attentionPerson} kind={kind} onKind={setKind} />}
      {view !== 'deals' && personControl}
      {canAttention && <AttentionZone data={attention} failure={attentionFailure} onRetry={retryAttention} timeZone={timezone} person={attentionPerson} kind={kind} onKind={setKind} onChanged={reload} />}

      {view && (views.length > 1
        ? <Tabs label={t('Board views', 'عروض اللوحة')} items={views.map(([k, label]) => ({ key: k, label, content: content(k) }))} selectedKey={view} onChange={(k) => setView(k as View)} />
        : content(view))}

      <Overlay open={settingsOpen} onClose={() => { setSettingsOpen(false); reload(); }} title={t('Alarm rules and targets', 'قواعد التنبيهات والأهداف')} phonePresentation="full-screen">
        <Suspense fallback={<LoadingShapes variant="form" label={t('Loading…', 'جارٍ التحميل…')} />}><ManagerBoardSettings isAr={isAr} /></Suspense>
      </Overlay>
    </div>
  );
}
