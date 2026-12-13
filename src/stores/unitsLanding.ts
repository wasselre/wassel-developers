import type { AppModel, AppRecord } from '@/types';
import { sayWhenUnitsLand } from '@/lib/projects/unitTitle';

type State = { models: AppModel[]; records: Record<string, AppRecord[]>; bootPendingModelIds: string[] };
interface Store { getState: () => State; setState: (change: (state: State) => Partial<State>) => void; subscribe: (listener: (state: State, previous: State) => void) => () => void }

/** A first load that takes longer than this shows what the records hold: the number or the code, without the building. */
export const UNITS_WAIT_MS = 15_000;

/**
 * A unit's name needs the whole units list (its building shows only when the project has several). Until the list has
 * landed, every screen shows "…" in the name's place, not a name that changes a moment later. It never stays "…": a
 * load that fails ends the wait at once, and one that hangs ends it after UNITS_WAIT_MS.
 */
export function watchUnitsLanding(store: Store): () => void {
  let givenUp = false, timer: ReturnType<typeof setTimeout> | undefined;
  const unitsId = (s: State) => (s.bootPendingModelIds.length ? s.models.find((m) => m.name === 'units' && s.bootPendingModelIds.includes(m.id))?.id : undefined);
  // Screens draw names from the units list: a new list makes them draw again, also when nothing arrived.
  const redraw = (id: string) => store.setState((s) => ({ records: { ...s.records, [id]: [...(s.records[id] ?? [])] } }));
  sayWhenUnitsLand(() => !givenUp && unitsId(store.getState()) !== undefined);
  const stop = store.subscribe((state, previous) => {
    if (state.bootPendingModelIds === previous.bootPendingModelIds && state.models === previous.models) return;
    const now = unitsId(state), before = unitsId(previous);
    if (now === before) return;
    clearTimeout(timer);
    givenUp = false;
    if (now) timer = setTimeout(() => { givenUp = true; redraw(now); }, UNITS_WAIT_MS);
    else if (before && state.records[before] === previous.records[before]) redraw(before);
  });
  return () => { clearTimeout(timer); stop(); };
}
