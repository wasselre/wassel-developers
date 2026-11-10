import { describe, expect, it } from 'vitest';
import { isServerRefusal, rowsAfterUnsavedWrite } from './appStore';
import type { AppRecord } from '@/types';

// A record save the database refuses is shown with its reason and never queued as if offline;
// a version conflict, the storm stop and connection or server failures keep their own handling.
describe('record save refusals', () => {
  it('treats the database saying no as a refusal', () => {
    for (const code of ['WS403', 'WS404', 'WS422', '42501', '23505', '23514', '22P02', 'P0001']) {
      expect(isServerRefusal({ code }), code).toBe(true);
    }
  });

  it('keeps conflicts, the storm stop and connection failures out of it', () => {
    for (const code of ['WS409', 'WS429', '40001', 'PGRST000', 'PGRST001', '08006', '57014', '53300', '', null, undefined]) {
      expect(isServerRefusal({ code }), String(code)).toBe(false);
    }
    expect(isServerRefusal(null)).toBe(false);
  });
});

// A save that changed nothing on the server leaves no trace in the lists.
describe('rows after an unsaved write', () => {
  const row = (id: string, title: string): AppRecord => ({ id, model_id: 'm', data: { title }, created_at: '', updated_at: '' });
  const other = row('b', 'other');

  it('puts an edited row back as it was', () => {
    const before = row('a', 'before');
    const written = row('a', 'refused');
    expect(rowsAfterUnsavedWrite([written, other], written, before)).toEqual([before, other]);
  });

  it('removes a refused new row', () => {
    const written = row('a', 'new');
    expect(rowsAfterUnsavedWrite([other, written], written, undefined)).toEqual([other]);
  });

  it('never undoes a later change of the same row', () => {
    const written = row('a', 'refused');
    const later = row('a', 'later');
    expect(rowsAfterUnsavedWrite([later, other], written, row('a', 'before'))).toBeNull();
    expect(rowsAfterUnsavedWrite([other], written, undefined)).toBeNull();
  });
});
