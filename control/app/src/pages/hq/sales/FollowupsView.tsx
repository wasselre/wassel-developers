// «المتابعات» (owner, 27 Dec 2026): every company with something to do after a contact — what happened last, what is to be
// done, its day and who does it. The late first, then today, this week and later. It is finished by recording what
// happened, which asks what comes next. A planned visit is not here: it is in «الزيارات» (docs/hq/sales.md).
import { useMemo, useRef, useState } from 'react';
import { Pencil } from 'lucide-react';
import { DataList, type DataColumn, type DataRow } from '@/components/ui/standard/DataList';
import { KeyFigures, type KeyFigureItem } from '@/components/ui/standard/KeyFigure';
import { ListControls } from '@/components/ui/standard/ListControls';
import { SelectField } from '@/components/ui/standard/SelectField';
import { EmptyState } from '@/components/ui/standard/States';
import { useUndo } from '@/components/ui/standard/UndoProvider';
import { useListState } from '@/components/ui/standard/useListState';
import { searchMatches } from '@/components/ui/standard/search';
import type { StatusTone } from '@/components/ui/standard/Chips';
import type { HqSource } from '../../../data/hq';
import { SALES_MANAGE, addDays, loadFollowups, loadProspect, weekStart, type SalesDetail, type SalesFollowup, type SalesFollowups } from '../../../data/sales';
import { useCan } from '../access';
import { useLoad } from '../ui';
import type { Navigate } from '../routes';
import { LogContactWindow, NextStepWindow } from './CompanyWindows';
import { SalesState, dayWords, lateBy, personLabel, stepWords, useSaveFailure, useSalesWords, whenWords } from './salesUi';

const BOXES = ['late', 'today', 'week', 'later'] as const;
type Box = typeof BOXES[number];
const EVERYONE = 'all';

/** Which box a follow-up falls in; one with no day, or no step at all, waits in the last. */
export function followupBox(item: Pick<SalesFollowup, 'nextStepOn'>, today: string): Box {
  if (!item.nextStepOn) return 'later';
  if (item.nextStepOn < today) return 'late';
  if (item.nextStepOn === today) return 'today';
  return item.nextStepOn <= addDays(weekStart(today), 6) ? 'week' : 'later';
}

type Row = DataRow & { id: string; name: string; last: string; lastText: string; todo: string; set: boolean; when: { label: string; tone: StatusTone }; who: string };

export default function FollowupsView({ source, navigate, onChanged }: { source: HqSource; navigate: Navigate; onChanged?: () => void }) {
  const { w } = useSalesWords();
  const [state, reload, , refresh] = useLoad<SalesFollowups>(() => loadFollowups(source), [source]);
  return (
    <>
      <SalesState state={state} onRetry={reload} loading={w.followupsLoading} failed={w.followupsFailed} denied={w.noFollowupsAccess} deniedHint={w.visitsGrantedBy} />
      {state.kind === 'ready' && (state.data.items.length === 0
        ? <EmptyState message={w.followupsEmpty} />
        : <Followups source={source} data={state.data} navigate={navigate} onChanged={() => { refresh(); onChanged?.(); }} />)}
    </>
  );
}

