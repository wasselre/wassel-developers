import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/standard/Button';
import { EmptyLine } from '@/components/ui/standard/EmptyLine';
import { KeyFigure } from '@/components/ui/standard/KeyFigure';
import { captureTaskPageReturn, restoreTaskPageReturn, type TaskPageReturn } from '@/components/ui/standard/TaskPage';
import { viewSwitchTabId } from '@/components/ui/standard/ViewSwitch';
import { useHas } from '@/lib/access/useAccess';
import { approved, filterContent, openTask, overdue } from '@/lib/marketingOS/app';
import { BatchList } from '../../BatchList';
import { BatchPlanner } from '../../BatchPlanner';
import { dateText, useStudio } from '../../StudioWorkspace';
import { useTight } from '../useTight';
import { takeNewContent } from './address';
import { blockedWords } from './blockedWords';
import { openView, pressFigure, type Figure, type Shown } from './figures';
import { NewContent } from './NewContent';
import { NO_FILTERS, RequestsFilters, type RequestFilters } from './RequestsFilters';
import { RequestsHead, REQUESTS_PANEL, REQUESTS_VIEW } from './RequestsHead';
import { RequestsList } from './RequestsList';
import './requests.css';

/** Requests: what the team has to make, as My work, All content or Batches, and New content in the page's place. */
export function ContentTasks() {
  const s = useStudio();
  const canPlan = useHas('marketing', 'content.plan');
  const location = useLocation(), nav = useNavigate();
  const address = takeNewContent(location.search);
  const [planning, setPlanning] = useState(false);
  const [creating, setCreating] = useState(address.asked);
  const [shown, setShown] = useState<Shown>({ view: location.pathname === '/m/my-work' ? 'mine' : 'all', figure: null });
  const [f, setF] = useState<RequestFilters>(NO_FILTERS);

  // ?new=content opens the form once: it leaves the address in place, with no step of its own for Back to return to.
  useEffect(() => {
    if (!address.asked) return;
    setCreating(true);
    nav({ pathname: location.pathname, search: address.search, hash: location.hash }, { replace: true, state: location.state });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [address.asked]);

  // New content takes the page's place; closing it returns to the same list, filters, scroll and button.
  const back = useRef<TaskPageReturn | null>(null);
  const task = creating && canPlan;
  const create = () => { back.current = captureTaskPageReturn(); setCreating(true); };
  useLayoutEffect(() => {
    if (task || !back.current) return;
    restoreTaskPageReturn(back.current);
    back.current = null;
  }, [task]);
  const { box, tight } = useTight<HTMLDivElement>(900);
  if (task) return <NewContent onClose={() => setCreating(false)} />;

  const view = shown.view === 'batches' && !canPlan ? 'all' : shown.view, mine = view === 'mine', { figure } = shown;
  const listed = filterContent(s.data, { ...f, project: s.project, overdue: figure === 'overdue' }, mine, s.userId);
  const items = figure === 'production' ? listed.filter((c) => openTask(c, s.data.tasks))
    : figure === 'approved' ? listed.filter((c) => approved(c, s.data.tasks)) : listed;
  const scoped = s.data.content.filter((c) => !s.project || c.project_id === s.project);
  const waiting = scoped.filter((c) => openTask(c, s.data.tasks)?.blocked);
  const figures: { key: Figure; label: string; value: number }[] = [
    { key: 'mine', label: s.text('يتطلب عملي', 'Needs my action'), value: scoped.filter((c) => openTask(c, s.data.tasks)?.assignee_user_id === s.userId).length },
    { key: 'production', label: s.text('قيد الإنتاج', 'In production'), value: scoped.filter((c) => openTask(c, s.data.tasks)).length },
    { key: 'overdue', label: s.text('متأخر', 'Overdue'), value: scoped.filter((c) => overdue(c, s.data.tasks)).length },
    { key: 'approved', label: s.text('معتمد', 'Approved'), value: scoped.filter((c) => approved(c, s.data.tasks)).length },
  ];
  const narrowed = Boolean(f.query.trim() || f.purpose || f.type || f.stage || f.owner);
  const standalone = s.data.standalone.filter((t) => t.status === 'open' && (!mine || t.assignee_user_id === s.userId) && (!s.project || t.project_id === s.project));
  return (
    <div ref={box} className="rq-page" data-tight={tight || undefined}>
      <RequestsHead view={view} onView={(next) => setShown(openView(shown, next))} canPlan={canPlan} onNew={create} onPlan={() => setPlanning(true)} />
      <div className="rq-panel" id={REQUESTS_PANEL} role="tabpanel" aria-labelledby={viewSwitchTabId(REQUESTS_VIEW, view)}>
        {view === 'batches' ? <BatchList /> : (
          <>
            <div className="standard-key-figures" role="group" aria-label={s.text('أرقام الطلبات', 'Request figures')}>
              {figures.map(({ key, label, value }) => (
                <KeyFigure key={key} label={label} value={value} tone={key === 'overdue' && value > 0 ? 'danger' : 'default'}
                  selected={key === 'mine' ? mine : figure === key} onSelect={() => setShown(pressFigure(shown, key))} />
              ))}
            </div>
            <RequestsFilters value={f} onChange={(change) => setF((old) => ({ ...old, ...change }))} count={items.length} countSaid={!(mine && figure)} />
            {waiting.length > 0 && (
              <div className="rq-note">
                <AlertCircle aria-hidden="true" />
                <p>{blockedWords(waiting.length, s.ar)}</p>
              </div>
            )}
            {items.length > 0 && <RequestsList items={items} />}
            {!items.length && !narrowed && figure && (
              <EmptyLine message={s.text('لا عناصر بهذه الحالة.', 'No requests in this state.')} action={{ label: s.text('إظهار الكل', 'Show all'), onClick: () => setShown({ ...shown, figure: null }) }} />
            )}
            {!items.length && !narrowed && !figure && (
              <div className="rq-empty">
                <h2>{mine ? s.text('لا مهام مطلوبة منك الآن', 'No work needs your action right now') : s.text('مساحة إنتاج المحتوى', 'Your content production space')}</h2>
                <p>{mine
                  ? s.text('ستظهر هنا المراحل المسندة إليك. استخدم جميع المحتوى لعرض العمل غير المسند وبقية الفريق.', 'Stages assigned to you appear here. All Content includes unassigned work and the rest of the team.')
                  : s.text('أنشئ محتوى مدفوعاً أو عضوياً، ثم انتقل من الموجز إلى الكتابة والإنتاج والاعتماد.', 'Create paid or organic content, then move from brief through writing, production and approval.')}</p>
                {canPlan && <Button tone="secondary" onClick={create}>{s.text('محتوى جديد', 'New content')}</Button>}
              </div>
            )}
            {standalone.length > 0 && (
              <details className="rq-standalone">
                <summary>{s.text('مهام مساندة مستقلة', 'Standalone support assignments')} <bdi>({standalone.length})</bdi></summary>
                {standalone.map((t) => (
                  <div className="rq-standalone__row" key={t.id}>
                    <strong><bdi>{t.title}</bdi></strong>
                    {t.details && <p dir="auto">{t.details}</p>}
                    <span>{s.personName(t.assignee_user_id)} · {dateText(t.due_at, s.ar)}</span>
                  </div>
                ))}
              </details>
            )}
          </>
        )}
      </div>
      {planning && <BatchPlanner onClose={() => setPlanning(false)} />}
    </div>
  );
}
