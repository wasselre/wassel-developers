import { describe, expect, it } from 'vitest';
import { requestFailureText, saveResultFailure, typedNumber } from './tabParts';

describe('client tabs parts', () => {
  it('reads typed numbers with Arabic-Indic digits, «٫» and separators (lesson 5)', () => {
    expect(typedNumber('١٬٥٠٠٬٠٠٠')).toBe(1_500_000);
    expect(typedNumber('1,250,000')).toBe(1_250_000);
    expect(typedNumber('١٢٫٥')).toBe(12.5);
    expect(typedNumber('')).toBeNull();
    expect(typedNumber('abc')).toBeNull();
  });

  it('never calls a refusal a connection failure (lesson 3)', () => {
    const refused = requestFailureText(new Error('not_allowed: sample'), true);
    expect(refused).toContain('رفض الخادم');
    expect(refused).not.toContain('الاتصال');
    expect(requestFailureText(new TypeError('Failed to fetch'), true)).toContain('تعذّر الاتصال');
    expect(requestFailureText(new Error('stale_version: x'), false, 'save', { stale_version: ['تغير', 'Someone changed it first.'] })).toBe('Someone changed it first.');
    expect(requestFailureText(new Error('boom'), false, 'load')).toContain('refused to read');
  });

  it('words a refused option save without raw text (W5)', () => {
    expect(saveResultFailure({ status: 'error', reason: 'option not found' }, false)).toBe('The system refused the save, so nothing was saved.');
  });
});
