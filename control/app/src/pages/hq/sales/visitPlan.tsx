// Adding companies to «زيارات اليوم» from the list and the map, and taking them out again (each with «تراجع»).
// The plan itself is VisitsView.tsx; the database keeps it per person and day (control migration 20261216100000).
import { useMemo } from 'react';
import { CalendarCheck, CalendarPlus } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { useUndoableAction } from '@/components/ui/standard/useUndoableAction';
import { useUndo } from '@/components/ui/standard/UndoProvider';
import type { HqSource } from '../../../data/hq';
import { VISITS, addVisits, moveVisit, nextDay, removeVisit, type MyVisit, type SalesList } from '../../../data/sales';
import { useCan } from '../access';
import { useSalesWords } from './salesUi';

export type VisitPlanner = {
  /** Whether the person may plan visits at all. */
  can: boolean;
  today: string;
  tomorrow: string;
  /** The company's place in the person's plan for today or tomorrow (today first), if any. */
  of: (prospectId: string) => MyVisit | null;
  add: (prospects: { id: string; name: string }[], tomorrow: boolean) => Promise<void>;
  remove: (visit: MyVisit, name: string) => Promise<void>;
};

export function useVisitPlanner(source: HqSource, data: SalesList | null, refresh: () => void, onFailure: (error: unknown) => void): VisitPlanner {
  const { w } = useSalesWords();
  const can = useCan(VISITS);
  const { run } = useUndoableAction();
  const { show } = useUndo();
  const today = data?.today ?? '';
  const tomorrow = today ? nextDay(today) : '';
  const byProspect = useMemo(() => {
    const map = new Map<string, MyVisit>();
    for (const visit of data?.myVisits ?? []) if (!map.has(visit.prospectId) || visit.day === today) map.set(visit.prospectId, visit);
    return map;
  }, [data, today]);

  const add = async (prospects: { id: string; name: string }[], later: boolean) => {
    const day = later ? tomorrow : today;
    try {
      // The message says how many were added, which only the answer knows; «تراجع» takes those out again.
      const answer = await addVisits(source, day, prospects.map((prospect) => prospect.id));
      const ids = answer.ids ?? [];
      refresh();
      if (ids.length === 0) { show({ message: w.addedTo(0, later), undo: () => undefined }); return; }
      show({ message: w.addedTo(answer.added, later), undo: async () => { await Promise.all(ids.map((id) => removeVisit(source, id))); refresh(); } });
    } catch (error) {
      onFailure(error);
    }
  };

  const remove = async (visit: MyVisit, name: string) => {
    await run({
      action: async () => { await removeVisit(source, visit.id); refresh(); },
      undo: async () => { await addVisits(source, visit.day, [visit.prospectId]); refresh(); },
      message: w.removedFromPlan(name),
    }).catch(onFailure);
  };

  return { can, today, tomorrow, of: (id) => byProspect.get(id) ?? null, add, remove };
}

/** Moves a planned company between today and tomorrow (with «تراجع»). */
export function useVisitMover(source: HqSource, refresh: () => void, onFailure: (error: unknown) => void) {
  const { w } = useSalesWords();
  const { run } = useUndoableAction();
  return (visit: { id: string; day: string; name: string }, to: string, toTomorrow: boolean) => run({
    action: async () => { await moveVisit(source, visit.id, to); refresh(); },
    undo: async () => { await moveVisit(source, visit.id, visit.day); refresh(); },
    message: toTomorrow ? w.movedTomorrow(visit.name) : w.movedToday(visit.name),
  }).catch(onFailure);
}

/** A company's plan buttons, on its map card: add for today (or tomorrow), or say it is planned and take it out. */
export function PlanButtons({ planner, prospect }: { planner: VisitPlanner; prospect: { id: string; name: string } }) {
  const { w } = useSalesWords();
  if (!planner.can) return null;
  const visit = planner.of(prospect.id);
  if (visit) {
    const label = visit.status === 'visited' ? w.visitedToday : visit.day === planner.today ? w.inToday : w.inTomorrow;
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex min-h-10 items-center gap-1.5 text-base font-bold text-brand-shade">
          <CalendarCheck aria-hidden="true" size={18} className="text-brand-copper" />{label}
        </span>
        {visit.status === 'planned' && <Button tone="quiet" onClick={() => { void planner.remove(visit, prospect.name); }}>{w.removeFromPlan}</Button>}
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button tone="secondary" icon={<CalendarPlus aria-hidden="true" />} onClick={() => { void planner.add([prospect], false); }}>{w.addToday}</Button>
      <Button tone="quiet" aria-label={w.addTomorrowLong} onClick={() => { void planner.add([prospect], true); }}>{w.addTomorrow}</Button>
    </div>
  );
}
