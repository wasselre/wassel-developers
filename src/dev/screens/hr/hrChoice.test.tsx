import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PickerTrigger } from '@/components/ui/standard/PickerPanel';
import { HrChoice } from '@/pages/HR/standard';

// A signed-in person, so the standard picker would keep recent choices if it were allowed to.
vi.mock('@/stores/appStore', () => ({
  useAppStore: (selector: (state: { language: string; authUid: string | null }) => unknown) => selector({ language: 'ar', authUid: 'user-1' }),
}));

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: vi.fn((key: string, value: string) => { values.set(key, value); }),
    removeItem: (key: string) => { values.delete(key); },
    key: (index: number) => [...values.keys()][index] ?? null,
    get length() { return values.size; },
  };
}

const LEAVE_TYPES = ['الإجازة السنوية', 'الإجازة المرضية', 'إجازة الزواج', 'إجازة الوفاة', 'إجازة المولود', 'إجازة الامتحان', 'إجازة الحج', 'إجازة بدون أجر']
  .map((label, index) => ({ value: `type-${index}`, label }));

let renderer: ReactTestRenderer | null = null;

beforeEach(() => {
  vi.stubGlobal('window', {
    ...globalThis,
    matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }),
  });
});

afterEach(() => {
  if (renderer) act(() => renderer!.unmount());
  renderer = null;
  vi.unstubAllGlobals();
});

describe('BW-1: choosing a leave type keeps nothing on the device', () => {
  it('writes no recent key at all, neither standard-search:* nor the per-person standard-recent:*', async () => {
    const storage = memoryStorage();
    Object.assign(window, { localStorage: storage });
    const onChange = vi.fn();
    // Eight types: HrChoice draws the search picker, the piece that keeps recent choices elsewhere.
    await act(async () => { renderer = create(<HrChoice label="نوع الإجازة" options={LEAVE_TYPES} value="type-0" onChange={onChange} />); });
    await act(async () => { renderer!.root.findByType(PickerTrigger).props.onClick(); });
    await act(async () => { renderer!.root.findAllByProps({ role: 'option' })[1]!.props.onClick(); });
    expect(onChange).toHaveBeenCalledWith('type-1');
    expect(storage.setItem).not.toHaveBeenCalled();
    expect([...storage.values.keys()].filter((key) => key.startsWith('standard-search:') || key.includes('standard-recent:'))).toEqual([]);
  });
});
