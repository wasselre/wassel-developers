import { describe, expect, it, vi } from 'vitest';
import { adFeeLabel, feePctText, readCurrentAdsFeePct, spendFeeDisplay } from './fee';

describe('Wassel’s ad fee on the spend screens', () => {
  it('reads no fee while the fee switch is off, without calling the server', async () => {
    const read = vi.fn(async () => ({ fee_pct: 30 }));
    await expect(readCurrentAdsFeePct({ on: () => false, read })).resolves.toBe(0);
    expect(read).not.toHaveBeenCalled();
  });

  it('reads the server’s fee while the switch is on, and null when it cannot', async () => {
    await expect(readCurrentAdsFeePct({ on: () => true, read: async () => ({ fee_pct: 12.5 }) })).resolves.toBe(12.5);
    await expect(readCurrentAdsFeePct({ on: () => true, read: async () => { throw new Error('denied'); } })).resolves.toBeNull();
    await expect(readCurrentAdsFeePct({ on: () => true, read: async () => ({ fee_pct: Number.NaN }) })).resolves.toBeNull();
  });

  it('gives up on a slow read and reports the fee as unread', async () => {
    vi.useFakeTimers();
    try {
      const pending = readCurrentAdsFeePct({ on: () => true, read: () => new Promise(() => {}) });
      await vi.advanceTimersByTimeAsync(5_000);
      await expect(pending).resolves.toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it('this deployment’s fee switch is off, so the default reads no fee', async () => {
    await expect(readCurrentAdsFeePct()).resolves.toBe(0);
  });

  it('hides the fee when it is off or unknown and nothing was charged', () => {
    expect(spendFeeDisplay(0, [{ platform_spend: 100, fee: 0 }])).toEqual({ show: false, pct: null });
    expect(spendFeeDisplay(null, [])).toEqual({ show: false, pct: null });
    expect(spendFeeDisplay(undefined, [{ platform_spend: '5', fee: '0' }])).toEqual({ show: false, pct: null });
  });

  it('names the fee setting when it is on and the rows match it', () => {
    expect(spendFeeDisplay(15, [])).toEqual({ show: true, pct: 15 });
    expect(spendFeeDisplay(15, [{ platform_spend: '200.00', fee: '30.00' }, { platform_spend: 0.05, fee: 0.02 }])).toEqual({ show: true, pct: 15 });
  });

  it('keeps charged rows visible without naming a rate they were not charged at', () => {
    expect(spendFeeDisplay(0, [{ platform_spend: 100, fee: 30 }])).toEqual({ show: true, pct: null });
    expect(spendFeeDisplay(20, [{ platform_spend: 100, fee: 30 }])).toEqual({ show: true, pct: null });
  });

  it('does not name the rate over spend that carried no fee', () => {
    expect(spendFeeDisplay(30, [{ platform_spend: 100, fee: 30 }, { platform_spend: 50, fee: 0 }])).toEqual({ show: true, pct: null });
    expect(spendFeeDisplay(30, [{ platform_spend: 100, fee: 30 }, { platform_spend: 5, fee: 0 }])).toEqual({ show: true, pct: 30 });
  });

  it('writes the label and percentage with Latin digits', () => {
    expect(adFeeLabel(12.5, true)).toBe('رسوم خدمة الإعلانات من وصل (12.5%)');
    expect(adFeeLabel(30, false)).toBe('Wassel advertising service fee (30%)');
    expect(adFeeLabel(null, false)).toBe('Wassel advertising service fee');
    expect(feePctText(7.25)).toBe('7.25');
  });
});
