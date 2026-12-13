import { describe, expect, it } from 'vitest';
import { googleReasonText, googleRefusedRowText } from './errors';

describe('Google’s refusal in words a person understands', () => {
  it('says a budget below the minimum plainly, with or without Google’s own words', () => {
    for (const reason of ['BUDGET_BELOW_MINIMUM', 'BUDGET_BELOW_MINIMUM: Too low.']) {
      expect(googleRefusedRowText(`${reason}${reason.includes(':') ? '' : ':'}`, false)).toBe('The budget is below Google’s minimum. Raise it and try again.');
    }
    expect(googleRefusedRowText('BUDGET_BELOW_MINIMUM: Too low.', true)).toBe('الميزانية أقل من الحد الأدنى لدى Google. ارفعها ثم أعد المحاولة.');
  });

  it('puts a plain sentence before a code that comes alone, and keeps the code for support', () => {
    expect(googleReasonText('SOME_NEW_ERROR', false)).toBe('Google didn’t accept this campaign. Check its budget, dates and ad text. (SOME_NEW_ERROR)');
    expect(googleReasonText('SOME_NEW_ERROR', true)).toContain('لم تقبل Google هذه الحملة.');
  });

  it('keeps Google’s own sentence when there is one', () => {
    expect(googleReasonText('SOME_NEW_ERROR: The thing is wrong.', false)).toBe('Google’s reason: SOME_NEW_ERROR: The thing is wrong.');
  });
});
