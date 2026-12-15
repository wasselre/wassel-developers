/**
 * /m/plans: every marketing plan on one timeline — annual, project launch, seasonal and monthly — with the agent's
 * warnings about clashes and overspend, and the latest changes (docs/marketing/plans.md). A list page (P13.K2): its boxes
 * are its filters, then one filter row, then the timeline or the list. On a phone the timeline is a list (E4).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertTriangle, Bot, ChevronLeft, ChevronRight } from 'lucide-react';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { EmptyLine } from '@/components/ui/standard/EmptyLine';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { amountOnly } from '@/components/ui/standard/format';
import { HelpButton } from '@/components/ui/standard/HelpButton';
import { KeyFigures, type KeyFigureItem } from '@/components/ui/standard/KeyFigure';
import { ListControls } from '@/components/ui/standard/ListControls';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { FailedState, LoadingShapes, NoAccessState } from '@/components/ui/standard/States';
import { useUndoableAction } from '@/components/ui/standard/useUndoableAction';
import { ViewSwitch, viewSwitchTabId } from '@/components/ui/standard/ViewSwitch';
import { useMarketingClient } from '@/lib/marketingClients';
import {
  KIND, KIND_HELP, STATUS, addMonths, amount, barOf, changeText, dayText, lanes, monthEnd, monthStart, monthText, monthsOf,
  planName, plannedBudget, plansApi, plansRefusal, rangeText, refusalCode, runningOn, todayRiyadh, warningText,
  type PlanKind, type PlanSummary, type PlanWarning, type PlansList,
} from '@/lib/marketingPlans';
import { MarketingPageHead } from '../MarketingPageHead';
import { useStudio } from '../StudioWorkspace';
import { NewPlan } from './NewPlan';
import './plans.css';

type Figure = 'running' | 'waiting' | 'warned' | 'drafts';
const VIEW_ID = 'plans-view', PANEL_ID = 'plans-panel';
/** The period shown: two months back and ten forward, moved a month at a time. */
const BEFORE = 2, SPAN = 12;

