import { describe, expect, it } from 'vitest';
import { applyTagRules, matchesTagRules, tagRulesActive } from './tagRules';

const BANK = 'بنك الأرقام', FOLLOW = 'متابعة المبيعات', ZOHO = 'زوهو';

describe('broadcast tag rules', () => {
  it('has this tag but not that one', () => {
    const r = { has: [BANK], not: [FOLLOW], only: false };
    expect(matchesTagRules([BANK], r)).toBe(true);
    expect(matchesTagRules([BANK, ZOHO], r)).toBe(true);
    expect(matchesTagRules([BANK, FOLLOW], r)).toBe(false);
    expect(matchesTagRules([ZOHO], r)).toBe(false);
  });
  it('only this tag and nothing else', () => {
    const r = { has: [BANK], not: [], only: true };
    expect(matchesTagRules([BANK], r)).toBe(true);
    expect(matchesTagRules([BANK, ZOHO], r)).toBe(false);
    expect(matchesTagRules([], r)).toBe(false);
  });
  it('applies to a list of clients and leaves it alone without rules', () => {
    const tags = new Map([['a', [BANK]], ['b', [BANK, FOLLOW]], ['c', []]]);
    expect(applyTagRules(['a', 'b', 'c'], tags, { has: [BANK], not: [FOLLOW], only: false })).toEqual(['a']);
    expect(applyTagRules(['a', 'b', 'c'], tags, { has: [], not: [], only: true })).toEqual(['a', 'b', 'c']);
    expect(tagRulesActive({ has: [], not: [], only: true })).toBe(false);
  });
});
