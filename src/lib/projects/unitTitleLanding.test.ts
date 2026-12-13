import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AppModel, AppRecord } from '@/types';
import { useAppStore } from '@/stores/appStore';
import { UNITS_WAIT_MS } from '@/stores/unitsLanding';
import { optionName } from '@/lib/matching/optionName';
import { resolveUnitView } from './unitView';
import { unitTitleById } from './unitTitle';

const models = [{ id: 'mu', name: 'units', schema: { sections: [] } }, { id: 'mp', name: 'all_projects', schema: { sections: [] } }] as unknown as AppModel[];
const unit = (id: string, building: string) => ({ id, model_id: 'mu', data: { project_id: 'p1', unit_number: 105, building_number: building }, created_at: '2026-12-13' }) as unknown as AppRecord;
const option = { id: 'o', data: { source_type: 'unit', source_id: 'u1', source_name: 'Jawhara — U-0200' } } as unknown as AppRecord;
const names = () => {
  const { records } = useAppStore.getState(), store = { models, records };
  return { byId: unitTitleById(records.mu, 'u1', false), view: resolveUnitView(store, unit('u1', 'A'), { isAr: false }).title, option: optionName(store, option, false) };
};
const LATER = { byId: '…', view: '…', option: '…' };
const start = (early: AppRecord[]) => useAppStore.setState({ models, records: early.length ? { mu: early } : {}, bootPendingModelIds: ['mu'] });
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { useAppStore.setState({ models: [], records: {}, bootPendingModelIds: [] }); vi.useRealTimers(); });

// One unit can reach the store early (a change by a colleague) while the list itself is still loading after sign-in.
it('no name until the whole units list has landed: never "105" first and "105 · Building A" after', () => {
  start([unit('u1', 'A')]);
  expect(names()).toEqual(LATER);
  useAppStore.setState({ records: { mu: [unit('u1', 'A'), unit('u2', 'B')] }, bootPendingModelIds: [] });
  expect(names()).toEqual({ byId: 'Unit 105 · Building A', view: 'Unit 105 · Building A', option: 'Unit 105 · Building A' });
});
it('the load failed: what the record holds, without the building, and the screens draw again', () => {
  start([unit('u1', 'A')]);
  const before = useAppStore.getState().records.mu;
  useAppStore.setState({ bootPendingModelIds: [] });
  expect(names()).toEqual({ byId: 'Unit 105', view: 'Unit 105', option: 'Unit 105' });
  expect(useAppStore.getState().records.mu).not.toBe(before);
});
it('no connection, the load hangs: the same, after the wait', () => {
  start([unit('u1', 'A')]);
  vi.advanceTimersByTime(UNITS_WAIT_MS - 1);
  expect(names()).toEqual(LATER);
  const before = useAppStore.getState().records.mu;
  vi.advanceTimersByTime(1);
  expect(names().view).toBe('Unit 105');
  expect(useAppStore.getState().records.mu).not.toBe(before);
});
it('no right to see units: the list lands empty, the option keeps its saved name and nothing says "deleted"', () => {
  start([]);
  expect(names().option).toBe('…');
  useAppStore.setState({ records: { mu: [] }, bootPendingModelIds: [] });
  expect(names()).toMatchObject({ byId: null, option: 'Jawhara — U-0200' });
});
it('another model still loading does not hold the names back, and a unit missing from a full list was deleted', () => {
  useAppStore.setState({ models, records: { mu: [unit('u1', 'A')] }, bootPendingModelIds: ['mp'] });
  const { mu } = useAppStore.getState().records;
  expect(unitTitleById(mu, 'u1', false)).toBe('Unit 105');
  expect(unitTitleById(mu, 'gone', true)).toBe('وحدة محذوفة');
});
