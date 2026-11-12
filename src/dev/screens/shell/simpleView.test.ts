import { describe, expect, it } from 'vitest';
import { hiddenBySimpleViewKey } from '@/pages/Sales/SalesWorkspace';

describe('Sales simple view (UI-SI-11)', () => {
  const full = { 'work-queue': true, clients: true, overview: true, settings: false };
  const simple = { 'work-queue': true, clients: false, overview: false, settings: false };

  it('names a section the simple view hides from someone who may open it, so the page says so instead of redirecting', () => {
    expect(hiddenBySimpleViewKey('overview', true, simple, full)).toBe('overview');
    expect(hiddenBySimpleViewKey('clients', true, simple, full)).toBe('clients');
  });

  it('redirects as before when the person may not open the section at all, or the full view is on', () => {
    expect(hiddenBySimpleViewKey('settings', true, simple, full)).toBeNull();
    expect(hiddenBySimpleViewKey('overview', false, full, full)).toBeNull();
    expect(hiddenBySimpleViewKey('work-queue', true, simple, full)).toBeNull();
    expect(hiddenBySimpleViewKey(undefined, true, simple, full)).toBeNull();
  });
});
