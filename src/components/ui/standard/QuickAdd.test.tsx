import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QuickAddForm, typedKind } from './QuickAdd';
import { TextField } from './Field';
import { UserFacingError } from './UserFacingError';

vi.mock('@/stores/appStore', () => ({
  useAppStore: (selector: (state: { language: string; authUid: string | null }) => unknown) => selector({ language: 'ar', authUid: 'user-1' }),
}));

let renderer: ReactTestRenderer | null = null;
afterEach(() => { if (renderer) act(() => renderer!.unmount()); renderer = null; });
const nodes = () => ({ focus: vi.fn(), scrollIntoView: vi.fn() });
const button = (text: string) => renderer!.root.findAll((node) => node.type === 'button' && node.findAll((child) => typeof child.children?.[0] === 'string' && String(child.children[0]).includes(text)).length > 0)[0]!;
const press = (text: string) => act(async () => { button(text).props.onClick(); await Promise.resolve(); });
const textOf = () => JSON.stringify(renderer!.toJSON());

function draw(onSave: Parameters<typeof QuickAddForm>[0]['onSave'], extra: Partial<Parameters<typeof QuickAddForm>[0]> = {}) {
  const onDone = vi.fn(), onBack = vi.fn();
  act(() => {
    renderer = create(<QuickAddForm title="مالك جديد" saveLabel="إضافة المالك واختياره" onSave={onSave} onDone={onDone} onBack={onBack} {...extra}>
      <TextField label="الاسم" value="سالم" onChange={() => undefined} required />
    </QuickAddForm>, { createNodeMock: nodes });
  });
  return { onDone, onBack };
}

describe('typedKind', () => {
  it('sends a mobile to the mobile box, other digits to a number box and words to the name', () => {
    expect(typedKind('0551234567')).toBe('phone');
    expect(typedKind('٠٥٥١٢٣٤٥٦٧')).toBe('phone');
    expect(typedKind('+966 55 123 4567')).toBe('phone');
    expect(typedKind('1012345678')).toBe('number');
    expect(typedKind('A-12')).toBe('text');
    expect(typedKind('سالم')).toBe('text');
  });
});

describe('QuickAddForm', () => {
  it('saves and hands the new record back to be selected', async () => {
    const saved = { value: 'p-1', label: 'سالم' };
    const { onDone } = draw(async () => saved);
    await press('إضافة المالك واختياره');
    expect(onDone).toHaveBeenCalledWith(saved);
  });

  it('shows likely matches with a button to choose one instead of saving a copy', async () => {
    const existing = { value: 'p-9', label: 'سالم العتيبي' };
    const onSave = vi.fn(async () => ({ matches: [{ option: existing, reason: 'نفس رقم الجوال' }] }));
    const { onDone } = draw(onSave, { matchesTitle: 'يوجد شخص بنفس رقم الجوال' });
    await press('إضافة المالك واختياره');
    expect(onDone).not.toHaveBeenCalled();
    expect(textOf()).toContain('يوجد شخص بنفس رقم الجوال');
    await press('اختيار سالم العتيبي');
    expect(onDone).toHaveBeenCalledWith(existing);
  });

  it('with an add-anyway path, the second save is confirmed', async () => {
    const onSave = vi.fn(async (confirmed: boolean) => (confirmed ? { value: 'b-2', label: 'برج' } : { matches: [{ option: { value: 'b-1', label: 'برج' } }] }));
    const { onDone } = draw(onSave, { addAnywayLabel: 'ليس أحدها: إضافة المبنى' });
    await press('إضافة المالك واختياره');
    await press('ليس أحدها: إضافة المبنى');
    expect(onSave).toHaveBeenLastCalledWith(true);
    expect(onDone).toHaveBeenCalledWith({ value: 'b-2', label: 'برج' });
  });

  it('keeps what was typed and shows a plain refusal with retry when the save fails', async () => {
    const onSave = vi.fn().mockRejectedValueOnce(new UserFacingError('لم تعد لديك صلاحية الإضافة هنا.')).mockResolvedValueOnce({ value: 'p-1', label: 'سالم' });
    const { onDone } = draw(onSave);
    await press('إضافة المالك واختياره');
    expect(textOf()).toContain('لم تعد لديك صلاحية الإضافة هنا.');
    expect(renderer!.root.findAll((node) => node.type === 'input' && node.props.value === 'سالم')).toHaveLength(1);
    await press('إضافة المالك واختياره');
    expect(onDone).toHaveBeenCalled();
  });

  it('Enter in a box saves this form only and never reaches the form around the picker', async () => {
    const onSave = vi.fn(async () => ({ value: 'p-1', label: 'سالم' }));
    draw(onSave);
    const input = renderer!.root.findByType('input');
    const event = { key: 'Enter', defaultPrevented: false, target: { tagName: 'INPUT' }, preventDefault: vi.fn(), stopPropagation: vi.fn() };
    const section = renderer!.root.findByType('section');
    await act(async () => { section.props.onKeyDown(event); await Promise.resolve(); });
    expect(event.preventDefault).toHaveBeenCalled();
    expect(event.stopPropagation).toHaveBeenCalled();
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(input).toBeTruthy();
  });

  it('cancel and back return to the search results', async () => {
    const { onBack } = draw(async () => ({ value: 'x', label: 'x' }));
    await press('إلغاء');
    await press('رجوع إلى نتائج البحث');
    expect(onBack).toHaveBeenCalledTimes(2);
  });
});
