import { describe, expect, it, vi } from 'vitest';
import { dealMoneyError } from './errors';

describe('a refusal about a deal’s money', () => {
  it('says the coded ones and the reservation’s older sentences in words', () => {
    expect(dealMoneyError(new Error('move_spent: something'), true)).not.toMatch(/move_spent|something/);
    expect(dealMoneyError(new Error('Write why the reservation is cancelled'), true)).toBe('اكتب سبب إلغاء الحجز.');
    expect(dealMoneyError(new Error('Write why the reservation is cancelled'), false)).toBe('Write why the reservation is cancelled');
  });
  it('never shows the server’s own text', () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(dealMoneyError(new Error('SIMULATED private refusal 42501'), false)).toBe('You do not have permission to complete this action.');
    for (const raw of ['duplicate key value violates unique constraint "x"', 'brand_new_code: some detail']) for (const isAr of [true, false]) {
      const said = dealMoneyError(new Error(raw), isAr);
      expect(said).not.toContain('constraint'); expect(said).not.toContain('detail'); expect(said).toMatch(isAr ? /لم يُحفظ شيء/ : /nothing was saved/);
    }
    quiet.mockRestore();
  });
});
