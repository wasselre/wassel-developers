import { describe, expect, it } from 'vitest';
import { countRecordsWithFieldData } from './fieldDataImpact';
import type { AppRecord } from '@/types';

const rec = (id: string, data: Record<string, unknown>) => ({ id, model_id: 'm', data, created_at: '', updated_at: '' }) as AppRecord;

describe('countRecordsWithFieldData', () => {
  const records = { m: [rec('a', { notes: [{ id: 'n', text: 't' }] }), rec('b', { notes: [] }), rec('c', { client_name: 'never opened' })] };

  it('counts rows that hold a value', () => {
    expect(countRecordsWithFieldData('m', 'notes', records)).toBe(1);
  });

  it('counts a display-only key that was never read as "may hold data", so the Builder still warns', () => {
    expect(countRecordsWithFieldData('m', 'notes', records, 'clients')).toBe(2);
    expect(countRecordsWithFieldData('m', 'notes', records, 'units')).toBe(1);
  });
});
