/**
 * Sales → «لوحة المدير»: one board for the manager (docs/sales/manager-board.md). What needs them
 * now stays on top whatever the period; below it, how sales is going, the deals and the alarms.
 * Each zone opens with its own permission and shows what that permission's own, team or all
 * allows; the database enforces both. Every number comes from SQL.
 */
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Loader2, RefreshCw, Settings2 } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useCanAccessPage } from '@/hooks/usePermission';
import { useHas } from '@/lib/access/useAccess';
import Modal from '@/components/ui/Modal';
import { customRange, RANGES, rangeFor, zonedDate, type RangeKey, type UserRef } from '@/lib/levelZero/report';
import { loadBoardPeople } from '@/lib/salesBoard/client';
import AttentionZone from './AttentionZone';
import PerformanceZone from './PerformanceZone';
import AlarmsZone from './AlarmsZone';
import BoardTools from './BoardTools';
import '../levelZero.css';

const DealsPage = lazy(() => import('../Deals/DealsPage'));
const ManagerBoardSettings = lazy(() => import('@/pages/Settings/Workspaces/ManagerBoardSection'));
type View = 'performance' | 'deals' | 'alarms';

export default function ManagerBoard() {
  const isAr = useAppStore((s) => s.language) === 'ar';
  const t = (en: string, ar: string) => (isAr ? ar : en);
  const canAttention = useCanAccessPage('sw_board_attention');
  const canPerformance = useCanAccessPage('sw_board_performance');
  const canAlarms = useCanAccessPage('sw_board_alarms');
  const canDeals = useCanAccessPage('sw_deals');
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
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  const range = useMemo(() => (rangeKey === 'custom' ? customRange(custom.from, custom.to, timezone) : rangeFor(rangeKey, new Date(), timezone)), [rangeKey, custom, timezone, version]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let cancelled = false;
    void loadBoardPeople().then((r) => { if (!cancelled) { setTimezone(r.timezone); setPeople(r.people); } })
      .catch((e) => { console.error('[ManagerBoard] could not load the people list:', e); });
    return () => { cancelled = true; };
  }, []);

  if (!canAttention && !views.length) return <p>{t('This board is not open for your account.', 'هذه اللوحة غير متاحة لحسابك.')}</p>;
  const showsPeriod = view === 'performance' || view === 'alarms';
  return (
    <div className="grid gap-4 lz-scope" style={{ minWidth: 0 }}>
      <div className="app-work-heading">
        <div>
          <p className="app-eyebrow">{t('MANAGER BOARD', 'لوحة المدير')}</p>
          <h2>{t('What needs you, and how sales is going', 'ما يحتاجك، وكيف تسير المبيعات')}</h2>
          <p>{t('Open any figure to see the records behind it.', 'افتح أي رقم لترى السجلات خلفه.')}</p>
        </div>
        <span className="flex flex-wrap items-center gap-2">
          <button type="button" className="app-secondary" onClick={reload}>{loading ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}{t('Refresh', 'تحديث')}</button>
          {canSettings && <button type="button" className="app-secondary" onClick={() => setSettingsOpen(true)}><Settings2 size={14} />{t('Rules and targets', 'القواعد والأهداف')}</button>}
        </span>
      </div>

      {canAttention && <AttentionZone isAr={isAr} timeZone={timezone} version={version} onChanged={reload} />}

      {views.length > 1 && <nav className="lz-ranges" aria-label={t('Board views', 'عروض اللوحة')}>
        {views.map(([k, label]) => <button key={k} type="button" aria-pressed={view === k} onClick={() => setView(k)}>{label}</button>)}
      </nav>}

      {showsPeriod && <div className="flex flex-wrap items-center gap-2">
        <div className="lz-ranges" role="group" aria-label={t('Date range', 'الفترة')}>
          {RANGES.map(([k, en, ar]) => <button key={k} type="button" aria-pressed={rangeKey === k} onClick={() => setRangeKey(k)}>{isAr ? ar : en}</button>)}
          {rangeKey === 'custom' && <>
            <input type="date" aria-label={t('From', 'من')} value={custom.from} max={custom.to} onChange={(e) => setCustom({ ...custom, from: e.target.value })} />
            <input type="date" aria-label={t('To', 'إلى')} value={custom.to} min={custom.from} onChange={(e) => setCustom({ ...custom, to: e.target.value })} />
          </>}
        </div>
        {people.length > 1 && <select className="max-w-full" value={person ?? ''} onChange={(e) => setPerson(e.target.value || null)} aria-label={t('Salesperson', 'الموظف')}>
          <option value="">{t('Everyone in my view', 'كل من في نطاقي')}</option>
          {people.map((p) => <option key={p.id} value={p.id}>{isAr ? p.ar : p.en}</option>)}
        </select>}
      </div>}
      {showsPeriod && rangeKey === 'custom' && !range && <p role="alert" className="lz-banner">{t('Choose a valid date range.', 'اختر فترة صحيحة.')}</p>}

      {view === 'performance' && range && <PerformanceZone isAr={isAr} from={range.from} to={range.to} person={person} version={version} onPickPerson={setPerson} onLoading={setLoading} onReload={reload} />}
      {view === 'deals' && <Suspense fallback={<p role="status">{t('Loading…', 'جارٍ التحميل…')}</p>}><DealsPage /></Suspense>}
      {view === 'alarms' && range && <AlarmsZone isAr={isAr} timeZone={timezone} from={range.from} to={range.to} person={person} version={version} onChanged={reload} />}
      {view === 'performance' && canTools && <BoardTools isAr={isAr} />}

      {settingsOpen && <Modal open onClose={() => { setSettingsOpen(false); reload(); }} title={t('Alarm rules and targets', 'قواعد التنبيهات والأهداف')} maxWidth="max-w-4xl">
        <Suspense fallback={<p role="status">{t('Loading…', 'جارٍ التحميل…')}</p>}><ManagerBoardSettings isAr={isAr} /></Suspense>
      </Modal>}
    </div>
  );
}
