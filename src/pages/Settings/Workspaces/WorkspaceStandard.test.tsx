import type { ReactElement } from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WsSelect, WsTime } from './WorkspaceStandard';

vi.mock('@/stores/appStore', () => ({
  useAppStore: (selector: (state: { language: string }) => unknown) => selector({ language: 'ar' }),
}));

let renderer: ReactTestRenderer | null = null;
beforeEach(() => {
  vi.stubGlobal('window', {
    ...globalThis,
    matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }),
  });
});
afterEach(() => { if (renderer) act(() => renderer!.unmount()); renderer = null; vi.unstubAllGlobals(); });

const mount = (el: ReactElement) => { act(() => { renderer = create(el); }); return renderer!.root; };
const text = (node: ReactTestInstance): string => node.children.map((c) => (typeof c === 'string' ? c : text(c))).join('');
const buttons = (root: ReactTestInstance) => root.findAll((n) => n.type === 'button');
const few = ['a', 'b', 'c'];

describe('WsSelect', () => {
  it('shows seven or fewer choices as visible buttons and passes the native event shape', () => {
    const onChange = vi.fn();
    const root = mount(<WsSelect label="Kind" value="a" onChange={onChange}>{few.map((v) => <option key={v} value={v}>{v.toUpperCase()}</option>)}</WsSelect>);
    expect(root.findAll((n) => n.type === 'select')).toHaveLength(0);
    expect(root.findByProps({ role: 'radiogroup' }).props['aria-label']).toBe('Kind');
    const b = buttons(root).find((n) => text(n) === 'B')!;
    act(() => b.props.onClick());
    expect(onChange).toHaveBeenCalledWith({ target: { value: 'b' } });
  });

  it('keeps an unlisted stored value selected and visible', () => {
    const root = mount(<WsSelect label="Kind" value="retired" onChange={() => {}}>{few.map((v) => <option key={v} value={v}>{v}</option>)}</WsSelect>);
    const current = buttons(root).find((n) => text(n).startsWith('retired'))!;
    expect(current.props['aria-checked']).toBe(true);
  });

  it('disables every choice when the field is read-only', () => {
    const root = mount(<WsSelect label="Kind" value="a" disabled onChange={() => {}}>{few.map((v) => <option key={v} value={v}>{v}</option>)}</WsSelect>);
    for (const b of buttons(root)) expect(b.props.disabled).toBe(true);
  });

  it('uses the searchable picker for more than seven, with numbers as strings', () => {
    const root = mount(<WsSelect label="Person" value={3} onChange={() => {}}>{Array.from({ length: 9 }, (_, i) => <option key={i} value={i}>{`v${i}`}</option>)}</WsSelect>);
    expect(root.findAll((n) => n.props['data-ws-select'] === 'search')).toHaveLength(1);
    expect(root.findAll((n) => n.props.role === 'radiogroup')).toHaveLength(0);
    expect(text(root.findByProps({ 'data-ws-select': 'search' }))).toContain('v3');
  });
});

describe('WsTime', () => {
  it('offers any minute (23:57) and returns it unchanged', () => {
    const onChange = vi.fn();
    const root = mount(<WsTime label="To time" value="" onChange={onChange} />);
    expect(root.findAll((n) => n.type === 'input' && n.props.type === 'time')).toHaveLength(0);
    act(() => root.find((n) => n.type === 'button' && n.props['data-picker-trigger'] !== undefined).props.onClick());
    const slot = buttons(root).find((n) => /^11:57\s*م$/.test(text(n).trim()));
    expect(slot).toBeTruthy();
    act(() => slot!.props.onClick());
    expect(onChange).toHaveBeenCalledWith({ target: { value: '23:57' } });
  });

  it('shows a stored HH:MM:SS value and clears to empty only when clearable', () => {
    const onChange = vi.fn();
    const root = mount(<WsTime label="At" value="09:30:00" onChange={onChange} />);
    expect(text(root)).toContain('9:30');
    expect(root.findAll((n) => n.type === 'button' && /مسح/.test(n.props['aria-label'] ?? ''))).toHaveLength(0);
    act(() => renderer!.update(<WsTime label="At" value="09:30:00" onChange={onChange} clearable />));
    act(() => renderer!.root.find((n) => n.type === 'button' && /مسح/.test(n.props['aria-label'] ?? '')).props.onClick());
    expect(onChange).toHaveBeenCalledWith({ target: { value: '' } });
  });
});
