// Adding companies to «زيارات اليوم» from the list and the map, and taking them out again (each with «تراجع»).
// The plan itself is VisitsView.tsx; the database keeps it per person and day (control migration 20261216100000).
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { CalendarCheck, CalendarPlus } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { useUndoableAction } from '@/components/ui/standard/useUndoableAction';
import { useUndo } from '@/components/ui/standard/UndoProvider';
import { Overlay } from '@/components/ui/standard/Overlay';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { SearchBox } from '@/components/ui/standard/SearchBox';
import { Tick } from '@/components/ui/standard/Field';
import { searchMatches } from '@/components/ui/standard/search';
import type { HqSource } from '../../../data/hq';
import {
  PLAN_DAYS, SIZES, VISITS, VISITS_PLAN_ALL, addDays, addVisits, loadVisits, moveVisit, nextDay, removeVisit,
  type MyVisit, type SalesList, type SalesOwner, type SalesRow,
} from '../../../data/sales';
import { useCan } from '../access';
import { useWindowFailure } from './AddRecords';
import { Choices, personLabel, planWords, useSalesWords, whenWords } from './salesUi';

export type VisitPlanner = {
  /** Whether the person may plan their own visits. */
  can: boolean;
  /** Whether they may plan any: theirs or a colleague's. */
  canAny: boolean;
  today: string;
  tomorrow: string;
  /** The company's place in the person's plan for today or tomorrow (today first), if any. */
  of: (prospectId: string) => MyVisit | null;
  /** Whether it is in tomorrow's plan (a company visited today may be planned again for tomorrow). */
  onTomorrow: (prospectId: string) => boolean;
  add: (prospects: { id: string; name: string }[], tomorrow: boolean) => Promise<void>;
  remove: (visit: MyVisit, name: string) => Promise<void>;
  /** Opens the window that asks which day, and whose plan for those who plan for others. */
  choose: (prospects: { id: string; name: string }[]) => void;
  window: ReactNode;
};

export function useVisitPlanner(source: HqSource, data: SalesList | null, refresh: () => void, onFailure: (error: unknown) => void): VisitPlanner {
  const { language, w } = useSalesWords();
  const can = useCan(VISITS);
  const canAny = useCan(VISITS_PLAN_ALL) || can;
  const [choosing, setChoosing] = useState<{ id: string; name: string }[] | null>(null);
  const { run } = useUndoableAction();
  const { show, announce } = useUndo();
  const today = data?.today ?? '';
  const tomorrow = today ? nextDay(today) : '';
  const byProspect = useMemo(() => {
    const map = new Map<string, MyVisit>();
    for (const visit of data?.myVisits ?? []) if (!map.has(visit.prospectId) || visit.day === today) map.set(visit.prospectId, visit);
    return map;
  }, [data, today]);
  const tomorrowSet = useMemo(() => new Set((data?.myVisits ?? []).filter((visit) => visit.day === tomorrow).map((visit) => visit.prospectId)), [data, tomorrow]);

  const addTo = async (prospects: { id: string; name: string }[], day: string, person: SalesOwner | null) => {
    const plan = planWords(day, today, w, language, person ? personLabel(person, w.noName) : undefined);
    // The message says how many were added, which only the answer knows; «تراجع» takes those out again.
    const answer = await addVisits(source, day, prospects.map((prospect) => prospect.id), person?.id ?? null);
    const ids = answer.ids ?? [];
    refresh();
    // Nothing new: a plain notice, with nothing to undo.
    if (ids.length === 0) { announce(w.alreadyPlanned(prospects.length, plan)); return; }
    show({ message: w.addedTo(answer.added, plan), undo: async () => { await Promise.all(ids.map((id) => removeVisit(source, id))); refresh(); } });
  };
  const add = (prospects: { id: string; name: string }[], later: boolean) => addTo(prospects, later ? tomorrow : today, null).catch(onFailure);

  const remove = async (visit: MyVisit, name: string) => {
    await run({
      action: async () => { await removeVisit(source, visit.id); refresh(); },
      undo: async () => { await addVisits(source, visit.day, [visit.prospectId]); refresh(); },
      message: w.removedFromPlan(name),
    }).catch(onFailure);
  };

  const window = choosing && today ? (
    <ChoosePlanWindow source={source} today={today} count={choosing.length} onClose={() => setChoosing(null)}
      onAdd={async (day, person) => { await addTo(choosing, day, person); setChoosing(null); }} />
  ) : null;
  return { can, canAny, choose: setChoosing, window, today, tomorrow, of: (id) => byProspect.get(id) ?? null, onTomorrow: (id) => tomorrowSet.has(id), add, remove };
}

