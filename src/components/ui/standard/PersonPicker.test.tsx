import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChoiceButtons } from './ChoiceButtons';
import { PersonPicker, type PersonChoice } from './PersonPicker';
import { SearchPicker } from './SearchPicker';

vi.mock('@/stores/appStore', () => ({
  useAppStore: (selector: (state: { language: string; authUid: string | null }) => unknown) => selector({ language: 'ar', authUid: 'user-1' }),
}));

// The search picker is SearchPicker's own (its tests cover the panel, search and recent choices); here only what it is given.
vi.mock('./SearchPicker', () => ({ SearchPicker: () => null }));

let renderer: ReactTestRenderer | null = null;
const people = (count: number): PersonChoice[] => Array.from({ length: count }, (_, i) => ({ id: `p${i + 1}`, name: `موظف ${i + 1}` }));
const draw = (node: React.ReactElement) => act(() => { renderer = create(node); });

afterEach(() => {
  if (renderer) act(() => renderer!.unmount());
  renderer = null;
});

describe('PersonPicker (P4, L3.2)', () => {
  it('draws nothing when there is nothing to choose', () => {
    draw(<PersonPicker label="الموظف" people={people(1)} value={null} onChange={vi.fn()} />);
    expect(renderer!.toJSON()).toBeNull();
    draw(<PersonPicker label="الموظف" people={[]} everyone="كل من في نطاقي" value={null} onChange={vi.fn()} />);
    expect(renderer!.toJSON()).toBeNull();
  });

  it('shows up to 7 choices on a computer as buttons, everyone first and filled when no one is chosen (P4.1, P4.5)', () => {
    const onChange = vi.fn();
    draw(<PersonPicker label="الموظف" people={people(6)} everyone="كل من في نطاقي" value={null} onChange={onChange} />);
    const buttons = renderer!.root.findByType(ChoiceButtons);
    expect(buttons.props.options.map((o: { label: string }) => o.label)).toEqual(['كل من في نطاقي', ...people(6).map((p) => p.name)]);
    const radios = renderer!.root.findAllByProps({ role: 'radio' });
    expect(radios).toHaveLength(7);
    expect(radios[0]!.props['aria-checked']).toBe(true);
    act(() => radios[3]!.props.onClick());
    expect(onChange).toHaveBeenLastCalledWith('p3');
    act(() => radios[0]!.props.onClick());
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it('opens a search picker past 7 choices on a computer, the chosen name on its face, recent first when keyed (P4.2, P4.5)', () => {
    draw(<PersonPicker label="الموظف" people={people(7)} everyone="كل من في نطاقي" value="p4" onChange={vi.fn()} recentKey="sales-board-person" />);
    expect(renderer!.root.findAllByType(ChoiceButtons)).toHaveLength(0);
    const picker = renderer!.root.findByType(SearchPicker);
    expect(picker.props.options).toHaveLength(8);
    expect(picker.props.value).toBe('p4');
    expect(picker.props.valueLabel).toBe('موظف 4');
    expect(picker.props.recentKey).toBe('sales-board-person');
    expect(picker.props.noRecent).toBe(false);
    draw(<PersonPicker label="الموظف" people={people(9)} value="p1" onChange={vi.fn()} />);
    expect(renderer!.root.findByType(SearchPicker).props.noRecent).toBe(true);
  });

  it('keeps chips in one row on a phone for any number of people; a pressed chip takes its filter off (L3.2, P8.2)', () => {
    const onChange = vi.fn();
    draw(<PersonPicker label="الموظف" people={people(12)} everyone="كل من في نطاقي" value="p2" onChange={onChange} phone />);
    const group = renderer!.root.findByProps({ role: 'group' });
    expect(group.props['aria-label']).toBe('الموظف');
    expect(String(group.props.className)).toContain('standard-person-picker--chips');
    const chips = renderer!.root.findAll((node) => node.type === 'button');
    expect(chips).toHaveLength(13);
    expect(chips.map((chip) => chip.props['aria-pressed'])).toEqual([false, false, true, ...Array(10).fill(false)]);
    act(() => chips[2]!.props.onClick());
    expect(onChange).toHaveBeenLastCalledWith(null);
    act(() => chips[5]!.props.onClick());
    expect(onChange).toHaveBeenLastCalledWith('p5');
    act(() => chips[0]!.props.onClick());
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it('without everyone, a pressed chip stays chosen rather than leaving no one', () => {
    const onChange = vi.fn();
    draw(<PersonPicker label="الموظف" people={people(3)} value="p1" onChange={onChange} phone />);
    act(() => renderer!.root.findAll((node) => node.type === 'button')[0]!.props.onClick());
    expect(onChange).toHaveBeenLastCalledWith('p1');
  });

  it('falls back to everyone when the chosen person is no longer in the list', () => {
    draw(<PersonPicker label="الموظف" people={people(3)} everyone="الكل" value="gone" onChange={vi.fn()} />);
    expect(renderer!.root.findAllByProps({ role: 'radio' })[0]!.props['aria-checked']).toBe(true);
  });
});
