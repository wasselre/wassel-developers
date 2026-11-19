import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SelectField, MultiSelectField } from './SelectField';
import { SearchPicker } from './SearchPicker';
import { ChoiceButtons } from './ChoiceButtons';
import { Button } from './Button';
vi.mock('@/stores/appStore', () => ({ useAppStore: (select: (state: { language: string; authUid: string }) => unknown) => select({ language: 'en', authUid: 'actor' }) }));
vi.mock('./SearchPicker', () => ({ SearchPicker: () => null }));
vi.mock('./Button', () => ({ Button: () => null }));
let renderer: ReactTestRenderer | undefined;
afterEach(() => { if (renderer) act(() => renderer!.unmount()); });
const options = Array.from({ length: 10 }, (_, n) => ({ value: String(n), label: `Option ${n}`, disabled: n === 9 }));
describe('standard short/long ordered choices', () => {
  it('uses visible short choices and preserves an unavailable current value without admitting a new invalid value', () => {
    const change = vi.fn(); act(() => { renderer = create(<SelectField label="Choice" value="old" options={options.slice(0, 3)} onChange={change} />); });
    const choices = renderer!.root.findByType(ChoiceButtons); expect(choices.props.options.at(-1).value).toBe('old');
    act(() => { choices.props.onChange('unknown'); }); expect(change).not.toHaveBeenCalled();
    act(() => { choices.props.onChange('2'); }); expect(change).toHaveBeenCalledWith('2');
  });
  it('long choices exclude disabled new entries and a disabled field refuses callbacks', () => {
    const change = vi.fn(); act(() => { renderer = create(<SelectField label="Choice" value="0" options={options} disabled onChange={change} />); });
    const picker = renderer!.root.findByType(SearchPicker); expect(picker.props.noRecent).toBe(true); expect(picker.props.options.some((row: { value: string }) => row.value === '9')).toBe(false);
    act(() => { picker.props.onChange('1'); }); expect(change).not.toHaveBeenCalled();
  });
  it('long multiple choice appends in click order, removes only the named selection, and never duplicates', () => {
    const change = vi.fn(); act(() => { renderer = create(<MultiSelectField label="Goals" value={['2', '0']} options={options} onChange={change} />); });
    const picker = renderer!.root.findByType(SearchPicker); expect(picker.props.options.map((row: { value: string }) => row.value)).not.toContain('2');
    act(() => { picker.props.onChange('1'); }); expect(change).toHaveBeenLastCalledWith(['2', '0', '1']);
    act(() => { picker.props.onChange('2'); }); expect(change).toHaveBeenCalledTimes(1);
    const remove = renderer!.root.findAllByType(Button)[0]!; act(() => { remove.props.onClick(); }); expect(change).toHaveBeenLastCalledWith(['0']);
  });
});
