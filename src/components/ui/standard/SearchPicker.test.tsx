import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearAllStandardDrafts, recentStorageKey, resetLegacyRecentPurgeForTests } from './drafts';
import { PickerPanel, PickerTrigger } from './PickerPanel';
import { SearchPicker, type SearchOption } from './SearchPicker';

const user = vi.hoisted(() => ({ id: 'user-1' as string | null }));
vi.mock('@/stores/appStore', () => ({
  useAppStore: (selector: (state: { language: string; authUid: string | null }) => unknown) => selector({ language: 'ar', authUid: user.id }),
}));

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: vi.fn((key: string, value: string) => { values.set(key, value); }),
    removeItem: (key: string) => { values.delete(key); },
    key: (index: number) => [...values.keys()][index] ?? null,
    get length() { return values.size; },
  };
}

const addButton = () => renderer!.root.findAll((node) => node.type === 'button' && String(node.props.className).includes('standard-search-picker__create'));
const tapAdd = () => act(async () => { addButton()[0]!.props.onClick(); await Promise.resolve(); });
const optionIds = () => renderer!.root.findAllByProps({ role: 'option' }).map((node) => String(node.props.id));
const openPanel = () => act(async () => { renderer!.root.findByType(PickerTrigger).props.onClick(); });
const chooseOption = (index: number) => act(async () => { renderer!.root.findAllByProps({ role: 'option' })[index]!.props.onClick(); });

let renderer: ReactTestRenderer | null = null;
const options: SearchOption[] = Array.from({ length: 55 }, (_, index) => ({ value: `${index}`, label: `مشروع ${index}` }));

beforeEach(() => {
  user.id = 'user-1';
  vi.stubGlobal('window', {
    ...globalThis,
    matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }),
  });
});

