import { describe, it, expect, afterEach, vi } from 'vitest';
import { CACHE_NAMESPACE } from '@/lib/isolation/policy';
import { cacheMode, paintDeferredNames, PAINT_DEFERRED_OVERRIDE_KEY } from '../mode';

describe('paintDeferredNames', () => {
  const defaults = new Set(['client_property_options']);
  // The switches live in this app's namespaced localStorage (isolation/storage.ts).
  const withOverride = (value: string | null) => {
    vi.stubGlobal('window', {
      localStorage: { getItem: (k: string) => (k === CACHE_NAMESPACE + PAINT_DEFERRED_OVERRIDE_KEY ? value : null) },
    });
  };
  afterEach(() => { vi.unstubAllGlobals(); });

  it('uses the defaults without a device override', () => {
    withOverride(null);
    expect(paintDeferredNames(defaults)).toBe(defaults);
  });

  it('replaces the defaults with the override list', () => {
    withOverride(' phone_calls, client_property_options ,');
    expect([...paintDeferredNames(defaults)]).toEqual(['phone_calls', 'client_property_options']);
  });

  it('an empty override defers nothing (every model read before the paint, as before)', () => {
    withOverride('');
    expect(paintDeferredNames(defaults).size).toBe(0);
  });

  it('a key without the namespace is not this app\'s switch', () => {
    vi.stubGlobal('window', { localStorage: { getItem: (k: string) => (k === PAINT_DEFERRED_OVERRIDE_KEY ? '' : null) } });
    expect(paintDeferredNames(defaults)).toBe(defaults);
  });
});

describe('cacheMode', () => {
  it.each([
    ['0', '1', 'off'],
    ['0', null, 'off'],
    ['1', null, 'forced'],
    ['1', '0', 'forced'],
    [null, '1', 'candidate'],
    [null, '0', 'probe'],
    [null, null, 'probe'],
    ['yes', '1', 'candidate'],
  ] as const)('override %s, remembered flag %s → %s', (override, memo, expected) => {
    expect(cacheMode(override, memo)).toBe(expected);
  });
});
