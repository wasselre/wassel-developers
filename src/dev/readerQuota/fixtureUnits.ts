/**
 * The reader fixture's units, held in this browser only: the app store gets a synthetic `units` model and
 * local save, delete and refresh, so the real screen's Save, Undo and reopening work with nothing sent anywhere.
 */
import { useAppStore } from '@/stores/appStore';
import type { AppModel, AppRecord } from '@/types';

type State = ReturnType<typeof useAppStore.getState>;
const KEY = 'wd-reader-fixture:units';
export const FIXTURE_UNITS_MODEL = 'fixture-units-model';

const stored = (): AppRecord[] => { try { return JSON.parse(localStorage.getItem(KEY) ?? '[]') as AppRecord[]; } catch { return []; } };
const units = (): AppRecord[] => useAppStore.getState().records[FIXTURE_UNITS_MODEL] ?? [];
function put(next: AppRecord[]): void {
  localStorage.setItem(KEY, JSON.stringify(next));
  useAppStore.setState({ records: { ...useAppStore.getState().records, [FIXTURE_UNITS_MODEL]: next } });
}

/** Sets a saved unit's status as the import-status function would. */
export function setFixtureStatus(unitId: string, status: string): number {
  let version = 1;
  put(units().map((r) => { if (r.id !== unitId) return r; version = (r.version ?? 1) + 1; return { ...r, version, data: { ...r.data, unit_status: status, status_source: 'developer_list' } }; }));
  return version;
}

export function installFixtureUnits(): void {
  const saveRecord = async (record: AppRecord) => {
    const list = units();
    const old = list.find((r) => r.id === record.id);
    const saved = { ...record, version: (old?.version ?? 0) + 1, updated_at: new Date().toISOString() };
    put(old ? list.map((r) => (r.id === record.id ? saved : r)) : [...list, saved]);
    return { status: 'saved' };
  };
  useAppStore.setState({
    models: [...useAppStore.getState().models.filter((m) => m.name !== 'units'), { id: FIXTURE_UNITS_MODEL, name: 'units', label: 'Units', fields: [] } as unknown as AppModel],
    records: { ...useAppStore.getState().records, [FIXTURE_UNITS_MODEL]: stored() },
    saveRecord: saveRecord as unknown as State['saveRecord'],
    deleteRecord: ((_model: string, id: string) => put(units().filter((r) => r.id !== id))) as unknown as State['deleteRecord'],
    refreshRecordById: (async () => undefined) as unknown as State['refreshRecordById'],
  } as Partial<State>);
}