afterEach(() => {
  if (renderer) act(() => renderer!.unmount());
  renderer = null;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('SearchPicker', () => {
  it('keeps disabled choices visible but excludes them from pointer and keyboard selection', async () => {
    const changed = vi.fn(), restricted = [{ value: 'locked', label: 'Cannot see HR items', disabled: true }, { value: 'allowed', label: 'Eligible owner' }];
    await act(async () => { renderer = create(<SearchPicker label="Owner" options={restricted} value="" noRecent onChange={changed} />); });
    await openPanel();
    const rows = renderer!.root.findAllByProps({ role: 'option' });
    expect(rows[0]!.props.disabled).toBe(true);
    await chooseOption(0);
    expect(changed).not.toHaveBeenCalled();
    await act(async () => { renderer!.root.findByProps({ role: 'combobox' }).props.onKeyDown({ key: 'Home', preventDefault: vi.fn() }); });
    await act(async () => { renderer!.root.findByProps({ role: 'combobox' }).props.onKeyDown({ key: 'Enter', preventDefault: vi.fn() }); });
    expect(changed).toHaveBeenCalledWith('allowed', restricted[1]);
  });

  it('End then Enter chooses the last row even when the scroll puts another row under a resting pointer', async () => {
    const changed = vi.fn(), owners = options.slice(0, 8);
    await act(async () => { renderer = create(<SearchPicker label="Owner" options={owners} value="" noRecent onChange={changed} />); });
    await openPanel();
    const row = (index: number) => renderer!.root.findAllByProps({ role: 'option' })[index]!;
    const key = (k: string) => act(async () => { renderer!.root.findByProps({ role: 'combobox' }).props.onKeyDown({ key: k, preventDefault: vi.fn() }); });
    // The pointer rests over the second row.
    await act(async () => { row(1).props.onPointerMove({ clientX: 40, clientY: 90 }); });
    expect(row(1).props['data-active']).toBe(true);
    await key('End');
    // The list scrolled; the browser reports the row now under the unmoved pointer.
    await act(async () => { row(3).props.onPointerMove({ clientX: 40, clientY: 90 }); });
    expect(row(7).props['data-active']).toBe(true);
    await key('Enter');
    expect(changed).toHaveBeenCalledWith('7', owners[7]);
    // A pointer that really moves still takes the highlight.
    await openPanel();
    await act(async () => { row(2).props.onPointerMove({ clientX: 40, clientY: 130 }); });
    expect(row(2).props['data-active']).toBe(true);
  });

  it('never displays an unresolved raw value and accepts valueLabel', () => {
    const id = '9b1c2d3e-0000-4000-8000-00000000abcd';
    const fallback = renderToStaticMarkup(<SearchPicker label="العميل" options={[]} value={id} onChange={() => undefined} recentKey="missing" />);
    expect(fallback).toContain('الاختيار غير متاح');
    expect(fallback).not.toContain(id);
    const named = renderToStaticMarkup(<SearchPicker label="العميل" options={[]} value={id} valueLabel="سارة القحطاني" onChange={() => undefined} recentKey="named" />);
    expect(named).toContain('سارة القحطاني');
    expect(named).not.toContain(id);
  });

  it('hideLabel keeps the label in the trigger for screen readers only, so a list filter lines up with its search box', () => {
    const hidden = renderToStaticMarkup(<SearchPicker label="النوع" hideLabel valueLabel="كل الأنواع" options={options} value="" onChange={() => undefined} />);
    // The button is still named by its content, «النوع» then the value; only the label's drawing is hidden.
    expect(hidden).not.toContain('aria-labelledby');
    expect(hidden).toContain('standard-picker-trigger__label standard-picker-trigger__label--hidden">النوع<');
    expect(hidden).not.toContain('standard-picker-trigger--named');
  });

  it('with labelledBy, takes its name from the heading and its value and shows no label of its own', () => {
    const named = renderToStaticMarkup(<><h3 id="field-title">الحالة</h3><SearchPicker label="الحالة" labelledBy="field-title" placeholder="الكل" options={options} value="" onChange={() => undefined} /></>);
    const valueId = named.match(/<span id="([^"]+)" class="standard-picker-trigger__value/)?.[1];
    expect(valueId).toBeTruthy();
    expect(named).toContain(`aria-labelledby="field-title ${valueId}"`);
    expect(named).toContain('standard-picker-trigger--named');
    expect(named).toContain('standard-picker-trigger__label standard-picker-trigger__label--hidden">الحالة<');
    // Without it nothing changes: the label is drawn and the button is named by its content.
    const plain = renderToStaticMarkup(<SearchPicker label="الحالة" options={options} value="" onChange={() => undefined} />);
    expect(plain).not.toContain('aria-labelledby');
    expect(plain).not.toContain('--hidden');
    expect(plain).not.toContain('--named');
  });

  it('caps visible rows at 50 with a count and puts combobox semantics on the input', async () => {
    await act(async () => { renderer = create(<SearchPicker label="المشروع" options={options} value="" onChange={() => undefined} recentKey="limit" />); });
    await act(async () => { renderer!.root.findByType(PickerTrigger).props.onClick(); });
    expect(renderer!.root.findAllByProps({ role: 'option' })).toHaveLength(50);
    expect(JSON.stringify(renderer!.toJSON())).toContain('يُعرض 50');
    const input = renderer!.root.findByProps({ role: 'combobox' });
    expect(input.type).toBe('input');
    expect(input.props['aria-expanded']).toBe('true');
    expect(renderer!.root.findAllByProps({ role: 'group' }).length).toBeGreaterThan(0);
    expect(renderer!.root.findAllByType('button').every((button) => button.props.role !== 'combobox')).toBe(true);
  });

  it('deduplicates stored recent choices and their ordinary rows', async () => {
    const storage = memoryStorage({ [recentStorageKey('user-1', 'recent')!]: JSON.stringify(['1', '1', '2']) });
    Object.assign(window, { localStorage: storage });
    await act(async () => { renderer = create(<SearchPicker label="المشروع" options={options.slice(0, 3)} value="" onChange={() => undefined} recentKey="recent" />); });
    await act(async () => { renderer!.root.findByType(PickerTrigger).props.onClick(); });
    const markup = JSON.stringify(renderer!.toJSON());
    expect(markup.match(/مشروع 1/g) ?? []).toHaveLength(1);
    expect(markup.match(/مشروع 2/g) ?? []).toHaveLength(1);
    expect(renderer!.root.findAllByProps({ role: 'option' })).toHaveLength(3);
  });

  it('chooses the created option returned by onCreate, once the add button is tapped', async () => {
    const created = { value: 'new-id', label: 'مشروع جديد' };
    const onChange = vi.fn();
    await act(async () => { renderer = create(<SearchPicker label="المشروع" options={[]} value="" onChange={onChange} recentKey="create" onCreate={async () => created} />); });
    await act(async () => { renderer!.root.findByType(PickerTrigger).props.onClick(); });
    const input = () => renderer!.root.findByProps({ role: 'combobox' });
    await act(async () => { input().props.onChange({ target: { value: 'مشروع جديد' } }); });
    await tapAdd();
    expect(onChange).toHaveBeenCalledWith('new-id', created);
  });

  describe('adding an option takes an explicit tap (Records BW-2)', () => {
    const focusAdd = vi.fn();
    const nodes = (element: { type: unknown; props: Record<string, unknown> }) => (element.type === 'button' && String(element.props.className).includes('standard-search-picker__create')
      ? { focus: focusAdd }
      : null);

    beforeEach(() => focusAdd.mockClear());

    it('Enter with no matches only moves focus to the add button and creates nothing', async () => {
      const onCreate = vi.fn(async (name: string) => ({ value: 'new', label: name }));
      const onChange = vi.fn();
      await act(async () => { renderer = create(<SearchPicker label="المشروع" options={options.slice(0, 3)} value="" onChange={onChange} onCreate={onCreate} />, { createNodeMock: nodes }); });
      await act(async () => { renderer!.root.findByType(PickerTrigger).props.onClick(); });
      const input = () => renderer!.root.findByProps({ role: 'combobox' });
      await act(async () => { input().props.onChange({ target: { value: 'مشروع غير موجود' } }); });
      const event = { key: 'Enter', preventDefault: vi.fn() };
      await act(async () => { input().props.onKeyDown(event); await Promise.resolve(); });
      expect(event.preventDefault).toHaveBeenCalled();
      expect(focusAdd).toHaveBeenCalledTimes(1);
      expect(onCreate).not.toHaveBeenCalled();
      expect(onChange).not.toHaveBeenCalled();
      expect(input().props.value).toBe('مشروع غير موجود');
      await tapAdd();
      expect(onCreate).toHaveBeenCalledWith('مشروع غير موجود');
    });

    it('offers no add button for a spelling search treats as the same option (BW2-2)', async () => {
      const named: SearchOption[] = [{ value: 'malqa', label: 'أفق الملقا' }, { value: 'narjis', label: 'واحة النرجس' }, { value: 'blue', label: 'Blue Tower' }];
      await act(async () => { renderer = create(<SearchPicker label="المشروع" options={named} value="" onChange={() => undefined} onCreate={async (name) => ({ value: 'new', label: name })} />, { createNodeMock: nodes }); });
      await act(async () => { renderer!.root.findByType(PickerTrigger).props.onClick(); });
      const input = () => renderer!.root.findByProps({ role: 'combobox' });
      for (const near of ['افق الملقا', 'إفق  الملقا', 'واحه النرجس', 'وَاحَة   النرجس ', 'blue   tower', 'BLUE TOWER']) {
        await act(async () => { input().props.onChange({ target: { value: near } }); });
        expect(addButton()).toHaveLength(0);
      }
      await act(async () => { input().props.onChange({ target: { value: 'افق الملقا 2' } }); });
      expect(addButton()).toHaveLength(1);
    });

    it('offers no add button for text that is already an option, word for word', async () => {
      const onCreate = vi.fn(async (name: string) => ({ value: 'new', label: name }));
      await act(async () => { renderer = create(<SearchPicker label="المشروع" options={options.slice(0, 3)} value="" onChange={() => undefined} onCreate={onCreate} />, { createNodeMock: nodes }); });
      await act(async () => { renderer!.root.findByType(PickerTrigger).props.onClick(); });
      const input = () => renderer!.root.findByProps({ role: 'combobox' });
      await act(async () => { input().props.onChange({ target: { value: '  مشروع 1 ' } }); });
      expect(addButton()).toHaveLength(0);
      await act(async () => { input().props.onChange({ target: { value: 'مشروع' } }); });
      expect(addButton()).toHaveLength(1);
      await act(async () => { input().props.onChange({ target: { value: 'مشروع 12' } }); });
      expect(addButton()).toHaveLength(1);
      expect(onCreate).not.toHaveBeenCalled();
    });
  });

  it('supports server search and reports its failures in the panel', async () => {
    vi.useFakeTimers();
    Object.assign(window, { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout });
    const onSearch = vi.fn(async () => { throw new Error('private details'); });
    await act(async () => { renderer = create(<SearchPicker label="المشروع" options={[]} value="" onChange={() => undefined} recentKey="server" onSearch={onSearch} />); });
    await act(async () => { renderer!.root.findByType(PickerTrigger).props.onClick(); });
    await act(async () => { vi.advanceTimersByTime(200); await Promise.resolve(); });
    expect(onSearch).toHaveBeenCalledWith('');
    expect(renderer!.root.findByProps({ className: 'standard-failure-banner' }).props.role).toBe('alert');
    expect(JSON.stringify(renderer!.toJSON())).not.toContain('private details');
  });

  it('keeps creation failures and the typed text inside the panel', async () => {
    await act(async () => {
      renderer = create(<SearchPicker label="المشروع" options={[]} value="" onChange={() => undefined} recentKey="failure" onCreate={async () => { throw new Error('private details'); }} />);
    });
    await act(async () => { renderer!.root.findByType(PickerTrigger).props.onClick(); });
    const input = () => renderer!.root.findByProps({ role: 'combobox' });
    await act(async () => { input().props.onChange({ target: { value: 'مشروع جديد' } }); });
    await tapAdd();
    expect(renderer!.root.findByProps({ className: 'standard-failure-banner' }).props.role).toBe('alert');
    expect(input().props.value).toBe('مشروع جديد');
    expect(JSON.stringify(renderer!.toJSON())).not.toContain('private details');
  });

  describe('recent choices', () => {
    beforeEach(() => resetLegacyRecentPurgeForTests());

    it('keeps them per company and person, so another person sees none', async () => {
      const storage = memoryStorage();
      Object.assign(window, { localStorage: storage });
      await act(async () => { renderer = create(<SearchPicker label="نوع الإجازة" options={options.slice(0, 3)} value="" onChange={() => undefined} recentKey="leave-type" />); });
      await openPanel();
      await chooseOption(2);
      expect(recentStorageKey('user-1', 'leave-type')).toMatch(/^wassel-developers:[^:]+:user-1:standard-recent:leave-type$/);
      expect(JSON.parse(storage.values.get(recentStorageKey('user-1', 'leave-type')!)!)).toEqual(['2']);
      expect([...storage.values.keys()].some((key) => key.startsWith('standard-search:'))).toBe(false);
      act(() => renderer!.unmount());

      user.id = 'user-2';
      await act(async () => { renderer = create(<SearchPicker label="نوع الإجازة" options={options.slice(0, 3)} value="" onChange={() => undefined} recentKey="leave-type" />); });
      await openPanel();
      expect(JSON.stringify(renderer!.toJSON())).not.toContain('آخر ما اخترت');
      expect(optionIds().some((id) => id.includes('-recent-'))).toBe(false);
    });

    it('keeps nothing while nobody is signed in', async () => {
      user.id = null;
      const storage = memoryStorage();
      Object.assign(window, { localStorage: storage });
      await act(async () => { renderer = create(<SearchPicker label="المشروع" options={options.slice(0, 3)} value="" onChange={() => undefined} recentKey="signed-out" />); });
      await openPanel();
      await chooseOption(1);
      expect(storage.setItem).not.toHaveBeenCalled();
    });

    it('are cleared at sign-out with the drafts', async () => {
      const storage = memoryStorage({
        [recentStorageKey('user-1', 'leave-type')!]: JSON.stringify(['1']),
        [recentStorageKey('user-2', 'quick-visit-client')!]: JSON.stringify(['2']),
        'wassel-developers:other:keep': 'kept',
      });
      Object.assign(window, { localStorage: storage });
      clearAllStandardDrafts();
      expect([...storage.values.keys()]).toEqual(['wassel-developers:other:keep']);
    });

    it('writes and shows nothing with noRecent, or without a recentKey', async () => {
      const storage = memoryStorage({ [recentStorageKey('user-1', 'leave-type')!]: JSON.stringify(['1']) });
      Object.assign(window, { localStorage: storage });
      await act(async () => { renderer = create(<SearchPicker label="نوع الإجازة" options={options.slice(0, 3)} value="" onChange={() => undefined} recentKey="leave-type" noRecent />); });
      await openPanel();
      expect(JSON.stringify(renderer!.toJSON())).not.toContain('آخر ما اخترت');
      await chooseOption(2);
      act(() => renderer!.unmount());
      await act(async () => { renderer = create(<SearchPicker label="نوع الإجازة" options={options.slice(0, 3)} value="" onChange={() => undefined} />); });
      await openPanel();
      await chooseOption(0);
      expect(storage.setItem).not.toHaveBeenCalled();
      expect(JSON.parse(storage.values.get(recentStorageKey('user-1', 'leave-type')!)!)).toEqual(['1']);
    });

    it('removes the old unscoped keys on first load', async () => {
      const scoped = recentStorageKey('user-1', 'leave-type')!;
      const storage = memoryStorage({
        'standard-search:quick-visit-client': JSON.stringify(['client-id']),
        'standard-search:hr-leave-type': JSON.stringify(['sick']),
        [scoped]: JSON.stringify(['1']),
      });
      Object.assign(window, { localStorage: storage });
      await act(async () => { renderer = create(<SearchPicker label="المشروع" options={options.slice(0, 3)} value="" onChange={() => undefined} recentKey="leave-type" />); });
      expect([...storage.values.keys()]).toEqual([scoped]);
    });
  });

  describe('autoOpen', () => {
    const panelOpen = () => renderer!.root.findByType(PickerTrigger).props.open;

    it('opens the list with the search box marked for focus as soon as it appears', async () => {
      await act(async () => { renderer = create(<SearchPicker label="العميل" options={options.slice(0, 3)} value="" onChange={() => undefined} autoOpen />); });
      expect(panelOpen()).toBe(true);
      const input = renderer!.root.findByProps({ role: 'combobox' });
      expect(input.props['data-picker-initial-focus']).toBe(true);
      expect(input.props['data-overlay-initial-focus']).toBe(true);
    });

    it('opens once: after closing it stays closed until opened again', async () => {
      await act(async () => { renderer = create(<SearchPicker label="العميل" options={options.slice(0, 3)} value="" onChange={() => undefined} autoOpen />); });
      await act(async () => { renderer!.root.findByType(PickerTrigger).props.onClick(); });
      expect(panelOpen()).toBe(false);
      await act(async () => { renderer!.update(<SearchPicker label="العميل" options={options.slice(0, 4)} value="" onChange={() => undefined} autoOpen />); });
      expect(panelOpen()).toBe(false);
    });

    it('does not open when disabled, or without autoOpen', async () => {
      await act(async () => { renderer = create(<SearchPicker label="العميل" options={options.slice(0, 3)} value="" onChange={() => undefined} autoOpen disabled />); });
      expect(panelOpen()).toBe(false);
      act(() => renderer!.unmount());
      await act(async () => { renderer = create(<SearchPicker label="العميل" options={options.slice(0, 3)} value="" onChange={() => undefined} />); });
      expect(panelOpen()).toBe(false);
    });
  });
});