/** Which day, and whose plan: the caller's own, or a colleague's for those who plan for others. */
function ChoosePlanWindow({ source, today, count, onClose, onAdd }: {
  source: HqSource; today: string; count: number; onClose: () => void; onAdd: (day: string, person: SalesOwner | null) => Promise<void>;
}) {
  const { w } = useSalesWords();
  const own = useCan(VISITS);
  const others = useCan(VISITS_PLAN_ALL);
  const [people, setPeople] = useState<SalesOwner[]>([]);
  const [me, setMe] = useState('');
  const [who, setWho] = useState('');
  const [day, setDay] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const failure = useWindowFailure();
  useEffect(() => {
    if (!others) return;
    let live = true;
    loadVisits(source, today).then((plan) => {
      if (!live) return;
      const list = (plan.people ?? []).filter((person) => own || person.id !== plan.userId);
      setPeople(list); setMe(plan.userId); setWho((current) => current || list[0]?.id || '');
    }, (error) => { if (live) failure.report(error); });
    return () => { live = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, today, own, others]);
  const save = async () => {
    setTried(true);
    if (!day || (!own && !who)) return;
    setBusy(true);
    failure.clear();
    try {
      await onAdd(day, who && who !== me ? people.find((person) => person.id === who) ?? null : null);
    } catch (error) {
      failure.report(error);
      setBusy(false);
    }
  };
  return (
    <Overlay open onClose={onClose} title={w.addCountToPlan(count)} closeBlocked={busy}
      primary={{ label: w.addToPlan, onClick: save, busy }} secondary={{ label: w.cancel, onClick: onClose }}>
      {failure.banner}
      <div className="flex flex-col gap-4">
        {people.length > 1 && (
          <Choices label={w.whoVisits} value={who} onChange={setWho} options={people.map((person) => ({ value: person.id, label: person.id === me ? w.me : personLabel(person, w.noName) }))} />
        )}
        {/* One colleague only, and not the caller: say whose plan it is. */}
        {people.length === 1 && people[0]!.id !== me && <p className="m-0 text-base text-brand-earth"><bdi>{w.visitsBy(personLabel(people[0]!, w.noName))}</bdi></p>}
        {tried && !own && !who && <p className="m-0 text-sm font-bold text-[#8E2F22]" role="alert">{w.chooseWho}</p>}
        <DayField label={w.whichDay} value={day} onChange={setDay} today={today} missing={tried && !day} />
      </div>
    </Overlay>
  );
}

/** A day a visit may be planned for. */
function DayField({ label, value, onChange, today, missing }: { label: string; value: string; onChange: (day: string) => void; today: string; missing: boolean }) {
  const { w } = useSalesWords();
  return (
    <div>
      <DatePicker label={label} value={value} onChange={onChange} min={today} max={addDays(today, PLAN_DAYS)} />
      {missing && <p className="m-0 mt-1 text-sm font-bold text-[#8E2F22]" role="alert">{w.chooseDay}</p>}
    </div>
  );
}

/** Moves one planned visit to any day. */
export function MoveVisitWindow({ visit, today, onClose, onMove }: {
  visit: { name: string; day: string }; today: string; onClose: () => void; onMove: (day: string) => Promise<unknown>;
}) {
  const { w } = useSalesWords();
  const [day, setDay] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const missing = !day || day === visit.day;
  const save = async () => {
    setTried(true);
    if (missing) return;
    setBusy(true);
    await onMove(day);
    onClose();
  };
  return (
    <Overlay open onClose={onClose} title={w.moveTitle(visit.name)} closeBlocked={busy}
      primary={{ label: w.moveIt, onClick: save, busy }} secondary={{ label: w.cancel, onClick: onClose }}>
      <DayField label={w.whichDay} value={day} onChange={setDay} today={today} missing={tried && missing} />
    </Overlay>
  );
}

const SHOWN = 40;

/** Picks companies for one day of a plan: those not visited first, the largest first; the search reaches the rest. */
export function AddCompaniesWindow({ companies, planned, planName, onClose, onAdd }: {
  companies: SalesRow[]; planned: ReadonlySet<string>; planName: string; onClose: () => void; onAdd: (ids: string[]) => Promise<void>;
}) {
  const { language, w } = useSalesWords();
  const [search, setSearch] = useState('');
  const [chosen, setChosen] = useState<string[]>([]);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const failure = useWindowFailure();
  const ordered = useMemo(() => {
    const size = (row: SalesRow) => (row.size ? SIZES.indexOf(row.size) : SIZES.length);
    return companies.filter((row) => row.stage !== 'lost').sort((a, b) => Number(Boolean(a.lastVisitAt)) - Number(Boolean(b.lastVisitAt)) || size(a) - size(b));
  }, [companies]);
  const place = (row: SalesRow) => (language === 'en' ? row.districtEn || row.districtAr : row.districtAr || row.districtEn) || row.city || '';
  const found = ordered.filter((row) => !search.trim() || searchMatches(search, row.name, row.districtAr ?? undefined, row.districtEn ?? undefined, row.city ?? undefined));
  // Those already chosen stay in view whatever is searched.
  const rows = [...ordered.filter((row) => chosen.includes(row.id)), ...found.filter((row) => !chosen.includes(row.id)).slice(0, SHOWN)];
  const hidden = found.filter((row) => !chosen.includes(row.id)).length - SHOWN;
  const save = async () => {
    setTried(true);
    if (chosen.length === 0) return;
    setBusy(true);
    failure.clear();
    try {
      await onAdd(chosen);
      onClose();
    } catch (error) {
      failure.report(error);
      setBusy(false);
    }
  };
  return (
    <Overlay open onClose={onClose} title={w.addCompaniesTo(planName)} closeBlocked={busy}
      primary={{ label: w.addChosen(chosen.length), onClick: save, busy }} secondary={{ label: w.cancel, onClick: onClose }}>
      {failure.banner}
      <div className="flex flex-col gap-3">
        <SearchBox label={w.searchCompanies} placeholder={w.searchCompanies} value={search} onChange={setSearch} />
        {tried && chosen.length === 0 && <p className="m-0 text-sm font-bold text-[#8E2F22]" role="alert">{w.chooseCompanies}</p>}
        {rows.length === 0 ? <p className="m-0 text-base text-brand-earth" role="status">{w.noCompanyFound}</p> : (
          <ul className="m-0 flex list-none flex-col p-0">
            {rows.map((row) => {
              const inPlan = planned.has(row.id);
              const facts = [inPlan ? w.plannedMark : '', place(row), row.size ? w.sizes[row.size] : '',
                row.lastVisitAt ? `${w.lastVisit}: ${whenWords(row.lastVisitAt, language, new Date(), true)}` : w.notVisitedYet].filter(Boolean).join(' · ');
              return (
                <li key={row.id} className="border-b border-brand-earth/10 py-1 last:border-b-0">
                  <Tick label={<bdi>{row.name}</bdi>} description={facts} checked={inPlan || chosen.includes(row.id)} disabled={inPlan}
                    onChange={(on) => setChosen((current) => (on ? [...current, row.id] : current.filter((id) => id !== row.id)))} />
                </li>
              );
            })}
          </ul>
        )}
        {hidden > 0 && <p className="m-0 text-sm text-brand-earth">{w.moreCompanies(hidden)}</p>}
      </div>
    </Overlay>
  );
}

/**
 * Moves a planned company to another day (with «تراجع»). The move keeps the row, so «تراجع» moves that row back; when
 * the other day already had the company, the moved row went, and «تراجع» plans it again on its day.
 */
export function useVisitMover(source: HqSource, today: string, person: SalesOwner | null, refresh: () => void, onFailure: (error: unknown) => void) {
  const { language, w } = useSalesWords();
  const { run } = useUndoableAction();
  return (visit: { id: string; day: string; name: string; prospectId: string }, to: string) => {
    let answer: { id?: string; merged?: boolean } = {};
    return run({
      action: async () => { answer = await moveVisit(source, visit.id, to); refresh(); },
      undo: async () => {
        if (answer.merged) await addVisits(source, visit.day, [visit.prospectId], person?.id ?? null);
        else await moveVisit(source, answer.id ?? visit.id, visit.day);
        refresh();
      },
      message: w.movedToPlan(visit.name, planWords(to, today, w, language, person ? personLabel(person, w.noName) : undefined)),
    }).catch(onFailure);
  };
}

/** A company's plan buttons, on its map card: add for today, tomorrow or another day, or say it is planned and take it out. */
export function PlanButtons({ planner, prospect }: { planner: VisitPlanner; prospect: { id: string; name: string } }) {
  const { w } = useSalesWords();
  if (!planner.canAny) return null;
  const other = <Button tone="quiet" onClick={() => planner.choose([prospect])}>{w.otherDay}</Button>;
  if (!planner.can) return <div className="flex flex-wrap items-center gap-2">{other}</div>;
  const visit = planner.of(prospect.id);
  if (visit) {
    const label = visit.status === 'visited' ? w.visitedToday : visit.day === planner.today ? w.inToday : w.inTomorrow;
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex min-h-10 items-center gap-1.5 text-base font-bold text-brand-shade">
          <CalendarCheck aria-hidden="true" size={18} className="text-brand-copper" />{label}
        </span>
        {visit.status === 'planned' && <Button tone="quiet" onClick={() => { void planner.remove(visit, prospect.name); }}>{w.removeFromPlan}</Button>}
        {/* Visited today: it may still go in tomorrow's plan. */}
        {visit.status === 'visited' && !planner.onTomorrow(prospect.id) && (
          <Button tone="quiet" aria-label={w.addTomorrowLong} onClick={() => { void planner.add([prospect], true); }}>{w.addTomorrow}</Button>
        )}
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button tone="secondary" icon={<CalendarPlus aria-hidden="true" />} onClick={() => { void planner.add([prospect], false); }}>{w.addToday}</Button>
      <Button tone="quiet" aria-label={w.addTomorrowLong} onClick={() => { void planner.add([prospect], true); }}>{w.addTomorrow}</Button>
      {other}
    </div>
  );
}
