import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PmApiContext, type PmApi, type Portfolio, type Unit } from '@/lib/propertyManagement/api';
import { pmConfirmUnit, usePmUnitChoices, type PmUnitChoices } from './pmUnitChoices';

vi.mock('@/stores/appStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/stores/appStore')>();
  const hook = Object.assign((selector?: (state: ReturnType<typeof actual.useAppStore.getState>) => unknown) => {
    const state = { ...actual.useAppStore.getState(), language: 'ar' };
    return selector ? selector(state as never) : state;
  }, actual.useAppStore);
  return { ...actual, useAppStore: hook };
});

let renderer: ReactTestRenderer | null = null;
beforeEach(() => { vi.stubGlobal('window', { ...globalThis, setTimeout, clearTimeout }); });
afterEach(() => { if (renderer) act(() => renderer!.unmount()); renderer = null; vi.unstubAllGlobals(); });
const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

const unit = (n: number): Unit => ({ id: `u-${n}`, label: `B-${n}`, building: { id: 'b1', name: 'برج تلال', name_en: 'Tilal Tower', number: null } } as unknown as Unit);
// 269 units, as on TEST: one read answers at most 200, the server's search answers the rest.
const ALL = Array.from({ length: 269 }, (_, i) => unit(i + 1));
const portfolio = vi.fn(async (filters: Record<string, unknown> = {}): Promise<Portfolio> => {
  const q = String(filters.q ?? '').toLowerCase();
  const matched = ALL.filter((row) => !q || row.label.toLowerCase().includes(q));
  return { total: matched.length, units: matched.slice(0, 200), counts: { total: ALL.length } as Portfolio['counts'], buildings: [{ id: 'b1', name: 'برج تلال' }], can: {} };
});

function draw(options: Parameters<typeof usePmUnitChoices>[0] = {}, api: Partial<PmApi> = {}) {
  let choices: PmUnitChoices | null = null;
  function Host() { choices = usePmUnitChoices(options); return null; }
  act(() => { renderer = create(<PmApiContext.Provider value={{ portfolio, ...api } as unknown as PmApi}><Host /></PmApiContext.Provider>); });
  return () => choices!;
}

describe('usePmUnitChoices', () => {
  beforeEach(() => portfolio.mockClear());

  it('reaches a unit past the first 200 by asking the server for what is typed', async () => {
    const choices = draw();
    await act(settle);
    expect(choices().ready).toBe(true);
    expect(choices().units).toHaveLength(200);
    expect(choices().total).toBe(269);
    expect(choices().options.some((option) => option.value === 'u-250')).toBe(false);
    await act(async () => { await choices().onSearch(' B-250 '); });
    expect(portfolio).toHaveBeenLastCalledWith({ q: 'B-250' });
    expect(choices().options).toEqual([{ value: 'u-250', label: 'B-250', description: 'برج تلال', keywords: 'برج تلال Tilal Tower' }]);
    expect(choices().labelOf('u-250')).toBe('B-250');
  });

  it('settles its search only when the answer for that text arrives, keeping the last list meanwhile (UI-1)', async () => {
    const choices = draw();
    await act(settle);
    let release!: () => void, settled = false;
    portfolio.mockImplementationOnce(async () => { await new Promise<void>((done) => { release = done; }); return { total: 1, units: [unit(250)], counts: { total: 269 } as Portfolio['counts'], buildings: [], can: {} }; });
    let pending!: Promise<void>;
    await act(async () => { pending = choices().onSearch('B-250').then(() => { settled = true; }); await settle(); });
    // The picker keeps saying «searching»: no false «no results» and no add button for a unit that exists.
    expect(settled).toBe(false);
    expect(choices().searching).toBe(true);
    expect(choices().ready).toBe(true);
    expect(choices().units).toHaveLength(200);
    await act(async () => { release(); await pending; });
    expect(settled).toBe(true);
    expect(choices().searching).toBe(false);
    expect(choices().options.map((option) => option.value)).toEqual(['u-250']);
  });

  it('a later search wins over an earlier one that answers late', async () => {
    const choices = draw();
    await act(settle);
    let release!: () => void;
    portfolio.mockImplementationOnce(async () => { await new Promise<void>((done) => { release = done; }); return { total: 1, units: [unit(9)], counts: { total: 269 } as Portfolio['counts'], buildings: [], can: {} }; });
    let first!: Promise<void>;
    await act(async () => { first = choices().onSearch('B-9'); await settle(); });
    await act(async () => { await choices().onSearch('B-261'); });
    await act(async () => { release(); await first; });
    expect(choices().options.map((option) => option.value)).toEqual(['u-261']);
  });

  it('a failed search rejects, so the picker shows its failure line, and the last list stays', async () => {
    const choices = draw();
    await act(settle);
    portfolio.mockImplementationOnce(async () => { throw new Error('Failed to fetch'); });
    let failure: unknown = null;
    await act(async () => { await choices().onSearch('B-250').catch((reason) => { failure = reason; }); });
    expect(String(failure)).toContain('Failed to fetch');
    expect(choices().searchFailed).toBe(true);
    expect(choices().units).toHaveLength(200);
  });

  it('carries what the server also matches as keywords, so the picker does not drop it on the page (UI-2)', async () => {
    const choices = draw();
    await act(settle);
    expect(choices().options[0]).toMatchObject({ keywords: expect.stringContaining('Tilal Tower') });
  });

  it('remembers a unit seen once, so its name stays after the search moves on', async () => {
    const choices = draw();
    await act(settle);
    await act(async () => { await choices().onSearch('B-261'); });
    await act(async () => { await choices().onSearch('B-1'); });
    expect(choices().options.some((option) => option.value === 'u-261')).toBe(false);
    expect(choices().labelOf('u-261')).toBe('B-261');
  });

  it('passes its own filters to every read and reads nothing while off', async () => {
    let choices = draw({ filters: { occupancy: 'vacant' } });
    await act(settle);
    expect(portfolio).toHaveBeenLastCalledWith({ occupancy: 'vacant' });
    await act(async () => { await choices().onSearch('B-2'); });
    expect(portfolio).toHaveBeenLastCalledWith({ occupancy: 'vacant', q: 'B-2' });
    act(() => renderer!.unmount()); renderer = null; portfolio.mockClear();
    choices = draw({ enabled: false });
    await act(settle);
    expect(portfolio).not.toHaveBeenCalled();
    expect(choices().ready).toBe(false);
  });
});

