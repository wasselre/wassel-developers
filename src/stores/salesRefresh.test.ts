import { describe, expect, it } from 'vitest';
import type { AppRecord } from '@/types';
import { mergeSalesRefresh, salesClientId, salesRefreshFilter } from './salesRefresh';

const CLIENT = '67d51560-99d1-5959-ac1a-bc994b00b500';
const TASK = '09b8ca80-1f84-4e52-840c-e701a0faac7f';
const row = (id: string, model_id: string, version = 1, data: Record<string, unknown> = {}, updated_at = '2026-10-11T10:00:00Z') =>
  ({ id, model_id, version, data, updated_at, created_at: updated_at } as unknown as AppRecord);

describe('salesClientId', () => {
  it('uses the client itself, or the record client_id in any stored shape', () => {
    expect(salesClientId(row(CLIENT, 'clients'), 'clients')).toBe(CLIENT);
    expect(salesClientId(row(TASK, 'followups', 1, { client_id: CLIENT }), 'clients')).toBe(CLIENT);
    expect(salesClientId(row(TASK, 'followups', 1, { client_id: [CLIENT] }), 'clients')).toBe(CLIENT);
    expect(salesClientId(row(TASK, 'followups', 1, { client_id: { id: CLIENT } }), 'clients')).toBe(CLIENT);
    expect(salesClientId(row(TASK, 'followups', 1, { client_id: 'not-a-uuid' }), 'clients')).toBeNull();
    expect(salesClientId(row(TASK, 'followups'), 'clients')).toBeNull();
  });
});

describe('salesRefreshFilter', () => {
  it('reads the saved record, its client and the client rows only', () => {
    expect(salesRefreshFilter(TASK, CLIENT)).toBe(`id.in.(${TASK},${CLIENT}),data->>client_id.eq.${CLIENT}`);
    expect(salesRefreshFilter(CLIENT, CLIENT)).toBe(`id.in.(${CLIENT}),data->>client_id.eq.${CLIENT}`);
    expect(salesRefreshFilter(TASK, null)).toBe(`id.in.(${TASK})`);
  });
});

describe('mergeSalesRefresh', () => {
  it('never drops rows the refresh did not return (the 2026-10-11 vanishing follow-up)', () => {
    const others = Array.from({ length: 1500 }, (_, i) => row(`f-${i}`, 'followups'));
    const records = { followups: [...others, row(TASK, 'followups', 2)], clients: [row(CLIENT, 'clients', 3)] };
    const { records: next } = mergeSalesRefresh(records, [row(CLIENT, 'clients', 4, { budget: 1 }, '2026-10-11T11:00:00Z')]);
    expect(next.followups).toBe(records.followups);
    expect(next.followups!.some(r => r.id === TASK)).toBe(true);
    expect(next.clients![0]!.version).toBe(4);
  });
  it('appends newly created rows and ignores older copies', () => {
    const records = { followups: [row(TASK, 'followups', 5)] };
    const { records: next, changed } = mergeSalesRefresh(records, [row(TASK, 'followups', 4), row('new-task', 'followups', 1)]);
    expect(next.followups!.map(r => [r.id, r.version])).toEqual([[TASK, 5], ['new-task', 1]]);
    expect(changed).toEqual(['followups']);
  });
  it('leaves slices untouched when nothing changed', () => {
    const records = { followups: [row(TASK, 'followups', 2)] };
    const { records: next, changed } = mergeSalesRefresh(records, [row(TASK, 'followups', 2)]);
    expect(next.followups).toBe(records.followups);
    expect(changed).toEqual([]);
  });
});
