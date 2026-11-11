import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChoiceButtons } from './ChoiceButtons';

vi.mock('@/stores/appStore', () => ({
  useAppStore: (selector: (state: { language: string }) => unknown) => selector({ language: 'ar' }),
}));

let renderer: ReactTestRenderer | null = null;
const options = [
  { value: 'cash', label: 'كاش' },
  { value: 'bank', label: 'تمويل بنكي' },
];

afterEach(() => {
  if (renderer) act(() => renderer!.unmount());
  renderer = null;
  vi.restoreAllMocks();
});

describe('ChoiceButtons', () => {
  it('uses a radiogroup and chooses with arrow keys', () => {
    const onChange = vi.fn();
    act(() => {
      renderer = create(<ChoiceButtons label="طريقة الشراء" options={options} value="cash" onChange={onChange} />);
    });
    const group = renderer!.root.findByProps({ role: 'radiogroup' });
    expect(group.props['aria-label']).toBe('طريقة الشراء');
    const radios = renderer!.root.findAllByProps({ role: 'radio' });
    expect(radios[0]!.props['aria-checked']).toBe(true);
    act(() => radios[0]!.props.onKeyDown({ key: 'ArrowLeft', preventDefault() {} }));
    expect(onChange).toHaveBeenCalledWith('bank');
  });

  it('uses pressed buttons for a multi-select variant', () => {
    const onChange = vi.fn();
    act(() => {
      renderer = create(<ChoiceButtons multiple label="الأيام" options={options} value={['cash']} onChange={onChange} />);
    });
    expect(renderer!.root.findByProps({ role: 'group' })).toBeTruthy();
    const buttons = renderer!.root.findAllByType('button');
    expect(buttons[0]!.props['aria-pressed']).toBe(true);
    expect(buttons[0]!.props.role).toBeUndefined();
    act(() => buttons[1]!.props.onClick());
    expect(onChange).toHaveBeenCalledWith(['cash', 'bank']);
  });

  it('directs callers with more than seven options to SearchPicker', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const many = Array.from({ length: 8 }, (_, index) => ({ value: String(index), label: String(index) }));
    act(() => {
      renderer = create(<ChoiceButtons label="كثيرة" options={many} value="0" onChange={() => undefined} />);
    });
    expect(error).toHaveBeenCalledWith(expect.stringContaining('SearchPicker'));
  });
});