describe('pmConfirmUnit', () => {
  it('confirms a unit by its id, wherever it sits in a list', async () => {
    const api = { unit: vi.fn(async (id: string) => ({ ...unit(250), id })) } as unknown as PmApi;
    await expect(pmConfirmUnit(api, 'u-250')).resolves.toMatchObject({ id: 'u-250' });
  });

  it('reads a unit that is gone or out of the person’s sight as null, and throws any other failure', async () => {
    const gone = { unit: vi.fn(async () => { throw new Error('unit_not_found: no such unit'); }) } as unknown as PmApi;
    const hidden = { unit: vi.fn(async () => { throw new Error('42501: permission denied'); }) } as unknown as PmApi;
    const offline = { unit: vi.fn(async () => { throw new Error('Failed to fetch'); }) } as unknown as PmApi;
    await expect(pmConfirmUnit(gone, 'u-1')).resolves.toBeNull();
    await expect(pmConfirmUnit(hidden, 'u-1')).resolves.toBeNull();
    await expect(pmConfirmUnit(offline, 'u-1')).rejects.toThrow('Failed to fetch');
  });
});

describe('attaching a paper reaches past the first 200 units and people', () => {
  it('searches units and people on the server, and leaves leases to their own read', async () => {
    const { searchAttachable } = await import('./EjarDetailsPapers');
    const parties = vi.fn(async () => ({ total: 1, parties: [{ id: 'p-240', name: 'سالم', name_en: 'Salem', phone: '0550000000' }], can: { manage: true } }));
    const api = { portfolio, parties } as unknown as PmApi;
    await expect(searchAttachable(api, 'unit', 'B-250', true)).resolves.toEqual([{ value: 'u-250', label: 'B-250', description: 'برج تلال', keywords: 'برج تلال Tilal Tower' }]);
    expect(portfolio).toHaveBeenLastCalledWith({ q: 'B-250' });
    await expect(searchAttachable(api, 'party', 'سالم', true)).resolves.toEqual([{ value: 'p-240', label: 'سالم', description: '0550000000' }]);
    expect(parties).toHaveBeenLastCalledWith({ q: 'سالم' });
    await expect(searchAttachable(api, 'lease', 'L-1', true)).resolves.toBeNull();
    await expect(searchAttachable(api, 'unit', '  ', true)).resolves.toBeNull();
  });
});
