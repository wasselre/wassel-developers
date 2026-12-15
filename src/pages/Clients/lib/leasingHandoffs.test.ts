import { describe, expect, it } from 'vitest';
import { leasingHandoffMoments } from './leasingHandoffs';

describe('leasingHandoffMoments', () => {
  it('says «حُوّل لفريق التأجير» with who, when and the note', () => {
    const [m] = leasingHandoffMoments([{ id: 7, at: '2026-12-15T08:00:00Z', by: 'u1', source: 'client', note: 'شقة قرب المترو', reused: false }], 'ar');
    expect(m).toEqual({ key: 'leasing-7', at: '2026-12-15T08:00:00Z', by: 'u1', title: 'حُوّل لفريق التأجير', line: 'الملاحظة: شقة قرب المترو' });
  });
  it('a repeat says it went to the open request; no note, no empty line', () => {
    const [m] = leasingHandoffMoments([{ id: 8, at: '2026-12-15T09:00:00Z', by: null, source: 'chat', note: null, reused: true }], 'en');
    expect(m.title).toBe('Sent to the leasing team');
    expect(m.line).toBe('From the chat · Added to the request already open with the leasing team');
    expect(leasingHandoffMoments([{ id: 9, at: 'x', by: null, source: 'client', note: null, reused: false }], 'ar')[0].line).toBeNull();
    expect(leasingHandoffMoments([{ id: 10, at: 'x', by: null, source: 'assistant', note: null, reused: false }], 'ar')[0].line).toBe('حوّله مساعد واتساب');
    expect(leasingHandoffMoments([{ id: 11, at: 'x', by: null, source: 'other', note: null, reused: false }], 'ar')[0].line).toBeNull();
  });
});