function Followups({ source, data, navigate, onChanged }: { source: HqSource; data: SalesFollowups; navigate: Navigate; onChanged: () => void }) {
  const { language, w } = useSalesWords();
  const canManage = useCan(SALES_MANAGE);
  const { announce } = useUndo();
  const failure = useSaveFailure();
  const list = useListState('followups', { extras: ['who'], pageSize: 50 });
  const { today, userId, people, items } = data;
  const who = list.extras.who ?? '';
  const known = useMemo(() => new Set(people.map((person) => person.id)), [people]);
  // The caller's own unless they choose; one nobody (or nobody who still works here) holds shows in everyone's list.
  const theirs = useMemo(() => items.filter((item) => {
    if (who === EVERYONE) return true;
    if (!item.byId || !known.has(item.byId)) return true;
    return item.byId === (who || userId);
  }), [items, who, userId, known]);
  const counts = useMemo(() => {
    const result: Record<Box, number> = { late: 0, today: 0, week: 0, later: 0 };
    for (const item of theirs) result[followupBox(item, today)] += 1;
    return result;
  }, [theirs, today]);
  const box = (BOXES as readonly string[]).includes(list.view) ? list.view as Box : '';
  const matching = theirs.filter((item) => (!box || followupBox(item, today) === box)
    && (!list.search.trim() || searchMatches(list.search, item.name, stepWords(item.nextStep, w) || undefined, item.lastWith ?? undefined)));

  const [open, setOpen] = useState<{ kind: 'log' | 'step'; detail: SalesDetail } | null>(null);
  // One company is read at a time: a second press while it opens does nothing.
  const opening = useRef(false);
  const start = async (kind: 'log' | 'step', id: string) => {
    if (opening.current) return;
    opening.current = true;
    failure.clear();
    try {
      setOpen({ kind, detail: await loadProspect(source, id) });
    } catch (error) {
      failure.report(error);
    } finally {
      opening.current = false;
    }
  };
  const saved = (message: string) => { setOpen(null); announce(message); onChanged(); };

  const nameOf = (id: string | null) => {
    const person = people.find((entry) => entry.id === id);
    return !person ? w.nobody : person.id === userId ? w.me : personLabel(person, w.noName);
  };
  const rows = matching.map((item): Row => ({
    id: item.prospectId,
    name: item.name,
    last: item.lastAt ? [item.lastResult ? w.visitResult[item.lastResult] : item.lastKind ? w.kind[item.lastKind] : '', whenWords(item.lastAt, language, new Date(), true)].filter(Boolean).join(' · ') : '',
    lastText: item.lastText ?? '',
    todo: stepWords(item.nextStep, w) || w.nothingSet,
    set: Boolean(item.nextStep),
    when: !item.nextStepOn ? { label: w.noDay, tone: 'quiet' }
      : item.nextStepOn < today ? { label: lateBy(item.nextStepOn, today, language), tone: 'danger' }
        : { label: dayWords(item.nextStepOn, today, w, language), tone: item.nextStepOn === today ? 'sand' : 'quiet' },
    who: nameOf(item.byId),
  }));
  const todo = (row: Row) => <bdi className={row.set ? 'font-bold' : 'text-brand-earth'}>{row.todo}</bdi>;
  const columns: DataColumn<Row>[] = [
    { key: 'name', label: w.colCompany, kind: 'text', primary: true, phone: 'title', render: (row) => <bdi>{row.name}</bdi> },
    { key: 'when', label: w.colWhen, kind: 'status', phone: 'chip' },
    { key: 'todo', label: w.colTodo, kind: 'text', phone: 'fact', render: todo },
    { key: 'last', label: w.colLast, kind: 'text', phone: 'fact', render: (row) => (row.last ? (
      <span className="block max-w-[20rem]"><span className="block">{row.last}</span>
        {row.lastText && <bdi className="block truncate text-sm text-brand-earth" title={row.lastText}>{row.lastText}</bdi>}</span>
    ) : '—') },
    ...(people.length > 1 && who === EVERYONE ? [{ key: 'who', label: w.colWho, kind: 'text' as const, phone: 'fact' as const, render: (row: Row) => <bdi>{row.who}</bdi> }] : []),
  ];
  const figures: KeyFigureItem[] = [
    { key: 'late', label: w.boxLate, value: counts.late, tone: counts.late > 0 ? 'danger' : 'default' },
    { key: 'today', label: w.boxToday, value: counts.today },
    { key: 'week', label: w.boxWeek, value: counts.week },
    { key: 'later', label: w.boxLater, value: counts.later },
  ];

  return (
    <>
      {failure.banner}
      <KeyFigures label={w.followupsLabel} items={figures} selected={box || null} onSelect={(key) => list.setView(key === box ? '' : key)} />
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end">
        {people.some((person) => person.id !== userId) && (
          <div className="shrink-0">
            <SelectField label={w.whose} value={who} onChange={(value) => list.setExtra('who', value)}
              options={[{ value: '', label: w.mine }, ...people.filter((person) => person.id !== userId).map((person) => ({ value: person.id, label: personLabel(person, w.noName) })), { value: EVERYONE, label: w.everyone }]} />
          </div>
        )}
        <div className="min-w-0 flex-1">
          <ListControls search={list.search} onSearchChange={list.setSearch} searchLabel={w.searchFollowups} searchPlaceholder={w.searchFollowups}
            quickFilters={[]} activeFilters={[]} onActiveFiltersChange={() => undefined} outsideFiltersOn={box ? 1 : 0}
            resultCount={rows.length} onClearFilters={list.clear} totalShownElsewhere />
        </div>
      </div>
      <DataList rows={rows} columns={columns} onOpen={(row) => navigate({ name: 'salesCompany', id: row.id })} openCue
        rowActions={canManage ? (row) => [
          { key: 'record', label: w.recordWhat, next: true, opensDialog: true, onClick: () => { void start('log', row.id); } },
          { key: 'step', label: row.set ? w.changeStep : w.setNext, icon: <Pencil size={18} aria-hidden="true" />, opensDialog: true, onClick: () => { void start('step', row.id); } },
        ] : undefined}
        phoneFactColumns={1} totalShownElsewhere total={rows.length} filtered={Boolean(box || list.search.trim())} resetKey={list.resetKey}
        limit={list.limit} onLimitChange={list.setLimit} empty={{ text: who ? w.followupsViewEmpty : w.followupsEmptyMine }} />
      {open?.kind === 'log' && (
        <LogContactWindow source={source} prospect={open.detail.prospect} contacts={open.detail.contacts} team={open.detail.team} open ask
          onClose={() => setOpen(null)} onSaved={saved} />
      )}
      {open?.kind === 'step' && (
        <NextStepWindow source={source} prospect={open.detail.prospect} team={open.detail.team} open onClose={() => setOpen(null)} onSaved={saved} />
      )}
    </>
  );
}
