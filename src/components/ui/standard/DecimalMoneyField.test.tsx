import { useState } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DecimalMoneyField } from './DecimalMoneyField';
import { StandardForm, useStandardForm } from './Field';
vi.mock('@/stores/appStore', () => ({ useAppStore: (selector: (state: { language: string }) => unknown) => selector({ language: 'en' }) }));
let renderer: ReactTestRenderer | null = null;
beforeEach(() => { vi.stubGlobal('document', { activeElement: null }); });
afterEach(() => { if (renderer) act(() => renderer!.unmount()); renderer = null; vi.unstubAllGlobals(); });
describe('DecimalMoneyField', () => {
  it('groups every typed whole digit while retaining the exact cents and canonical form value', () => {
    let latest = '';
    function Price() { const [value, setValue] = useState(''); latest = value; return <DecimalMoneyField name="price" label="Price" value={value} onChange={setValue} />; }
    act(() => { renderer = create(<Price />); });
    for (const key of '1234.25') {
      const box = renderer!.root.findAllByType('input').find((node) => node.props.type === 'text')!, next = box.props.value + key;
      act(() => box.props.onChange({ target: { value: next, selectionStart: next.length } }));
    }
    expect(latest).toBe('1234.25');
    expect(renderer!.root.findAllByType('input').find((node) => node.props.type === 'text')!.props.value).toBe('1,234.25');
    expect(renderer!.root.findByProps({ type: 'hidden', name: 'price' }).props.value).toBe('1234.25');
    expect(JSON.stringify(renderer!.toJSON())).toContain('25 halalas');
  });
  it('normalizes Arabic grouping and decimal marks without dropping valid cents', () => {
    const onChange = vi.fn(); act(() => { renderer = create(<DecimalMoneyField label="Price" value="" onChange={onChange} />); });
    act(() => renderer!.root.findByType('input').props.onChange({ target: { value: '١٬٢٣٤٫٢٥', selectionStart: 8 } }));
    expect(onChange).toHaveBeenCalledWith('1234.25');
  });
  it('preserves an ambiguous group as invalid and stops submission instead of multiplying its amount', () => {
    const saved = vi.fn(); let latest = '';
    function PriceForm() { const form = useStandardForm(), [value, setValue] = useState(''); latest = value; return <StandardForm form={form} onSubmit={saved}><DecimalMoneyField label="Price" value={value} onChange={setValue} required /></StandardForm>; }
    act(() => { renderer = create(<PriceForm />); });
    act(() => renderer!.root.findByType('input').props.onChange({ target: { value: '1,23', selectionStart: 4 } }));
    act(() => renderer!.root.findByType('form').props.onSubmit({ preventDefault: vi.fn() }));
    expect(latest).toBe('1,23'); expect(saved).not.toHaveBeenCalled(); expect(JSON.stringify(renderer!.toJSON())).toContain('Enter a valid amount');
  });
  it('keeps default cent validation when no existing-business policy is supplied', () => {
    const saved = vi.fn();
    function Form() { const form = useStandardForm(); return <StandardForm form={form} onSubmit={saved}><DecimalMoneyField label="Price" value="1.234" onChange={()=>undefined}/></StandardForm>; }
    act(()=>{renderer=create(<Form/>);});
    act(()=>renderer!.root.findByType('form').props.onSubmit({preventDefault:vi.fn()}));
    expect(saved).not.toHaveBeenCalled();expect(JSON.stringify(renderer!.toJSON())).toContain('at most two decimal places');
  });
  it('preserves an explicitly supplied existing parser and subcent validator while grouping and explaining its value', () => {
    const saved=vi.fn();let latest='';
    function Form(){
      const form=useStandardForm(),[value,setValue]=useState('');latest=value;
      return <StandardForm form={form} onSubmit={saved}><DecimalMoneyField name="legalAmount" label="Amount" value={value} onChange={setValue} policy={{normalize:raw=>raw.replace(/,/g,''),validate:value=>Number.isFinite(Number(value))?undefined:'Original invalid amount',explain:value=>'SYNTHETIC original explanation '+value}}/></StandardForm>;
    }
    act(()=>{renderer=create(<Form/>);});
    act(()=>renderer!.root.findAllByType('input').find(node=>node.props.type==='text')!.props.onChange({target:{value:'1,234.567',selectionStart:9}}));
    expect(latest).toBe('1234.567');expect(renderer!.root.findAllByType('input').find(node=>node.props.type==='text')!.props.value).toBe('1,234.567');
    expect(renderer!.root.findByProps({type:'hidden',name:'legalAmount'}).props.value).toBe('1234.567');
    act(()=>renderer!.root.findByType('form').props.onSubmit({preventDefault:vi.fn()}));expect(saved).toHaveBeenCalledTimes(1);expect(JSON.stringify(renderer!.toJSON())).toContain('SYNTHETIC original explanation 1234.567');
  });

});