describe('SearchPicker quick add (rule A)', () => {
  const quickAdd = (allowed: boolean, form = vi.fn(() => null as unknown as JSX.Element)) => ({
    addLabel: 'إضافة مالك جديد', allowed, deniedReason: 'يضيف الأشخاص من لديه الصلاحية.', form,
  });
  const quickButton = () => renderer!.root.findAll((node) => node.type === 'button' && String(node.props.className).includes('standard-search-picker__quick-add'));
  const type = (value: string) => act(async () => { renderer!.root.findByProps({ role: 'combobox' }).props.onChange({ target: { value } }); });

  it('offers «add new» with what was typed, also beside close results, and nothing before typing', async () => {
    await act(async () => { renderer = create(<SearchPicker label="المالك" options={options.slice(0, 3)} value="" noRecent onChange={vi.fn()} quickAdd={quickAdd(true)} />); });
    await openPanel();
    expect(quickButton()).toHaveLength(0);
    await type('مشروع');
    expect(quickButton()).toHaveLength(1);
    expect(renderer!.root.findAllByProps({ role: 'option' }).length).toBeGreaterThan(0);
    expect(quickButton()[0]!.findAll((node) => typeof node.children?.[0] === 'string' && String(node.children[0]).includes('إضافة مالك جديد «مشروع»')).length).toBeGreaterThan(0);
  });

  it('says who may add instead of the button when the role may not create the record', async () => {
    await act(async () => { renderer = create(<SearchPicker label="المالك" options={[]} value="" noRecent onChange={vi.fn()} quickAdd={quickAdd(false)} />); });
    await openPanel();
    await type('سالم');
    expect(quickButton()).toHaveLength(0);
    expect(renderer!.root.findAll((node) => node.type === 'p' && String(node.props.className).includes('quick-add-denied'))).toHaveLength(1);
  });

  it('opens the short form in its own panel with the typed text, selects the saved record and closes', async () => {
    const onChange = vi.fn();
    let context: { query: string; done: (option: SearchOption) => void; back: () => void } | null = null;
    const form = vi.fn((given: typeof context) => { context = given; return <p className="short-form">form</p>; });
    await act(async () => { renderer = create(<SearchPicker label="المالك" options={[]} value="" noRecent onChange={onChange} quickAdd={quickAdd(true, form as never)} />); });
    await openPanel();
    await type('  سالم ');
    await act(async () => { quickButton()[0]!.props.onClick(); });
    expect(context!.query).toBe('سالم');
    expect(renderer!.root.findAllByProps({ className: 'short-form' })).toHaveLength(1);
    expect(renderer!.root.findAllByProps({ role: 'option' })).toHaveLength(0);
    const created = { value: 'p-1', label: 'سالم' };
    await act(async () => { context!.done(created); });
    expect(onChange).toHaveBeenCalledWith('p-1', created);
    expect(renderer!.root.findAllByProps({ className: 'short-form' })).toHaveLength(0);
  });

  it('goes back to the results with the search text kept', async () => {
    let context: { back: () => void } | null = null;
    const form = vi.fn((given: typeof context) => { context = given; return <p className="short-form">form</p>; });
    await act(async () => { renderer = create(<SearchPicker label="المالك" options={options.slice(0, 3)} value="" noRecent onChange={vi.fn()} quickAdd={quickAdd(true, form as never)} />); });
    await openPanel();
    await type('مشروع 1');
    await act(async () => { quickButton()[0]!.props.onClick(); });
    await act(async () => { context!.back(); });
    expect(renderer!.root.findAllByProps({ className: 'short-form' })).toHaveLength(0);
    expect(renderer!.root.findByProps({ role: 'combobox' }).props.value).toBe('مشروع 1');
  });
  it('closes on a click outside but keeps the short form and its draft for reopening; Escape goes back', async () => {
    let context: { draft?: { current: unknown } } | null = null;
    const form = vi.fn((given: typeof context) => { context = given; return <p className="short-form">form</p>; });
    await act(async () => { renderer = create(<SearchPicker label="المالك" options={[]} value="" noRecent onChange={vi.fn()} quickAdd={quickAdd(true, form as never)} />); });
    await openPanel();
    await type('سالم');
    await act(async () => { quickButton()[0]!.props.onClick(); });
    const panel = () => renderer!.root.findByType(PickerPanel);
    context!.draft!.current = { name: 'سالم العتيبي' };
    await act(async () => { panel().props.onClose('outside'); });
    expect(renderer!.root.findAllByProps({ className: 'short-form' })).toHaveLength(0);
    expect(renderer!.root.findAllByProps({ className: 'standard-search-picker__pending' })).toHaveLength(1);
    await openPanel();
    expect(renderer!.root.findAllByProps({ className: 'short-form' })).toHaveLength(1);
    expect(context!.draft!.current).toEqual({ name: 'سالم العتيبي' });
    let kept: unknown;
    await act(async () => { kept = panel().props.onClose('escape'); });
    expect(kept).toBe(false);
    expect(renderer!.root.findAllByProps({ className: 'short-form' })).toHaveLength(0);
    expect(context!.draft!.current).toBeUndefined();
    expect(renderer!.root.findByProps({ role: 'combobox' }).props.value).toBe('سالم');
    await act(async () => { panel().props.onClose('button'); });
    expect(renderer!.root.findAllByProps({ role: 'combobox' })).toHaveLength(0);
    expect(renderer!.root.findAllByProps({ className: 'standard-search-picker__pending' })).toHaveLength(0);
  });
});
