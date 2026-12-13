import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/stores/appStore', async () => (await import('./planTestUtils')).appStoreModule);
vi.mock('@/components/ui/standard/SearchPicker', async () => (await import('./planTestUtils')).searchModule);
vi.mock('@/components/ui/standard/Overlay', async () => (await import('./planTestUtils')).overlayModule);
vi.mock('@/components/ui/ConfirmModal', async () => (await import('./planTestUtils')).confirmModule);

import AddPackDialog, { proratedCharge } from './AddPackDialog';
import { button, click, renderPlan, resetPlanTestEnvironment, testEnvironment, text } from './planTestUtils';

const pack = { item: 'storage_pack_50', label_ar: 'حزمة التخزين', label_en: 'Storage pack', price_sar: 100, self_serve: true };
beforeEach(resetPlanTestEnvironment);

describe('Storage pack charge confirmation', () => {
  it('shows the prorated charge, monthly price and period-end cancellation before adding', async () => {
    const now = new Date('2026-11-11T09:00:00Z');
    const onConfirm = vi.fn();
    const renderer = await renderPlan(<AddPackDialog pack={pack} busy={false} onClose={vi.fn()} onConfirm={onConfirm} now={now} />);
    expect(proratedCharge(100, now)).toBe(66.6667);
    expect(text(renderer)).toContain('Monthly price:');
    expect(text(renderer)).toContain('100.00 SAR');
    expect(text(renderer)).toContain('Charged today for the rest of this month:');
    expect(text(renderer)).toContain('66.67 SAR');
    expect(text(renderer)).toContain('Cancelling takes effect at the end of the paid period.');
    expect(onConfirm).not.toHaveBeenCalled();
    await click(button(renderer, 'Add and charge 66.67 SAR'));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('says an unset price charges nothing now', async () => {
    testEnvironment.language = 'ar';
    const renderer = await renderPlan(<AddPackDialog pack={{ ...pack, price_sar: null }} busy={false} onClose={vi.fn()} onConfirm={vi.fn()} />);
    expect(text(renderer)).toContain('السعر يحدد لاحقاً، لن يُخصم شيء الآن.');
    expect(text(renderer)).toContain('إضافة الحزمة، لن يُخصم شيء الآن');
    expect(text(renderer)).toContain('يسري الإلغاء في نهاية الفترة المدفوعة.');
  });
});
