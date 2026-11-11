import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DatePicker } from './DatePicker';
import { DateTimePicker } from './DateTimePicker';
import { PickerPanel, PickerTrigger } from './PickerPanel';
import { TimeChoices } from './TimeChoices';

const language = vi.hoisted(() => ({ current: 'ar' }));
vi.mock('@/stores/appStore', () => ({
  useAppStore: (selector: (state: { language: string }) => unknown) => selector({ language: language.current }),
}));

let renderer: ReactTestRenderer | null = null;
const now = new Date('2026-11-16T13:30:00Z');

beforeEach(() => {
  language.current = 'ar';
  vi.stubGlobal('window', {
    ...globalThis,
    matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }),
  });
});

afterEach(() => {
  if (renderer) act(() => renderer!.unmount());
  renderer = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('date and time picker values', () => {
  it('accepts longer ISO dates and clears through both clear controls', async () => {
    const onChange = vi.fn();
    await act(async () => {
      renderer = create(<DatePicker label="التاريخ" value="2026-11-16T00:00:00+00:00" onChange={onChange} now={now} clearable />);
    });
    expect(JSON.stringify(renderer.toJSON())).toContain('الاثنين 16 نوفمبر');
    await act(async () => { renderer!.root.findByType(PickerTrigger).props.onClear(); });
    expect(onChange).toHaveBeenCalledWith('');

    await act(async () => { renderer!.root.findByType(PickerTrigger).props.onClick(); });
    const noDate = renderer!.root.findAllByType('button').find((button) => button.children.includes('بدون تاريخ'))!;
    await act(async () => { noDate.props.onClick(); });
    expect(onChange).toHaveBeenLastCalledWith('');
  });

  it('renders invalid values empty with a development warning instead of throwing', () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const html = renderToStaticMarkup(<DatePicker label="التاريخ" value="16/11/2026" onChange={() => undefined} />);
    expect(html).toContain('اختر التاريخ');
    expect(html).not.toContain('16/11/2026');
    expect(warning).toHaveBeenCalled();
  });

  it('supports one combined wall-time value and a configurable confirmation label', async () => {
    const onChange = vi.fn();
    await act(async () => {
      renderer = create(<DateTimePicker label="الموعد" value="2026-11-16T16:30" onChange={onChange} from="09:00" to="18:00" confirmLabel="تأكيد الموعد" now={now} clearable />);
    });
    await act(async () => { renderer!.root.findByType(PickerTrigger).props.onClick(); });
    await act(async () => { renderer!.root.findByType(TimeChoices).props.onSelect('17:00'); });
    expect(renderer!.root.findByType(PickerPanel).props.primary.label).toBe('تأكيد الموعد');
    await act(async () => { renderer!.root.findByType(PickerPanel).props.primary.onClick(); });
    expect(onChange).toHaveBeenCalledWith('2026-11-16T17:00');

    await act(async () => { renderer!.root.findByType(PickerTrigger).props.onClear(); });
    expect(onChange).toHaveBeenLastCalledWith('');
  });

  it('uses English labels, direction and Gregorian formatting', () => {
    language.current = 'en';
    const html = renderToStaticMarkup(<DatePicker label="Visit date" value="2026-11-16" onChange={() => undefined} now={now} />);
    expect(html).toContain('dir="ltr"');
    expect(html).toContain('Monday 16 November');
    expect(html).not.toContain('الاثنين');
  });
});
