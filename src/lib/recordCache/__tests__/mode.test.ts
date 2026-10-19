import { describe, it, expect, afterEach, vi } from 'vitest';
import { CACHE_NAMESPACE } from '@/lib/isolation/policy';
import {
  cacheMode, noteVerifyResult, paintDeferredNames, readVerifyMemo, verifyVerdict,
  PAINT_DEFERRED_OVERRIDE_KEY, RECORD_CACHE_VERIFY_KEY,
} from '../mode';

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

describe('verification memo and verdict', () => {
  const DAY = 24 * 60 * 60 * 1000;
  const T = 1_800_000_000_000;
  afterEach(() => { vi.unstubAllGlobals(); });
  const withStorage = () => {
    const local = new Map<string, string>();
    vi.stubGlobal('window', {
      localStorage: { getItem: (k: string) => local.get(k) ?? null, setItem: (k: string, v: string) => void local.set(k, v), removeItem: (k: string) => void local.delete(k) },
    });
    return local;
  };

  it('paints only after a verification has succeeded on this device', () => {
    expect(verifyVerdict({})).toBe('unproven');
    expect(verifyVerdict({ ok: T }, T + 1)).toBe('paint');
  });

  it('a statement timeout stops painting for a day, then the device must prove it again', () => {
    expect(verifyVerdict({ ok: T, slow: T + 10 }, T + 20)).toBe('slow');
    expect(verifyVerdict({ ok: T, slow: T + 10 }, T + 10 + DAY + 1)).toBe('unproven');
    expect(verifyVerdict({ ok: T + 20, slow: T + 10 }, T + 30)).toBe('paint');
  });

  it('a timeout recorded in the same millisecond as a success still stops painting', () => {
    expect(verifyVerdict({ ok: T, slow: T }, T + 1)).toBe('slow');
    expect(verifyVerdict({ ok: T, slow: T }, T + DAY + 1)).toBe('unproven');
  });

  it('a success clears an earlier timeout instead of comparing timestamps', () => {
    withStorage();
    noteVerifyResult('a', 'slow', T);
    expect(noteVerifyResult('a', 'ok', T)).toEqual({ ok: T, fails: 0 });
    expect(verifyVerdict(readVerifyMemo('a'), T + 1)).toBe('paint');
  });

  it('three failed verifications in a row stop painting until one succeeds', () => {
    expect(verifyVerdict({ ok: T, fails: 2 }, T + 1)).toBe('paint');
    expect(verifyVerdict({ ok: T, fails: 3 }, T + 1)).toBe('failing');
  });

  it('records results per person, a success resets the failures, and only a few people are kept', () => {
    withStorage();
    noteVerifyResult('a', 'failed', T);
    noteVerifyResult('a', 'failed', T + 1);
    expect(readVerifyMemo('a')).toEqual({ fails: 2 });
    expect(noteVerifyResult('a', 'ok', T + 2)).toEqual({ ok: T + 2, fails: 0 });
    expect(noteVerifyResult('a', 'slow', T + 3)).toEqual({ ok: T + 2, slow: T + 3, fails: 1 });
    expect(readVerifyMemo('b')).toEqual({});
    for (let i = 0; i < 10; i += 1) noteVerifyResult(`p${i}`, 'ok', T + i);
    expect(readVerifyMemo('a')).toEqual({});
    expect(readVerifyMemo('p9')).toEqual({ ok: T + 9, fails: 0 });
  });

  it('an unreadable memo counts as never verified', () => {
    const local = withStorage();
    local.set(CACHE_NAMESPACE + RECORD_CACHE_VERIFY_KEY, '{not json');
    expect(readVerifyMemo('a')).toEqual({});
  });
});