export function PlansPage() {
  const s = useStudio();
  const { ar, text } = s;
  const { clientId, clients, shown: manyClients } = useMarketingClient();
  const navigate = useNavigate();
  const narrow = useNarrowScreen();
  const today = todayRiyadh();
  const [first, setFirst] = useState(() => addMonths(monthStart(today), -BEFORE));
  const from = first, to = monthEnd(addMonths(first, SPAN - 1));
  const [list, setList] = useState<PlansList | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const [view, setView] = useState<'timeline' | 'list'>('timeline');
  const [figure, setFigure] = useState<Figure | null>(null);
  const [kinds, setKinds] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState(false);
  const [actFailure, setActFailure] = useState<{ message: string; attempt: number } | null>(null);

  const ticket = useRef(0);
  const load = useCallback(async () => {
    const mine = ++ticket.current;
    setFailed(null);
    try {
      const next = await plansApi.list({ client: clientId, from, to, project: s.project || null });
      if (mine === ticket.current) setList(next);
    } catch (e) {
      console.error('[marketing] plans', e);
      if (mine === ticket.current) setFailed(e);
      throw e;
    }
  }, [clientId, from, to, s.project]);
  useEffect(() => { void load().catch(() => undefined); return () => { ticket.current += 1; }; }, [load]);

  // The agent's suggested date, applied at once and undone from the bar (P3.1, P5.2).
  const undoable = useUndoableAction();
  const applySuggestion = (w: PlanWarning) => {
    const plan = list?.plans.find((p) => p.id === w.plan_id);
    if (!plan || !w.suggested) return;
    const was = plan.starts_on;
    void undoable.run({
      message: text(`نُقلت «${planName(plan, true)}» إلى ${dayText(w.suggested, true)}`, `Moved “${planName(plan, false)}” to ${dayText(w.suggested, false)}`),
      action: async () => { await plansApi.move(plan.id, w.suggested!, text('اقتراح الوكيل', 'The agent’s suggestion')); await load(); },
      undo: async () => { await plansApi.move(plan.id, was, text('تراجع عن اقتراح الوكيل', 'Undid the agent’s suggestion')); await load(); },
    }).catch((e: unknown) => setActFailure((was2) => ({ message: plansRefusal(e, ar, ['تعذّر نقل الخطة. لم يتغيّر شيء.', 'The plan could not be moved. Nothing changed.']), attempt: (was2?.attempt ?? 0) + 1 })));
  };

  const plans = list?.plans ?? [];
  const warned = useMemo(() => new Set((list?.warnings ?? []).flatMap((w) => [w.plan_id])), [list]);
  const counts = {
    running: plans.filter((p) => runningOn(p, today)).length,
    waiting: plans.filter((p) => p.status === 'pending').length,
    warned: plans.filter((p) => warned.has(p.id)).length,
    drafts: plans.filter((p) => p.status === 'draft' || p.status === 'changes').length,
  };
  const q = query.trim().toLowerCase();
  const filtered = plans.filter((p) =>
    (!kinds.length || kinds.includes(p.kind))
    && (!q || planName(p, ar).toLowerCase().includes(q) || (p.project_name ?? '').toLowerCase().includes(q))
    && (figure === null || (figure === 'running' ? runningOn(p, today) : figure === 'waiting' ? p.status === 'pending'
      : figure === 'warned' ? warned.has(p.id) : p.status === 'draft' || p.status === 'changes')));
  const budget = plannedBudget(filtered);
  // Each plan's own work, the year's included; what a year gives the plans under it is theirs, so it is not added again.
  const committed = filtered.reduce((t, p) => t + Number(p.committed ?? 0), 0);

  const can = list?.can;
  const head = (
    <MarketingPageHead title={text('الخطط', 'Plans')}
      help={<>
        <p>{text('كل خطط التسويق على خط زمني واحد. كل منشور أو حملة يتبع خطة واحدة فقط، فتُحسب ميزانيته مرة واحدة، وأي تغيير في تاريخ أو ميزانية يظهر في كل مكان يُعرض فيه.',
          'Every marketing plan on one timeline. Each post or campaign belongs to one plan only, so its budget is counted once, and a change to a date or a budget shows wherever it appears.')}</p>
        <ul>{(['annual', 'launch', 'seasonal', 'monthly'] as PlanKind[]).map((k) => <li key={k}><strong>{text(...KIND[k])}:</strong> {text(...KIND_HELP[k])}</li>)}</ul>
      </>}
      views={narrow ? undefined : <ViewSwitch id={VIEW_ID} panelId={PANEL_ID} label={text('عرض الخطط', 'Plans view')} value={view}
        onChange={(k) => setView(k as 'timeline' | 'list')}
        items={[{ key: 'timeline', label: text('الخط الزمني', 'Timeline') }, { key: 'list', label: text('القائمة', 'List') }]} />}
      primary={{ label: text('خطة جديدة', 'New plan'), onClick: () => setCreating(true),
        disabledReason: !list ? text('جارٍ التحميل…', 'Loading…') : !can?.manage ? text('إعداد الخطط يحتاج صلاحية «إدارة خطط التسويق».', 'Making plans needs the Manage marketing plans permission.') : undefined }}
      refresh={{ onClick: () => { void load().catch(() => undefined); } }} />
  );

  if (failed && !list) {
    const code = refusalCode(failed);
    return <div className="mw-page mp-page">{head}{code === 'access_denied' || code === 'mkt_client_denied'
      ? <NoAccessState message={plansRefusal(failed, ar, ['ليست لديك صلاحية لهذا.', 'You do not have permission for this.'])} />
      : <FailedState message={plansRefusal(failed, ar, ['تعذّر تحميل الخطط.', 'The plans could not be loaded.'])} onRetry={() => load()} />}</div>;
  }
  if (!list) return <div className="mw-page mp-page">{head}<LoadingShapes variant="list" label={text('جارٍ تحميل الخطط', 'Loading plans')} /></div>;

  const figures: KeyFigureItem[] = [
    { key: 'running', label: text('سارية اليوم', 'Running today'), value: counts.running, hint: text(`من ${plans.length} في الفترة`, `of ${plans.length} in the period`) },
    { key: 'waiting', label: text('تنتظر الاعتماد', 'Waiting for approval'), value: counts.waiting },
    { key: 'warned', label: text('عليها تنبيه', 'With a warning'), value: counts.warned, tone: counts.warned > 0 ? 'danger' : 'default',
      hint: list.warnings.length ? text('تعارض أو تجاوز للميزانية', 'A clash or overspend') : undefined },
    { key: 'drafts', label: text('مسودات', 'Drafts'), value: counts.drafts, hint: text('لم تُرسل للاعتماد', 'Not sent for approval') },
  ];
  const showList = narrow || view === 'list';
  const clientOf = (p: PlanSummary) => (manyClients && !clientId ? clients.find((c) => c.id === p.mkt_client_id) : undefined);

  return (
    <div className="mw-page mp-page">
      {head}
      <KeyFigures label={text('أرقام الخطط', 'Plan figures')} items={figures} selected={figure} onSelect={(k) => setFigure((was) => (was === k ? null : k as Figure))} />
      <ListControls search={query} onSearchChange={setQuery} searchLabel={text('ابحث في الخطط', 'Search plans')} searchPlaceholder={text('اسم الخطة أو المشروع', 'Plan or project name')}
        quickFilters={(['annual', 'launch', 'seasonal', 'monthly'] as PlanKind[]).map((k) => ({ key: k, label: text(...KIND[k]) }))}
        activeFilters={kinds} onActiveFiltersChange={setKinds} outsideFiltersOn={figure ? 1 : 0}
        resultCount={filtered.length} totalShownElsewhere onClearFilters={() => { setKinds([]); setQuery(''); setFigure(null); }} />
      {actFailure && <FailureBanner message={actFailure.message} attempt={actFailure.attempt} onClose={() => setActFailure(null)} />}
      <div id={PANEL_ID} role={narrow ? undefined : 'tabpanel'} aria-labelledby={narrow ? undefined : viewSwitchTabId(VIEW_ID, view)} className="mp-panel">
        <section className="mp-card" aria-labelledby="mp-period">
          <div className="mp-card__head">
            <div className="mp-period">
              <IconButton label={text('الشهر السابق', 'Previous month')} icon={ar ? <ChevronRight aria-hidden /> : <ChevronLeft aria-hidden />} onClick={() => setFirst((f) => addMonths(f, -1))} />
              <h2 id="mp-period">{`${monthText(from, ar, true)} – ${monthText(to, ar, true)}`}</h2>
              <IconButton label={text('الشهر التالي', 'Next month')} icon={ar ? <ChevronLeft aria-hidden /> : <ChevronRight aria-hidden />} onClick={() => setFirst((f) => addMonths(f, 1))} />
              {first !== addMonths(monthStart(today), -BEFORE) && <Button tone="quiet" onClick={() => setFirst(addMonths(monthStart(today), -BEFORE))}>{text('اليوم', 'Today')}</Button>}
            </div>
            <p className="mp-money">
              {budget != null && <span>{text('الميزانية', 'Budget')} <bdi>{amount(budget, ar)}</bdi></span>}
              <span>{text('الملتزم به', 'Committed')} <bdi>{amount(committed, ar)}</bdi></span>
            </p>
          </div>
          {filtered.length === 0
            ? <EmptyLine message={plans.length ? text('لا خطط بهذه التصفية.', 'No plans match these filters.') : text('لا خطط في هذه الفترة بعد. ابدأ بخطة سنوية أو خطة إطلاق، أو اطلب مسودة من الوكيل.', 'No plans in this period yet. Start with an annual or a launch plan, or ask the agent for a draft.')}
              action={plans.length ? { label: text('مسح التصفية', 'Clear filters'), onClick: () => { setKinds([]); setQuery(''); setFigure(null); } }
                : can?.manage ? { label: text('خطة جديدة', 'New plan'), onClick: () => setCreating(true) } : undefined} />
            : showList ? <PlanList plans={filtered} warned={warned} clientOf={clientOf} />
              : <Timeline plans={filtered} from={from} to={to} today={today} warned={warned} clientOf={clientOf} />}
        </section>
        <div className="mp-pair">
          <Warnings warnings={list.warnings} plans={plans} canMove={Boolean(can?.manage)} onApply={applySuggestion} />
          <Changes list={list} />
        </div>
      </div>
      {creating && <NewPlan onClose={() => setCreating(false)} can={list.can} plans={plans}
        onMade={(id) => { setCreating(false); navigate(s.href(`/m/plans/${id}`)); }} />}
    </div>
  );
}

