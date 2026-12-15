import { describe, expect, it } from 'vitest';
import { rentWords, saleWords, type UnitParts } from './unitParts';

const base = (sale: Partial<UnitParts['sale']> = {}, rent: Partial<UnitParts['rent']> = {}, blocked = false) => ({
  sale: { state: 'available', closed_by: null, paused: false, with_tenant: false, price: null, legacy_status: 'available', ...sale },
  rent: { state: 'available', closed_by: null, paused: false, until: null, from: null, lease_id: null, asking_rent: null, ...rent },
  hold: { blocked },
}) as unknown as UnitParts;

describe('saleWords', () => {
  it('reads a unit under a price offer as the inventory list does', () => {
    expect(saleWords(base({ state: 'under_offer', legacy_status: 'under_offer' }), 'ar')).toEqual({ text: 'عليها عرض سعر', tone: 'sand' });
    expect(saleWords(base({ state: 'under_offer' }), 'en').text).toBe('Price offer sent');
  });

  it('reads both offers of a blocked unit as waiting for the block, never available', () => {
    const p = base({ paused: true, legacy_status: 'blocked' }, { paused: true }, true);
    expect(saleWords(p, 'ar').text).toBe('تنتظر فك الإيقاف');
    expect(rentWords(p, 'ar').text).toBe('تنتظر فك الإيقاف');
    expect(saleWords(base({ paused: true }), 'ar').text).toBe('موقوفة');
  });
});
