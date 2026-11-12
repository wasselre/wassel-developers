import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DateChoices } from './DateChoices';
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

describe('DatePicker past mode', () => {
  const quickLabels = () => renderer!.root.findByProps({ className: 'standard-date-choices__quick' })
    .findAllByType('button').map((button) => button.children.join(''));
  const strip = () => renderer!.root.findByProps({ className: 'standard-date-choices__strip' });
  const open = async (element: JSX.Element) => {
    await act(async () => { renderer = create(element); });
    await act(async () => { renderer!.root.findByType(PickerTrigger).props.onClick(); });
  };

  it('offers today, yesterday, two days ago and a week ago, and the past seven days, with past', async () => {
    const onChange = vi.fn();
    await open(<DatePicker label="تاريخ الدفع" value="" onChange={onChange} now={now} past />);
    expect(quickLabels()).toEqual(['اليوم', 'أمس', 'قبل يومين', 'قبل أسبوع']);
    expect(strip().props['aria-label']).toBe('الأيام السبعة الماضية');
    const days = strip().findAllByType('button');
    expect(days.map((day) => day.props.disabled)).toEqual([false, false, false, false, false, false, false]);
    const yesterday = renderer!.root.findByProps({ className: 'standard-date-choices__quick' }).findAllByType('button')[1]!;
    await act(async () => { yesterday.props.onClick(); });
    expect(onChange).toHaveBeenCalledWith('2026-11-15');
  });

  it('turns on by itself when max is today or earlier', async () => {
    await open(<DatePicker label="من" value="" onChange={() => undefined} now={now} max="2026-11-16" />);
    expect(quickLabels()).toEqual(['اليوم', 'أمس', 'قبل يومين', 'قبل أسبوع']);
    const english = renderToStaticMarkup(<DateChoices value="" onSelect={() => undefined} now={now} max="2026-11-10" />);
    expect(english).toContain('أمس');
  });

  it('keeps tomorrow and the next week otherwise', async () => {
    await open(<DatePicker label="الموعد" value="" onChange={() => undefined} now={now} max="2026-12-31" />);
    expect(quickLabels()).toContain('غداً');
    expect(quickLabels()).not.toContain('أمس');
    expect(strip().props['aria-label']).toBe('الأيام السبعة القادمة');
  });

  it('stays in future mode with an explicit past={false}, even when max is today', async () => {
    await open(<DatePicker label="الموعد" value="" onChange={() => undefined} now={now} max="2026-11-16" past={false} />);
    expect(quickLabels()).toContain('غداً');
    expect(quickLabels()).not.toContain('أمس');
  });

  it('uses English words in English', async () => {
    language.current = 'en';
    await open(<DatePicker label="Paid on" value="" onChange={() => undefined} now={now} past />);
    expect(quickLabels()).toEqual(['Today', 'Yesterday', 'Two days ago', 'A week ago']);
  });
});

