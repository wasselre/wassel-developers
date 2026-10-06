import { describe, expect, it } from 'vitest';
import { componentCountError, componentsWithCounts, validComponentCounts } from './unitComponentCounts';

describe('unit component quantities', () => {
  const allowed = ['مطبخ','درج','مغاسل'];
  it('keeps uncounted presence and adds counted components without duplicates', () => {
    expect(componentsWithCounts(['مطبخ'], [{ component:'مغاسل',quantity:2 },{component:'درج',quantity:1}]))
      .toEqual(['مطبخ','مغاسل','درج']);
    expect(componentsWithCounts(['درج'], [{component:'درج',quantity:1}])).toEqual(['درج']);
  });
  it('leaves unknown quantities absent and supports an existing presence-only unit', () => {
    expect(componentCountError(undefined, allowed, false)).toBeNull();
    expect(componentCountError([], allowed, false)).toBeNull();
    expect(validComponentCounts(undefined)).toEqual([]);
    expect(componentsWithCounts(['مطبخ'], undefined)).toEqual(['مطبخ']);
  });
  it('refuses zero, negative, fractional, text, unsafe and missing quantities', () => {
    for (const quantity of [0,-1,1.5,'2',NaN,Infinity,Number.MAX_SAFE_INTEGER+1,undefined]) {
      expect(componentCountError([{component:'درج',quantity}], allowed, false)).toContain('positive whole number');
      expect(validComponentCounts([{component:'درج',quantity}])).toEqual([]);
    }
  });
  it('refuses malformed rows, unknown components and duplicate counting', () => {
    for (const value of [{},[null],[{}],[{component:'unknown',quantity:2}]]) expect(componentCountError(value,allowed,false)).not.toBeNull();
    expect(componentCountError([{component:'درج',quantity:1},{component:'درج',quantity:1}],allowed,false)).toContain('one quantity row');
    expect(componentCountError([{component:'درج',quantity:1}],allowed,true)).toBeNull();
  });
});
