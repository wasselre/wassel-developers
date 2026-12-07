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
    expect(stageFromClientStage('الاتصال لحجز موعد')).toEqual({ kind: 'step', step: 'interested', caption: 'الاتصال لحجز موعد' });
    expect(stageFromClientStage('موعد زيارة')).toEqual({ kind: 'step', step: 'appointment', caption: 'موعد زيارة' });
    expect(stageFromClientStage('متابعة بعد الزيارة')).toEqual({ kind: 'step', step: 'visit', caption: 'متابعة بعد الزيارة' });
    expect(stageFromClientStage('عرض سعر')).toEqual({ kind: 'step', step: 'visit', caption: 'عرض سعر' });
    expect(stageFromClientStage('طلب حجز')).toEqual({ kind: 'step', step: 'booking', caption: 'طلب حجز' });
    expect(stageFromClientStage('حجز')).toEqual({ kind: 'step', step: 'booking' });
    expect(stageFromClientStage('زيارة')).toEqual({ kind: 'step', step: 'visit' });
    expect(stageFromClientStage('طلب حجز', 'en')).toEqual({ kind: 'step', step: 'booking', caption: 'Booking request' });
  });

  it('shows the stored stage under the current step when it is more specific (BW-12)', () => {
    const booking = renderToStaticMarkup(<StageBar stage="طلب حجز" />);
    expect(booking).toMatch(/aria-current="step">.*حجز<\/span><span class="standard-stage-bar__caption">طلب حجز<\/span>/);
    expect(booking.match(/standard-stage-bar__caption/g)).toHaveLength(1);
    expect(renderToStaticMarkup(<StageBar stage="عرض سعر" />)).toMatch(/زيارة<\/span><span class="standard-stage-bar__caption">عرض سعر</);
    expect(renderToStaticMarkup(<StageBar stage="حجز" />)).not.toContain('standard-stage-bar__caption');
  });

  it('shows an unanswered request as a sand chip, not a dead lead', () => {
    expect(stageFromClientStage('طلب غير مجاب')).toMatchObject({ kind: 'chip', tone: 'sand' });
    expect(renderToStaticMarkup(<StageBar stage="طلب غير مجاب" />)).toContain('standard-status-chip--sand');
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

describe('StageStrip', () => {
  it('shows every stage, ticks the done ones, frames the current one and keeps the waiting reason', async () => {
    const { StageStrip } = await import('./StageBar');
    const html = renderToStaticMarkup(<StageStrip label="Lease stages" current={1} steps={[
      { key: 'a', name: 'Draft', status: 'Version 1 approved' },
      { key: 'b', name: 'Approved', action: <button type="button">Start the lease</button> },
      { key: 'c', name: 'Active', waiting: 'Waits for the lease to start.' },
    ]} />);
    expect(html.match(/standard-stage-strip__step /g)).toHaveLength(3);
    expect(html).toContain('standard-stage-strip__step--done');
    expect(html).toMatch(/standard-stage-strip__step--current" aria-current="step"/);
    expect(html).toContain('✓');
    expect(html).toContain('Waits for the lease to start.');
    expect(html).toContain('Start the lease');
    expect(html).toContain('aria-label="Lease stages"');
    expect(html).not.toContain('standard-stage-strip-frame--compact');
  });

  it('as one compact box (P13.S4.6) still draws every stage, the action of each state and the waiting reason', async () => {
    const { StageStrip } = await import('./StageBar');
    const html = renderToStaticMarkup(<StageStrip compact label="Lease stages" current={1} steps={[
      { key: 'a', name: 'Draft', action: <button type="button">Check the earlier action</button> },
      { key: 'b', name: 'Approved', action: <button type="button">Start the lease</button> },
      { key: 'c', name: 'Active', action: <button type="button" disabled>Record move-in</button>, waiting: 'Waits for the lease to start.' },
    ]} />);
    expect(html).toContain('standard-stage-strip-frame standard-stage-strip-frame--compact');
    expect(html.match(/standard-stage-strip__step /g)).toHaveLength(3);
    // A done stage's lost-command check, the current action and a later, greyed action are all drawn.
    for (const action of ['Check the earlier action', 'Start the lease', 'Record move-in']) expect(html).toContain(action);
    expect(html).toContain('<p class="standard-stage-strip__waiting">Waits for the lease to start.</p>');
    expect(html).toMatch(/standard-stage-strip__step--current" aria-current="step"/);
  });
});
