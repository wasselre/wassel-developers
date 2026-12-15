import { describe, expect, it } from 'vitest';
import type { ApprovalRequest } from '@/lib/marketingPlans';
import { decisionNote, requestWords } from './Approvals';

const base = { id: 'r', subject: 'spend', title: 'حملة يقترحها الوكيل: نخيل', summary: 'ميزانية 60,000 ريال', scope: ['ميتا: 22,800 ريال'], excludes: [], reason: 'لبيع ما تبقى' } as unknown as ApprovalRequest;

describe('a request in the screen\'s language', () => {
  it('shows the English wording on the English screen when the request has it', () => {
    const r = { ...base, title_en: 'Campaign proposed by the agent: Nakheel', summary_en: 'A budget of SAR 60,000', scope_en: ['Meta: SAR 22,800'], reason_en: 'To sell what is left' } as ApprovalRequest;
    expect(requestWords(r, false)).toEqual({ title: 'Campaign proposed by the agent: Nakheel', summary: 'A budget of SAR 60,000', scope: ['Meta: SAR 22,800'], excludes: [], reason: 'To sell what is left' });
    expect(requestWords(r, true).reason).toBe('لبيع ما تبقى');
    expect(requestWords(r, true).title).toBe('حملة يقترحها الوكيل: نخيل');
    expect(requestWords(r, true).scope).toEqual(['ميتا: 22,800 ريال']);
  });
  it('keeps the Arabic where a request has no English, or an empty one', () => {
    expect(requestWords(base, false)).toEqual({ title: base.title, summary: base.summary, scope: base.scope, excludes: [], reason: 'لبيع ما تبقى' });
    const blank = { ...base, title_en: '  ', summary_en: null, scope_en: [] } as ApprovalRequest;
    expect(requestWords(blank, false).title).toBe(base.title);
    expect(requestWords(blank, false).scope).toEqual(base.scope);
  });
});

describe('a closed request\'s note', () => {
  it('says the system\'s own notes in the screen\'s language', () => {
    expect(decisionNote('replaced', false)).toBe('Replaced by a newer request');
    expect(decisionNote('replaced', true)).toBe('حلّ محلّه طلب أحدث');
    expect(decisionNote('plan changed', false)).toBe('The plan changed after it was sent');
    expect(decisionNote('plan changed', true)).toBe('تغيّرت الخطة بعد إرسالها');
  });
  it('keeps a person\'s note as written, and has nothing for an empty one', () => {
    expect(decisionNote('الميزانية أعلى من المتفق', false)).toBe('الميزانية أعلى من المتفق');
    expect(decisionNote('  ', true)).toBeNull();
    expect(decisionNote(null, true)).toBeNull();
  });
});
