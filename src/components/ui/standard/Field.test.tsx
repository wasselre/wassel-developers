import { useState, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChoiceCards, FormRow, MoneyField, moneyDigits, PhoneField, phoneIsComplete, StandardForm, Switch, TextField, Tick, useStandardForm, type StandardFormHandle } from './Field';

const language = vi.hoisted(() => ({ value: 'ar' }));
vi.mock('@/stores/appStore', () => ({
  useAppStore: (selector: (state: { language: string }) => unknown) => selector({ language: language.value }),
}));

let renderer: ReactTestRenderer | null = null;
const render = (element: ReactElement) => {
  act(() => { renderer = create(element); });
  return renderer!;
};

beforeEach(() => {
  vi.stubGlobal('window', Object.assign(globalThis, {
    matchMedia: () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }),
  }));
});

afterEach(() => {
  language.value = 'ar';
  if (renderer) act(() => renderer!.unmount());
  renderer = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('TextField', () => {
  it('has a real label, a floating filled state, hint and textarea mode', () => {
    const html = renderToStaticMarkup(<TextField label="الملاحظات" value="قيمة" onChange={() => undefined} hint="اكتب ما يساعد المستشار" textarea aria-describedby="outside" />);
    expect(html).toContain('<label for=');
    expect(html).toContain('<textarea');
    expect(html).toContain('standard-field__box--filled');
    expect(html).toContain('aria-describedby="outside');
    expect(html).toContain('اكتب ما يساعد المستشار');
  });

  it('hideLabel keeps the label for screen readers through the shared visually-hidden class', () => {
    const shown = renderToStaticMarkup(<TextField label="بحث في الخيارات" value="" onChange={() => undefined} type="search" />);
    expect(shown).toMatch(/<label[^>]*class="standard-field__label">بحث في الخيارات<\/label>/);
    const hidden = renderToStaticMarkup(<TextField label="بحث في الخيارات" hideLabel value="" onChange={() => undefined} type="search" />);
    expect(hidden).toMatch(/<label for="[^"]+" class="standard-field__label standard-visually-hidden">بحث في الخيارات<\/label>/);
  });

  it('validates on blur, links the error, then hides it while typing', () => {
    const validate = vi.fn((value: string) => value ? undefined : 'أدخل الاسم كي نحفظ العميل');
    const root = render(<TextField label="الاسم" value="" onChange={() => undefined} validate={validate} />);
    const input = () => root.root.findByType('input');
    expect(input().props['aria-invalid']).toBeUndefined();
    expect(validate).not.toHaveBeenCalled();
    act(() => input().props.onBlur());
    expect(validate).toHaveBeenCalledWith('');
    expect(input().props['aria-invalid']).toBe(true);
    expect(input().props['aria-describedby']).toContain('-error');
    expect(JSON.stringify(root.toJSON())).toContain('أدخل الاسم كي نحفظ العميل');
    act(() => input().props.onChange({ target: { value: 'س' } }));
    expect(input().props['aria-invalid']).toBeUndefined();
    expect(JSON.stringify(root.toJSON())).not.toContain('role="alert"');
  });
});

describe('PhoneField and MoneyField', () => {
  it('accepts local and Arabic-Indic phone input and emits normalizePhone E.164', () => {
    const onChange = vi.fn();
    const root = render(<PhoneField label="الجوال" value="" onChange={onChange} />);
    const input = () => root.root.findByType('input');
    expect(input().props.dir).toBe('ltr');
    expect(root.root.findByProps({ className: 'standard-field__group' }).props.dir).toBe('ltr');
    expect(JSON.stringify(root.toJSON())).toContain('+966');
    act(() => input().props.onChange({ target: { value: '٠٥٠ ٠٠٠ ١٢٣٤' } }));
    expect(onChange).toHaveBeenLastCalledWith('+966500001234');
    expect(input().props.value).toBe('050 000 1234');
    act(() => input().props.onChange({ target: { value: '500001234' } }));
    expect(onChange).toHaveBeenLastCalledWith('+966500001234');
  });

  it('keeps a partly typed number as the value and emits empty only when cleared', () => {
    const onChange = vi.fn();
    const root = render(<PhoneField label="الجوال" value="" onChange={onChange} />);
    act(() => root.root.findByType('input').props.onChange({ target: { value: '050 1' } }));
    expect(onChange).toHaveBeenLastCalledWith('+9660501');
    act(() => root.root.findByType('input').props.onChange({ target: { value: '' } }));
    expect(onChange).toHaveBeenLastCalledWith('');
    const restored = renderToStaticMarkup(<PhoneField label="الجوال" value="+9660501" onChange={() => undefined} />);
    expect(restored).toContain('value="050 1"');
  });

  it('round-trips a +971 number without changing it', () => {
    const onChange = vi.fn();
    const root = render(<PhoneField label="الجوال" value="+971501234567" onChange={onChange} />);
    const input = () => root.root.findByType('input');
    expect(input().props.value).toBe('501234567');
    expect(JSON.stringify(root.toJSON())).toContain('+971');
    expect(onChange).not.toHaveBeenCalled();
    act(() => input().props.onChange({ target: { value: '50123456' } }));
    act(() => input().props.onChange({ target: { value: '501234567' } }));
    expect(onChange).toHaveBeenLastCalledWith('+971501234567');
    expect(onChange).not.toHaveBeenCalledWith('');
  });

  // Test, 12 Dec: a Jordan client saved as 962… (no "+") opened as "+966 962 …" in New appointment.
  it('prefills a saved Jordan number in Jordan, with or without "+", and does not rewrite it', () => {
    for (const saved of ['+962791234567', '962791234567']) {
      const onChange = vi.fn();
      const root = render(<PhoneField label="الجوال" value={saved} onChange={onChange} />);
      const picker = root.root.findAll((node) => typeof node.props.recentKey === 'string')[0]!;
      expect(picker.props.value).toBe('+962');
      expect(root.root.findByType('input').props.value).toBe('791234567');
      expect(onChange).not.toHaveBeenCalled();
    }
  });

  it('changes the country from COUNTRY_CODES and takes a pasted international number', () => {
    const onChange = vi.fn();
    const root = render(<PhoneField label="الجوال" value="+966500001234" onChange={onChange} />);
    const picker = root.root.findAll((node) => typeof node.props.recentKey === 'string')[0]!;
    expect(picker.props.options.some((option: { value: string }) => option.value === '+971')).toBe(true);
    act(() => picker.props.onChange('+971'));
    expect(onChange).toHaveBeenLastCalledWith('+971500001234');
    act(() => root.root.findByType('input').props.onChange({ target: { value: '+965 5123 4567' } }));
    expect(onChange).toHaveBeenLastCalledWith('+96551234567');
  });

  it('formats money while typing and emits a number with Arabic words', () => {
    const onChange = vi.fn();
    const root = render(<MoneyField label="الميزانية" value={1340000} onChange={onChange} />);
    expect(root.root.findByType('input').props.value).toBe('1,340,000');
    expect(JSON.stringify(root.toJSON())).toContain('مليون وثلاثمائة وأربعون ألف ريال');
    act(() => root.root.findByType('input').props.onChange({ target: { value: '٢٬٥٠٠٬٠٠٠' } }));
    expect(onChange).toHaveBeenCalledWith(2500000);
  });

  it('drops a decimal fraction instead of multiplying the amount (R1-04)', () => {
    expect(moneyDigits('1,340,000.50')).toBe('1340000');
    expect(moneyDigits('١٬٣٤٠٬٠٠٠٫٧٥')).toBe('1340000');
    expect(moneyDigits('.5')).toBe('');
    expect(moneyDigits('007')).toBe('7');
    const onChange = vi.fn();
    const root = render(<MoneyField label="الميزانية" value={null} onChange={onChange} />);
    act(() => root.root.findByType('input').props.onChange({ target: { value: '1,340,000.50', selectionStart: 12 } }));
    expect(onChange).toHaveBeenLastCalledWith(1340000);
  });

  it('ignores digits typed after a decimal mark, key by key, and says the amount is whole riyals (R1-04)', () => {
    vi.stubGlobal('document', { activeElement: null });
    let latest: number | null = null;
    function Budget() {
      const [value, setValue] = useState<number | null>(null);
      latest = value;
      return <MoneyField label="الميزانية" value={value} onChange={setValue} />;
    }
    const type = (keys: string) => {
      act(() => { renderer = create(<Budget />); });
      for (const key of keys) {
        const box = renderer!.root.findByType('input');
        const next = `${box.props.value}${key}`;
        act(() => box.props.onChange({ target: { value: next, selectionStart: next.length } }));
      }
      const result = { value: latest, shown: renderer!.root.findByType('input').props.value as string, text: JSON.stringify(renderer!.toJSON()) };
      act(() => renderer!.unmount());
      renderer = null;
      return result;
    };
    const big = type('1340000.50');
    expect(big.value).toBe(1340000);
    expect(big.shown).toBe('1,340,000.');
    expect(big.text).toContain('المبلغ بالريال دون كسور');
    expect(type('2500.5').value).toBe(2500);
    const arabic = type('٢٥٠٠٫٥');
    expect(arabic.value).toBe(2500);
    expect(arabic.shown).toBe('2,500٫');

    // Deleting the mark lets digits count again.
    act(() => { renderer = create(<Budget />); });
    const box = () => renderer!.root.findByType('input');
    act(() => box().props.onChange({ target: { value: '25.', selectionStart: 3 } }));
    act(() => box().props.onChange({ target: { value: '25', selectionStart: 2 } }));
    expect(JSON.stringify(renderer!.toJSON())).not.toContain('المبلغ بالريال دون كسور');
    act(() => box().props.onChange({ target: { value: '250', selectionStart: 3 } }));
    expect(latest).toBe(250);
  });

  it('reads dotted thousands as separators (O-6)', () => {
    expect(moneyDigits('1.340.000')).toBe('1340000');
    expect(moneyDigits('1.340')).toBe('1');
    expect(moneyDigits('1.340.00')).toBe('1');
  });

  it('puts the caret back after the same digits when typing mid-number (UI-B3-03)', () => {
    const element = { setSelectionRange: vi.fn() };
    vi.stubGlobal('document', { activeElement: element });
    let latest: number | null = null;
    function Budget() {
      const [value, setValue] = useState<number | null>(1340000);
      latest = value;
      return <MoneyField label="الميزانية" value={value} onChange={setValue} />;
    }
    act(() => {
      renderer = create(<Budget />, { createNodeMock: (node) => (node.type === 'input' ? element : null) });
    });
    // The caret was after "1,34"; typing 5 gives "1,3450,000" with the caret after the 5 (four digits before it).
    act(() => renderer!.root.findByType('input').props.onChange({ target: { value: '1,3450,000', selectionStart: 5 } }));
    expect(latest).toBe(13450000);
    // Reformatted to "13,450,000": the caret stays after the 5, at "13,45|0,000".
    expect(element.setSelectionRange).toHaveBeenLastCalledWith(5, 5);
    // Another 5 at the caret: "13,455|0,000" → 134,550,000 with the caret at "134,55|0,000".
    act(() => renderer!.root.findByType('input').props.onChange({ target: { value: '13,4550,000', selectionStart: 6 } }));
    expect(latest).toBe(134550000);
    expect(element.setSelectionRange).toHaveBeenLastCalledWith(6, 6);
  });
});

describe('form choices and layout', () => {
  it('uses large exclusive radio cards with keyboard selection', () => {
    const onChange = vi.fn();
    const root = render(<ChoiceCards label="طريقة الشراء" value="cash" onChange={onChange} options={[{ value: 'cash', label: 'كاش', description: 'دفعة واحدة' }, { value: 'bank', label: 'تمويل', description: 'عن طريق البنك' }]} />);
    expect(root.root.findByProps({ role: 'radiogroup' })).toBeTruthy();
    act(() => root.root.findAllByProps({ role: 'radio' })[0]!.props.onKeyDown({ key: 'ArrowLeft', preventDefault() {} }));
    expect(onChange).toHaveBeenCalledWith('bank');
  });

  it('labels a switch and tick and wires their values', () => {
    const switchChange = vi.fn();
    const tickChange = vi.fn();
    const root = render(<><Switch label="تذكير" description="إرسال تذكير قبل الموعد" checked={false} onChange={switchChange} /><Tick label="الموافقة" description="راجعت البيانات" checked onChange={tickChange} /></>);
    const switchControl = root.root.findByProps({ role: 'switch' });
    expect(switchControl.props['aria-checked']).toBe(false);
    act(() => switchControl.props.onClick());
    expect(switchChange).toHaveBeenCalledWith(true);
    const checkbox = root.root.findByProps({ type: 'checkbox' });
    expect(checkbox.props['aria-describedby']).toContain('-description');
    act(() => checkbox.props.onChange({ target: { checked: false } }));
    expect(tickChange).toHaveBeenCalledWith(false);
  });

  it('keeps related fields together when requested', () => {
    const html = renderToStaticMarkup(<FormRow keepTogether><span>من</span><span>إلى</span></FormRow>);
    expect(html).toContain('standard-form-row--together');
  });
});

describe('saving a form (G8)', () => {
  it('shows every error on save, focuses the first invalid box and reports invalid', () => {
    const focus = { name: vi.fn(), phone: vi.fn() };
    let form: StandardFormHandle | null = null;
    function ClientForm({ name, phone }: { name: string; phone: string }) {
      form = useStandardForm();
      return (
        <StandardForm form={form}>
          <TextField id="name" label="اسم العميل" value={name} onChange={() => undefined} validate={(value) => value ? undefined : 'أدخل الاسم كي نحفظ العميل'} />
          <PhoneField label="رقم الجوال" value={phone} onChange={() => undefined} validate={(value) => phoneIsComplete(value) ? undefined : 'أكمل رقم الجوال'} />
          <TextField label="ملاحظات" value="" onChange={() => undefined} />
        </StandardForm>
      );
    }
    act(() => {
      renderer = create(<ClientForm name="" phone="" />, {
        createNodeMock: (node) => ({ focus: node.props.id === 'name' ? focus.name : focus.phone }),
      });
    });
    expect(JSON.stringify(renderer!.toJSON())).not.toContain('role="alert"');
    let valid = true;
    act(() => { valid = form!.check(); });
    expect(valid).toBe(false);
    const alerts = renderer!.root.findAll((node) => node.props.role === 'alert').map((node) => node.props.children);
    expect(alerts).toEqual(['أدخل الاسم كي نحفظ العميل', 'أكمل رقم الجوال']);
    expect(focus.name).toHaveBeenCalledTimes(1);
    expect(focus.phone).not.toHaveBeenCalled();
    act(() => renderer!.update(<ClientForm name="سارة" phone="+966500001234" />));
    act(() => { valid = form!.check(); });
    expect(valid).toBe(true);
  });

  it('asks for a required box that has no validate of its own', () => {
    let form: StandardFormHandle | null = null;
    function Required() {
      form = useStandardForm();
      return <StandardForm form={form}><TextField label="الاسم" value="" onChange={() => undefined} required /></StandardForm>;
    }
    act(() => { renderer = create(<Required />, { createNodeMock: () => ({ focus: vi.fn() }) }); });
    act(() => { form!.check(); });
    expect(renderer!.root.findByProps({ role: 'alert' }).props.children).toBe('أدخل الاسم');
  });
});

describe('ChoiceCards keyboard in English (R1-06)', () => {
  it('moves right to the next card in left-to-right text', () => {
    language.value = 'en';
    const onChange = vi.fn();
    const options = [{ value: 'cash', label: 'Cash' }, { value: 'bank', label: 'Bank' }, { value: 'installments', label: 'Installments' }];
    act(() => { renderer = create(<ChoiceCards label="Payment" options={options} value="bank" onChange={onChange} />, { createNodeMock: () => ({ focus: vi.fn() }) }); });
    const cards = renderer!.root.findAllByProps({ role: 'radio' });
    act(() => cards[1]!.props.onKeyDown({ key: 'ArrowRight', preventDefault() {} }));
    expect(onChange).toHaveBeenLastCalledWith('installments');
    act(() => cards[1]!.props.onKeyDown({ key: 'ArrowLeft', preventDefault() {} }));
    expect(onChange).toHaveBeenLastCalledWith('cash');
  });
});

describe('TextField native event compatibility', () => {
  it('retains numeric constraints and forwards the original focus, key and input events', () => {
    const blur = vi.fn(), focus = vi.fn(), key = vi.fn(), change = vi.fn();
    const root = render(<TextField label="Amount" type="number" value="12.75" min="1" max={100} step="0.25" autoFocus onBlur={blur} onFocus={focus} onKeyDown={key} onChange={change} />).root;
    const input = root.findByType('input');
    expect(input.props).toMatchObject({ value: '12.75', type: 'number', min: '1', max: 100, step: '0.25', autoFocus: true });
    const event = { target: { value: '13.25' }, key: 'Enter' };
    act(() => { input.props.onFocus(event); input.props.onKeyDown(event); input.props.onChange(event); input.props.onBlur(event); });
    expect(focus).toHaveBeenCalledWith(event); expect(key).toHaveBeenCalledWith(event); expect(blur).toHaveBeenCalledWith(event); expect(change).toHaveBeenCalledWith('13.25', event);
  });
  it('keeps textarea blur and keyboard callbacks alongside normal field validation', () => {
    const blur = vi.fn(), key = vi.fn(); const root = render(<TextField label="Instructions" value="draft" textarea onBlur={blur} onKeyDown={key} onChange={() => {}} validate={() => 'Check this'} />).root;
    const input = root.findByType('textarea'), event = { target: { value: 'draft' }, key: 'Escape' };
    act(() => { input.props.onKeyDown(event); input.props.onBlur(event); });
    expect(blur).toHaveBeenCalledWith(event); expect(key).toHaveBeenCalledWith(event); expect(root.findAllByProps({ role: 'alert' })).toHaveLength(1);
  });
});