describe('DateTimePicker defaultTime', () => {
  const scrolled: Array<{ pressed: unknown }> = [];
  // Only the time buttons need a node (to be scrolled to); every other ref stays null as without createNodeMock.
  const nodeMock = (element: { props: Record<string, unknown> }) => (element.props.className === 'standard-time-choices__time'
    ? { focus: () => undefined, scrollIntoView: () => { scrolled.push({ pressed: element.props['aria-pressed'] }); } }
    : null);
  const pickDay = async (date: string) => {
    await act(async () => { renderer!.root.findByType(PickerTrigger).props.onClick(); });
    await act(async () => { renderer!.root.findByType(DateChoices).props.onSelect(date); });
  };

  beforeEach(() => { scrolled.length = 0; });

  it('chooses the default time once a day is picked and scrolls it into view', async () => {
    const onChange = vi.fn();
    await act(async () => {
      renderer = create(<DateTimePicker label="الزيارة" value="" onChange={onChange} from="09:00" to="22:00" defaultTime="19:00" now={now} />, { createNodeMock: nodeMock });
    });
    await pickDay('2026-11-18');
    expect(renderer!.root.findByType(TimeChoices).props.value).toBe('19:00');
    expect(scrolled).toEqual([{ pressed: true }]);
    await act(async () => { renderer!.root.findByType(PickerPanel).props.primary.onClick(); });
    expect(onChange).toHaveBeenCalledWith('2026-11-18T19:00');
  });

  it('chooses nothing when the day has that time past or the picker does not offer it', async () => {
    await act(async () => {
      renderer = create(<DateTimePicker label="الزيارة" value="" onChange={() => undefined} from="09:00" to="22:00" defaultTime="10:00" now={now} />, { createNodeMock: nodeMock });
    });
    await pickDay('2026-11-16');
    expect(renderer!.root.findByType(TimeChoices).props.value).toBe('');
    act(() => renderer!.unmount());
    await act(async () => {
      renderer = create(<DateTimePicker label="الزيارة" value="" onChange={() => undefined} from="09:00" to="18:00" defaultTime="19:00" now={now} />, { createNodeMock: nodeMock });
    });
    await pickDay('2026-11-18');
    expect(renderer!.root.findByType(TimeChoices).props.value).toBe('');
    expect(scrolled).toEqual([]);
  });

  it('waits for slots that are still loading, then chooses 19:00 only when it is offered free (BW2-1)', async () => {
    let resolve!: (slots: Array<{ time: string; taken?: boolean }>) => void;
    const slots = vi.fn(() => new Promise<Array<{ time: string; taken?: boolean }>>((done) => { resolve = done; }));
    const onChange = vi.fn();
    await act(async () => {
      renderer = create(<DateTimePicker label="الزيارة" value="" onChange={onChange} from="09:00" to="22:00" slots={slots} defaultTime="19:00" now={now} />, { createNodeMock: nodeMock });
    });
    await pickDay('2026-11-18');
    const panel = () => renderer!.root.findByType(PickerPanel).props.primary;
    // Still loading: nothing chosen, confirm off, nothing scrolled.
    expect(renderer!.root.findByType(TimeChoices).props.value).toBe('');
    expect(panel().disabledReason).toBeTruthy();
    await act(async () => { panel().onClick(); });
    expect(onChange).not.toHaveBeenCalled();
    expect(scrolled).toEqual([]);
    await act(async () => { resolve([{ time: '18:30' }, { time: '19:00' }, { time: '19:30' }]); await Promise.resolve(); });
    expect(renderer!.root.findByType(TimeChoices).props.value).toBe('19:00');
    expect(panel().disabledReason).toBeUndefined();
    expect(scrolled).toEqual([{ pressed: true }]);
    await act(async () => { panel().onClick(); });
    expect(onChange).toHaveBeenCalledWith('2026-11-18T19:00');
  });

  it('chooses nothing when the loaded slots have 19:00 taken or leave it out', async () => {
    for (const offered of [[{ time: '18:30' }, { time: '19:00', taken: true }], [{ time: '18:30' }, { time: '19:30' }]]) {
      await act(async () => {
        renderer = create(<DateTimePicker label="الزيارة" value="" onChange={() => undefined} from="09:00" to="22:00" slots={async () => offered} defaultTime="19:00" now={now} />, { createNodeMock: nodeMock });
      });
      await pickDay('2026-11-18');
      await act(async () => { await Promise.resolve(); await Promise.resolve(); });
      expect(renderer!.root.findByType(TimeChoices).props.value).toBe('');
      expect(renderer!.root.findByType(PickerPanel).props.primary.disabledReason).toBeTruthy();
      act(() => renderer!.unmount());
      renderer = null;
    }
  });

  it('keeps the picker not ready when the slots fail to load (BW2-1)', async () => {
    const onChange = vi.fn();
    await act(async () => {
      renderer = create(<DateTimePicker label="الزيارة" value="" onChange={onChange} from="09:00" to="22:00" slots={async () => { throw new Error('offline'); }} defaultTime="19:00" now={now} />, { createNodeMock: nodeMock });
    });
    await pickDay('2026-11-18');
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(renderer!.root.findByProps({ className: 'standard-failure-banner' }).props.role).toBe('alert');
    expect(renderer!.root.findByType(TimeChoices).props.value).toBe('');
    const primary = renderer!.root.findByType(PickerPanel).props.primary;
    expect(primary.disabledReason).toBeTruthy();
    await act(async () => { primary.onClick(); });
    expect(onChange).not.toHaveBeenCalled();
    expect(scrolled).toEqual([]);
  });

  it('chooses no time and scrolls nothing without defaultTime', async () => {
    await act(async () => {
      renderer = create(<DateTimePicker label="الموعد" value="" onChange={() => undefined} from="09:00" to="22:00" now={now} />, { createNodeMock: nodeMock });
    });
    await pickDay('2026-11-18');
    expect(renderer!.root.findByType(TimeChoices).props.value).toBe('');
    expect(renderer!.root.findByType(TimeChoices).props.revealValue).toBe(false);
    expect(scrolled).toEqual([]);
  });
});
