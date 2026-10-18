import { describe, expect, it } from 'vitest';
import { marketingErrorText } from './errors';

describe('marketingErrorText', () => {
  it('translates a code and keeps the detail that names the post', () => {
    const e = new Error('MARKETING:PLACEMENT_NOT_IN_CAMPAIGN instagram_story · 2026-11-03 #2');
    expect(marketingErrorText(e, false)).toBe('A platform the campaign does not allow. (instagram_story · 2026-11-03 #2)');
    expect(marketingErrorText(e, true)).toBe('منصة لا تسمح بها الحملة. (instagram_story · 2026-11-03 #2)');
  });
  it('drops the separator when the detail is only a place', () => {
    expect(marketingErrorText(new Error('MARKETING:PLACEMENTS_REQUIRED · 2026-11-01 #1'), false))
      .toBe('A post has no platforms — choose at least one. (2026-11-01 #1)');
    expect(marketingErrorText('MARKETING:CAMPAIGN_REQUIRED', false)).toBe('Paid content needs a campaign — choose one.');
  });
  it('shows unknown messages as they came', () => {
    expect(marketingErrorText(new Error('MARKETING:SOMETHING_NEW x'), false)).toBe('MARKETING:SOMETHING_NEW x');
    expect(marketingErrorText(new Error('Failed to fetch'), true)).toBe('Failed to fetch');
  });
});