type ClientOf = (p: PlanSummary) => { name_ar: string | null; name_en: string | null; is_default: boolean } | undefined;

function statusChip(p: PlanSummary, ar: boolean) {
  const [a, e, tone] = STATUS[p.status];
  return <StatusChip tone={tone}>{ar ? a : e}</StatusChip>;
}

/** The plans as bars on the months, a lane per kind; a bar opens its plan. */
function Timeline({ plans, from, to, today, warned, clientOf }: { plans: PlanSummary[]; from: string; to: string; today: string; warned: Set<string>; clientOf: ClientOf }) {
  const s = useStudio();
  const { ar, text } = s;
  const months = monthsOf(from, to);
  const now = barOf({ starts_on: today, ends_on: today }, from, to);
  return (
    <div className="mp-time" role="group" aria-label={text('الخط الزمني للخطط', 'Plans timeline')}>
      <div className="mp-time__months" aria-hidden="true">
        <span className="mp-time__lane-name" />
        <div className="mp-time__track">
          {months.map((m) => <span key={m.start} className="mp-time__month" style={{ insetInlineStart: `${m.offset * 100}%`, width: `${(m.days / (monthsTotal(months))) * 100}%` }}>{monthText(m.start, ar)}</span>)}
        </div>
      </div>
      {lanes(plans).map(({ kind, rows }) => (
        <div key={kind} className="mp-time__kind">
          <h3 className="mp-time__lane-name">{text(...KIND[kind])}</h3>
          <ul className="mp-time__rows">
            {/* One row holds every plan that fits on it, each bar in its own months. */}
            {rows.map((row, i) => (
              <li key={row.map((p) => p.id).join()} className="mp-time__row">
                <div className="mp-time__track">
                  {now && i === 0 && <span className="mp-time__today" style={{ insetInlineStart: `${now.start * 100}%` }} aria-hidden="true" />}
                  {row.map((p) => {
                    const bar = barOf(p, from, to);
                    if (!bar) return null;
                    const client = clientOf(p);
                    const label = `${planName(p, ar)}، ${rangeText(p.starts_on, p.ends_on, ar)}، ${text(STATUS[p.status][0], STATUS[p.status][1])}${warned.has(p.id) ? text('، عليها تنبيه', ', has a warning') : ''}`;
                    return (
                      <Link key={p.id} to={s.href(`/m/plans/${p.id}`)} className={`mp-bar mp-bar--${p.kind}`} data-status={p.status} data-cut-start={bar.cutStart || undefined} data-cut-end={bar.cutEnd || undefined}
                        style={{ insetInlineStart: `${bar.start * 100}%`, width: `${bar.size * 100}%` }} aria-label={label} title={label}>
                        {warned.has(p.id) && <AlertTriangle aria-hidden className="mp-bar__warn" />}
                        {p.drafted_by_agent && p.status === 'draft' && <Bot aria-hidden className="mp-bar__agent" />}
                        <span className="mp-bar__name"><bdi>{planName(p, ar)}</bdi>{client && <span className="mp-bar__client"> · {ar ? client.name_ar || client.name_en : client.name_en || client.name_ar}</span>}</span>
                      </Link>
                    );
                  })}
                </div>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
const monthsTotal = (months: { days: number }[]) => months.reduce((t, m) => t + m.days, 0);

/** The plans as rows: a table on a computer, two-line cards on a phone (P10, P13.S9.4). */
function PlanList({ plans, warned, clientOf }: { plans: PlanSummary[]; warned: Set<string>; clientOf: ClientOf }) {
  const s = useStudio();
  const { ar, text } = s;
  const narrow = useNarrowScreen();
  const Go = ar ? ChevronLeft : ChevronRight;
  if (narrow) {
    return (
      <ul className="mp-cards" aria-label={text('الخطط', 'Plans')}>
        {plans.map((p) => (
          <li key={p.id}>
            <Link className="mp-cardrow" to={s.href(`/m/plans/${p.id}`)}>
              <span className="mp-cardrow__main">
                <span className="mp-cardrow__title"><bdi>{planName(p, ar)}</bdi>{warned.has(p.id) && <AlertTriangle aria-label={text('عليها تنبيه', 'Has a warning')} className="mp-warn-icon" />}</span>
                <span className="mp-cardrow__sub">{text(...KIND[p.kind])} · {rangeText(p.starts_on, p.ends_on, ar)}{p.budget != null && <> · <bdi>{amount(p.budget, ar)}</bdi></>}</span>
              </span>
              {statusChip(p, ar)}
              <Go aria-hidden className="mp-go" />
            </Link>
          </li>
        ))}
      </ul>
    );
  }
  return (
    <div className="mp-table-box">
      <table className="mp-table">
        <thead><tr>
          <th scope="col">{text('الخطة', 'Plan')}</th><th scope="col">{text('النوع', 'Kind')}</th><th scope="col">{text('الفترة', 'Period')}</th>
          <th scope="col">{text('الحالة', 'Status')}</th><th scope="col" className="mp-num">{text('الميزانية (ر.س)', 'Budget (SAR)')}</th>
          <th scope="col" className="mp-num">{text('الملتزم به (ر.س)', 'Committed (SAR)')}</th><th scope="col"><span className="standard-visually-hidden">{text('فتح', 'Open')}</span></th>
        </tr></thead>
        <tbody>
          {plans.map((p) => {
            const client = clientOf(p);
            return (
              <tr key={p.id} className={warned.has(p.id) ? 'mp-row--warned' : undefined}>
                <th scope="row"><Link to={s.href(`/m/plans/${p.id}`)} className="mp-table__name"><bdi>{planName(p, ar)}</bdi></Link>
                  {(p.project_name || client) && <span className="mp-table__sub">{[p.project_name, client && (ar ? client.name_ar || client.name_en : client.name_en || client.name_ar)].filter(Boolean).join(' · ')}</span>}</th>
                <td>{text(...KIND[p.kind])}</td>
                <td>{rangeText(p.starts_on, p.ends_on, ar)}</td>
                <td><span className="mp-cell-chips">{statusChip(p, ar)}{warned.has(p.id) && <StatusChip tone="danger">{text('تنبيه', 'Warning')}</StatusChip>}</span></td>
                <td className="mp-num">{p.budget != null ? <bdi>{amountOnly(Number(p.budget))}</bdi> : '—'}</td>
                <td className="mp-num"><bdi>{amountOnly(Number(p.committed))}</bdi></td>
                <td className="mp-go-cell"><Go aria-hidden className="mp-go" /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** The agent's warnings: each says what clashes and what to do, with the suggested date one press away. */
export function Warnings({ warnings, plans, canMove, onApply, compact = false }: {
  warnings: PlanWarning[]; plans: { id: string }[]; canMove: boolean; onApply: (w: PlanWarning) => void; compact?: boolean;
}) {
  const s = useStudio();
  const { ar, text } = s;
  const navigate = useNavigate();
  const body = warnings.length === 0
    ? <EmptyLine message={text('لا تعارض في التواريخ ولا تجاوز للميزانية.', 'No date clashes and no overspend.')} />
    : (
      <ul className="mp-warnings">
        {warnings.map((w, i) => {
          const words = warningText(w, ar);
          const known = plans.some((p) => p.id === w.plan_id);
          return (
            <li key={`${w.kind}-${w.plan_id}-${w.other_id ?? w.item_id ?? w.campaign_id ?? i}`} className="mp-warning">
              <AlertTriangle aria-hidden className="mp-warning__icon" />
              <span className="mp-warning__text">
                <span className="mp-warning__title">{words.title}</span>
                <span className="mp-warning__advice">{words.advice}</span>
              </span>
              {w.kind === 'date_clash' && w.suggested
                ? <Button tone="secondary" onClick={() => onApply(w)} disabledReason={canMove ? undefined : text('النقل يحتاج صلاحية «إدارة خطط التسويق».', 'Moving needs the Manage marketing plans permission.')}>
                  {text(`انقلها إلى ${dayText(w.suggested, true)}`, `Move to ${dayText(w.suggested, false)}`)}</Button>
                : !compact && known && <Button tone="quiet" onClick={() => navigate(s.href(`/m/plans/${w.plan_id}`))}>{text('افتح الخطة', 'Open plan')}</Button>}
            </li>
          );
        })}
      </ul>
    );
  if (compact) return body;
  return (
    <section className="mp-card" aria-labelledby="mp-warnings">
      <div className="mp-card__head"><div className="mp-card__title"><h2 id="mp-warnings">{text('تنبيهات الوكيل', 'The agent’s warnings')}</h2>
        <HelpButton topic={text('تنبيهات الوكيل', 'The agent’s warnings')}>{text('يراجع الوكيل الخطط كلما فُتحت: إطلاق داخل موسم لنفس المشروع، وخطتا إطلاق متداخلتان، وميزانية متجاوزة، وعمل خارج فترة خطته.',
          'The agent checks the plans each time they are opened: a launch inside a season for the same project, two overlapping launches, an overspent budget, and work outside its plan’s period.')}</HelpButton></div></div>
      {body}
    </section>
  );
}

function Changes({ list }: { list: PlansList }) {
  const s = useStudio();
  const { ar, text } = s;
  return (
    <section className="mp-card" aria-labelledby="mp-changes">
      <div className="mp-card__head"><div className="mp-card__title"><h2 id="mp-changes">{text('آخر التغييرات', 'Latest changes')}</h2></div></div>
      {list.changes.length === 0 ? <EmptyLine message={text('لا تغييرات بعد.', 'No changes yet.')} /> : (
        <ul className="mp-changes">
          {list.changes.slice(0, 6).map((c) => (
            <li key={c.id}>
              <Link to={s.href(`/m/plans/${c.plan_id}`)} className="mp-change">
                <span className="mp-change__what"><bdi>{planName({ kind: c.plan_kind, name: c.plan_name, month: c.month }, ar)}</bdi>: {changeText(c, ar)}</span>
                <span className="mp-change__who">{c.by_agent ? text('الوكيل', 'The agent') : (ar ? c.by_name : c.by_name_en) ?? ''}{(c.by_agent || c.by_name) && ' · '}{whenText(c.at, ar)}</span>
                {c.reason && <span className="mp-change__why">{c.reason}</span>}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** «قبل ساعتين»، «أمس 9:12 م» for the last two days, a date after (B6.8). */
export function whenText(at: string, ar: boolean): string {
  const t = new Date(at), now = new Date();
  const minutes = Math.round((now.getTime() - t.getTime()) / 60000);
  if (minutes < 1) return ar ? 'الآن' : 'just now';
  if (minutes < 60) return ar ? `قبل ${minutes === 1 ? 'دقيقة' : minutes === 2 ? 'دقيقتين' : minutes <= 10 ? `${minutes} دقائق` : `${minutes} دقيقة`}` : `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  const day = todayRiyadh(t), todayDay = todayRiyadh(now);
  const time = new Intl.DateTimeFormat(ar ? 'ar-u-nu-latn' : 'en-GB', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Riyadh' }).format(t);
  if (day === todayDay) return ar ? `قبل ${hours === 1 ? 'ساعة' : hours === 2 ? 'ساعتين' : hours <= 10 ? `${hours} ساعات` : `${hours} ساعة`}` : `${hours} h ago`;
  const yesterday = new Date(Date.parse(`${todayDay}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  if (day === yesterday) return ar ? `أمس ${time}` : `Yesterday ${time}`;
  return dayText(day, ar);
}
