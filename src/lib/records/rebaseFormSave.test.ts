import { describe, expect, it } from 'vitest';
import { rebaseFormSave, sameValue } from './rebaseFormSave';

describe('rebaseFormSave', () => {
  const opened = { call_result: null, notes: 'old', followup_status: 'open' };

  it('keeps server stamps written while the form was open (the call tap and Maqsam link)', () => {
    const edited = { ...opened, call_result: 'interested', followup_status: 'completed' };
    const server = { ...opened, call_started_at: '2026-10-12T10:00:00Z', call_log_ids: ['a'], completed_by_call_id: 'c1' };
    expect(rebaseFormSave(opened, edited, server)).toEqual({ ok: true, data: { ...server, call_result: 'interested', followup_status: 'completed' } });
  });

  it('refuses when the server changed a field the user also changed', () => {
    const result = rebaseFormSave(opened, { ...opened, notes: 'mine' }, { ...opened, notes: 'theirs' });
    expect(result).toEqual({ ok: false, fields: ['notes'] });
  });

  it('accepts when both sides set the same value', () => {
    expect(rebaseFormSave(opened, { ...opened, notes: 'same' }, { ...opened, notes: 'same' }).ok).toBe(true);
  });

  it('removes a field the user cleared out of the data', () => {
    const { notes: _removed, ...edited } = opened;
    const result = rebaseFormSave(opened, edited, { ...opened, extra: 1 });
    expect(result).toEqual({ ok: true, data: { call_result: null, followup_status: 'open', extra: 1 } });
  });

  it('sends the server copy unchanged when nothing was edited', () => {
    const server = { ...opened, last_call_at: 'x' };
    expect(rebaseFormSave(opened, { ...opened }, server)).toEqual({ ok: true, data: server });
  });

  it('compares nested values by content, not identity or key order', () => {
    expect(sameValue({ a: [1, { b: 2, c: 3 }] }, { a: [1, { c: 3, b: 2 }] })).toBe(true);
    expect(sameValue(undefined, null)).toBe(true);
    expect(sameValue([1], { 0: 1 })).toBe(false);
    const baseline = { tags: ['a'] };
    expect(rebaseFormSave(baseline, { tags: ['a'] }, { tags: ['a', 'b'] })).toEqual({ ok: true, data: { tags: ['a', 'b'] } });
  });
});
