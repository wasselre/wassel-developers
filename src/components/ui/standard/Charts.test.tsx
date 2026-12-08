import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { BarList, ColumnChart, LineChart, StackedBar, chartScaleTop } from './Charts';

const language = { value: 'ar' };
vi.mock('@/stores/appStore', () => ({
  useAppStore: (selector: (state: { language: string }) => unknown) => selector({ language: language.value }),
}));

const months = [{ key: '2026-10', label: 'أكتوبر' }, { key: '2026-11', label: 'نوفمبر' }, { key: '2026-12', label: 'ديسمبر', fullLabel: 'ديسمبر 2026' }];

describe('the shared chart set', () => {
  it('rounds the scale up to 1, 2, 2.5 or 5 times a power of ten', () => {
    expect(chartScaleTop(0)).toBe(1);
    expect(chartScaleTop(7)).toBe(10);
    expect(chartScaleTop(180)).toBe(200);
    expect(chartScaleTop(240)).toBe(250);
    expect(chartScaleTop(603664)).toBe(1000000);
    expect(chartScaleTop(Number.NaN)).toBe(1);
  });

  it('a column chart is a named figure with its numbers in a hidden table, and stacks series by their share of the top', () => {
    const html = renderToStaticMarkup(<ColumnChart label="المحصّل (ريال)" categories={months}
      series={[{ key: 'paid', label: 'محصّل', tone: 'success' }, { key: 'open', label: 'غير محصّل', tone: 'sand' }]}
      values={{ '2026-10': { paid: 60, open: 20 }, '2026-11': { paid: 100 }, '2026-12': { paid: 0, open: 0 } }} />);
    expect(html).toContain('aria-label="المحصّل (ريال)"');
    expect(html).toContain('dir="rtl"');
    expect(html).toContain('class="standard-visually-hidden"><table>');
    expect(html).toContain('<th scope="row">ديسمبر 2026</th>');
    expect(html).toContain('height:60%');
    expect(html).toContain('height:20%');
    expect(html).toContain('data-count="3"');
    // An empty month draws no segment but keeps its label.
    expect(html.match(/standard-chart__segment/g)).toHaveLength(3);
  });

  it('a line breaks where nothing is known instead of dropping to zero', () => {
    const html = renderToStaticMarkup(<LineChart label="نسبة التحصيل (%)" max={100}
      points={[{ key: 'a', label: 'أ', value: 80 }, { key: 'b', label: 'ب', value: null }, { key: 'c', label: 'ج', value: 90 }, { key: 'd', label: 'د', value: 70 }]} />);
    expect(html.match(/<polyline/g)).toHaveLength(1);
    expect(html.match(/standard-chart__dot/g)).toHaveLength(3);
    expect(html).toContain('<td>—</td>');
  });

  it('bars and a stacked bar give each value, and the stacked bar each share', () => {
    const bars = renderToStaticMarkup(<BarList label="الشواغر" items={[{ key: 'x', label: 'برج', value: 5 }, { key: 'y', label: 'عمارة', value: 10 }]} />);
    expect(bars).toContain('width:50%');
    expect(bars).toContain('width:100%');
    const stacked = renderToStaticMarkup(<StackedBar label="الإشغال" parts={[{ key: 'o', label: 'مشغولة', value: 3, tone: 'success' }, { key: 'v', label: 'شاغرة', value: 1, tone: 'earth' }]} />);
    expect(stacked).toContain('75%');
    expect(stacked).toContain('25%');
  });

  it('shows the latest period in a readout line and as the slider value a screen reader hears', () => {
    const html = renderToStaticMarkup(<ColumnChart label="المحصّل (ريال)" categories={months} series={[{ key: 'paid', label: 'محصّل', tone: 'success' }]}
      values={{ '2026-10': { paid: 60 }, '2026-12': { paid: 90 } }} />);
    expect(html).toContain('class="standard-chart__readout"');
    expect(html).toContain('ديسمبر 2026: 90');
    expect(html).toContain('role="slider"');
    expect(html).toContain('aria-valuenow="3"');
    expect(html).toContain('aria-valuetext="ديسمبر 2026: 90"');
    const line = renderToStaticMarkup(<LineChart label="نسبة" points={[{ key: 'a', label: 'أ', value: 80 }, { key: 'b', label: 'ب', value: null }]} />);
    expect(line).toContain('aria-valuetext="ب: —"');
  });

  it('runs time left to right in English', () => {
    language.value = 'en';
    const html = renderToStaticMarkup(<ColumnChart label="Due" categories={months} series={[{ key: 'a', label: 'A', tone: 'earth' }]} values={{}} />);
    expect(html).toContain('dir="ltr"');
    expect(html).toContain('<th scope="col">Period</th>');
    language.value = 'ar';
  });
});
