import { describe, expect, it } from 'vitest';
import { EngagementError } from './api';
import { hideOffReason, listTime, reasonText, replyOffReason, unsupported, whenText } from './words';

describe('engagement words', () => {
  it('gives every refusal a plain reason with what to do, and a safe fallback', () => {
    expect(reasonText(new EngagementError('x', 'outside_window', 422), 'ar')).toContain('24 ساعة');
    expect(reasonText(new EngagementError('x', 'ai_budget_cap', 402), 'en')).toContain('AI limit');
    expect(reasonText(new Error('boom'), 'ar')).toContain('لم يتغير شيء');
    expect(reasonText(new EngagementError('x', 'forbidden', 403), 'en')).toContain('Ask a Marketing workspace administrator');
  });

  it('says why a platform cannot reply or hide: the platform does not offer it, or it is not switched on', () => {
    expect(unsupported('snapchat', 'reply')).toBe(true);
    expect(replyOffReason('snapchat', 'comment', 'en')).toContain('does not let other apps');
    expect(replyOffReason('instagram', 'comment', 'en')).toContain('not switched on');
    expect(hideOffReason('facebook', 'ar')).toContain('لم يُفعَّل');
  });

  it('writes times in the standard formats and never shows an invalid date', () => {
    const now = new Date('2026-12-15T12:00:00Z');
    expect(whenText(null, 'ar', now)).toBe('');
    expect(listTime('not a date', 'en', now)).toBe('');
    expect(whenText('2026-12-15T09:00:00Z', 'en', now)).not.toBe('');
  });
});
