import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { CLIENT_STAGE_VALUES } from '@/lib/salesProcess/arabicEnums.generated';
import { StageBar, stageFromClientStage } from './StageBar';

vi.mock('@/stores/appStore', () => ({
  useAppStore: (selector: (state: { language: string }) => unknown) => selector({ language: 'ar' }),
}));

describe('stageFromClientStage', () => {
  it('maps every stored client stage to a step or a labelled chip', () => {
    for (const value of CLIENT_STAGE_VALUES) {
      const view = stageFromClientStage(value);
      if (view.kind === 'chip') expect(view.label).toBe(value);
      else expect(['new', 'interested', 'appointment', 'visit', 'booking']).toContain(view.step);
      const english = stageFromClientStage(value, 'en');
      if (english.kind === 'chip') expect(english.label).toMatch(/^[A-Z]/);
    }
  });

  it('puts the active stages on the five steps', () => {
    expect(stageFromClientStage('جديد')).toEqual({ kind: 'step', step: 'new' });
    expect(stageFromClientStage('الاتصال لحجز موعد')).toEqual({ kind: 'step', step: 'interested' });
    expect(stageFromClientStage('موعد زيارة')).toEqual({ kind: 'step', step: 'appointment' });
    expect(stageFromClientStage('متابعة بعد الزيارة')).toEqual({ kind: 'step', step: 'visit' });
    expect(stageFromClientStage('عرض سعر')).toEqual({ kind: 'step', step: 'visit' });
    expect(stageFromClientStage('طلب حجز')).toEqual({ kind: 'step', step: 'booking' });
  });

  it('keeps green for a won close only; transfer and financing are sand', () => {
    expect(stageFromClientStage('الإفراغ')).toMatchObject({ kind: 'chip', tone: 'sand' });
    expect(stageFromClientStage('transfer')).toMatchObject({ kind: 'chip', tone: 'sand' });
    expect(stageFromClientStage('تمويل')).toMatchObject({ kind: 'chip', tone: 'sand' });
    expect(stageFromClientStage('مغلق ناجح')).toMatchObject({ kind: 'chip', tone: 'success' });
    expect(stageFromClientStage('خاسر')).toMatchObject({ kind: 'chip', tone: 'quiet' });
  });

  it('shows anything unknown as a quiet chip with its own text', () => {
    expect(stageFromClientStage('مرحلة جديدة')).toEqual({ kind: 'chip', tone: 'quiet', label: 'مرحلة جديدة' });
    const html = renderToStaticMarkup(<StageBar stage="مرحلة جديدة" />);
    expect(html).toContain('مرحلة جديدة');
    expect(html).toContain('standard-status-chip--quiet');
  });

  it('accepts the stored value directly', () => {
    const html = renderToStaticMarkup(<StageBar stage="موعد زيارة" />);
    expect(html).toContain('aria-current="step"');
    expect(html.match(/<li/g)).toHaveLength(5);
  });
});
