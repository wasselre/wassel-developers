import { describe, expect, it } from 'vitest';
import { isServerRefusal } from './appStore';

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
