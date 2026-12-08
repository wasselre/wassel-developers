import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FilterChip, StatusChip } from './Chips';
import { StageBar } from './StageBar';

vi.mock('@/stores/appStore', () => ({
  useAppStore: (selector: (state: { language: string }) => unknown) => selector({ language: 'ar' }),
}));

let renderer: ReactTestRenderer | null = null;
afterEach(() => {
  if (renderer) act(() => renderer!.unmount());
  renderer = null;
});

describe('StatusChip and FilterChip', () => {
  it('uses only the four tones and writes lateness in words', () => {
    const html = renderToStaticMarkup(<StatusChip tone="danger" late={2 * 3_600_000}>لم تُرد</StatusChip>);
    expect(html).toContain('standard-status-chip--danger');
    expect(html).toContain('متأخرة ساعتين');
    expect(html).toContain('<bdi');
  });

  it('shows its whole text when pointed at only while a part of it is cut (P11.1)', () => {
    act(() => { renderer = create(<StatusChip tone="danger" late={5 * 86_400_000}>مسدد جزئياً</StatusChip>); });
    const chip = renderer!.root.findByProps({ className: 'standard-status-chip standard-status-chip--danger' });
    expect(chip.props.title).toBeUndefined();
    const part = (text: string, cut: boolean) => ({ textContent: ` ${text} `, scrollWidth: cut ? 90 : 60, clientWidth: 60 });
    const element = (labelCut: boolean) => ({
      scrollWidth: 120, clientWidth: 120, title: '', removeAttribute: vi.fn(),
      children: [part('مسدد جزئياً', labelCut), part('متأخرة 5 أيام', false)],
    });
    const cut = element(true);
    chip.props.onPointerEnter({ currentTarget: cut });
    expect(cut.title).toBe('مسدد جزئياً متأخرة 5 أيام');
    const whole = element(false);
    chip.props.onPointerEnter({ currentTarget: whole });
    expect(whole.title).toBe('');
    expect(whole.removeAttribute).toHaveBeenCalledWith('title');
  });

  it('toggles a pressed filter chip', () => {
    const onChange = vi.fn();
    act(() => { renderer = create(<FilterChip pressed onChange={onChange}>المتأخرون</FilterChip>); });
    const button = renderer!.root.findByType('button');
    expect(button.props['aria-pressed']).toBe(true);
    act(() => button.props.onClick());
    expect(onChange).toHaveBeenCalledWith(false);
  });
});

describe('StageBar', () => {
  it('marks the current of five steps', () => {
    const html = renderToStaticMarkup(<StageBar stage="appointment" />);
    expect(html.match(/standard-stage-bar__step/g)?.length).toBeGreaterThanOrEqual(5);
    expect(html).toContain('aria-current="step"');
    expect(html).toContain('موعد');
    expect(html).toContain('حجز');
  });

  it('replaces later stages with a chip', () => {
    const html = renderToStaticMarkup(<StageBar stage="financing" />);
    expect(html).not.toContain('standard-stage-bar__step');
    expect(html).toContain('standard-status-chip');
    expect(html).toContain('تمويل');
  });
});
