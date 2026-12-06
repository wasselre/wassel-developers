import type React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({ canConnect: false, canAssign: false, status: 'ready' as string, rpc: vi.fn() }));
vi.mock('@/stores/appStore', () => ({ useAppStore: Object.assign((selector: (state: { language: string }) => unknown) => selector({ language: 'en' }), { getState: () => ({ loadWhatsAppNumbers: async () => undefined }) }) }));
vi.mock('@/lib/access/useAccess', () => ({
  useHas: (_kind: string, key: string) => (key === 'connections.manage' && f.canConnect) || (key === 'lines.assign' && f.canAssign),
  useAccessStore: (selector: (state: { status: string; me: null }) => unknown) => selector({ status: f.status, me: null }),
}));
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: (...args: unknown[]) => f.rpc(...args) } }));
vi.mock('@/lib/access/client', () => ({ loadWorkspaceConfig: vi.fn() }));
vi.mock('@/lib/waha/client', () => ({ activateWahaLine: vi.fn() }));
vi.mock('./WahaConnectionCard', () => ({ default: () => null }));
// The standard picker draws in the browser; here it is its label and value.
vi.mock('@/components/ui/standard/SearchPicker', () => ({ SearchPicker: ({ label, value }: { label: string; value: string }) => <div data-part="picker">{label}{value}</div> }));
vi.mock('@/pages/Chats/components/WhatsAppReadiness', () => ({ default: () => null }));
// A line's steps open in the shared pop-up, which needs a browser; here it is its title and content while open.
vi.mock('@/components/ui/standard/Overlay', () => ({ Overlay: ({ open, title, children }: { open: boolean; title: string; children: React.ReactNode }) => open ? <section aria-label={title}>{children}</section> : null }));

import WhatsAppSetupPanel, { freeLineSession, setupLoadMessage, type SetupServices } from './WhatsAppSetupPanel';
import { setWhatsAppTenant } from '@/lib/whatsappSetup/config';
import { WhatsAppSetupLoadError } from '@/lib/whatsappSetup/client';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import type { WhatsAppDraft } from '@/lib/whatsappSetup/config';

const line = (patch: object = {}) => ({ session_name: 'app_mine_sales', expected_phone: '+966500000009', purpose: 'sales', label_ar: 'المبيعات', label_en: 'Sales',
  pairing_enabled: true, version: 2, provider: 'waha', owner_user_id: null, ...patch });
const services = (): SetupServices => ({ load: vi.fn(async () => []), loadLines: vi.fn(async () => [line(), line({ session_name: 'app_mine_ops', purpose: 'operations', label_en: 'Ops' })] as never), save: vi.fn(), setPairing: vi.fn(), activate: vi.fn() });
const text = async (s: SetupServices) => {
  let r: ReturnType<typeof create> | null = null;
  await act(async () => { r = create(<WhatsAppSetupPanel services={s} />); });
  return JSON.stringify(r!.toJSON());
};

// The loading shapes and buttons time themselves with the browser's clock; a small stand-in browser here.
const screen = { matches: false, addEventListener() {}, removeEventListener() {} };
beforeEach(() => {
  f.canConnect = false; f.canAssign = false; f.status = 'ready'; f.rpc.mockReset();
  vi.stubGlobal('window', { setTimeout: globalThis.setTimeout.bind(globalThis), clearTimeout: globalThis.clearTimeout.bind(globalThis), matchMedia: () => screen });
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('WhatsApp line setup', () => {
  it('never asks for the setup without connections.manage, and says why it is read-only', async () => {
    const s = services();
    const out = await text(s);
    expect(s.load).not.toHaveBeenCalled();
    expect(out).toContain('Manage connections');
    expect(out).not.toContain('Save line draft');
  });
  it('waits for access before saying "not allowed"', async () => {
    f.status = 'loading';
    const s = services();
    const out = await text(s);
    expect(out).toContain('Checking your permissions');
    expect(s.load).not.toHaveBeenCalled();
  });
  it('loads it for holders of connections.manage, and a new line opens its setup', async () => {
    f.canConnect = true;
    const s = services();
    const out = await text(s);
    expect(s.load).toHaveBeenCalledTimes(1);
    expect(out).toContain('No lines yet');
    expect(out).not.toContain('Save line draft');
    let r!: ReactTestRenderer;
    await act(async () => { r = create(<WhatsAppSetupPanel services={s} />); });
    const add = r.root.find((node) => node.type === 'button' && node.findAll((part) => part.children.includes('Add another line')).length > 0);
    act(() => { add.props.onClick({ preventDefault() {} }); });
    expect(JSON.stringify(r.toJSON())).toContain('Save line draft');
  });
  it('tells "not set up" apart from "not allowed"', async () => {
    f.canConnect = true;
    const s = services();
    s.load = vi.fn(async () => { throw new WhatsAppSetupLoadError('not_set_up', 'x'); });
    const out = await text(s);
    expect(out).toContain('not set up for this company yet');
    expect(out).not.toContain('Manage connections');
    expect(setupLoadMessage(new WhatsAppSetupLoadError('not_allowed', 'x'), false)).toContain('Manage connections');
    expect(setupLoadMessage(new Error('boom'), false)).toContain('could not be read right now');
  });
  it('a lines.assign holder without connections.manage still picks each sales line\'s owner, with no setup or pairing controls', async () => {
    f.canAssign = true;
    const s = services();
    const out = await text(s);
    expect(s.loadLines).toHaveBeenCalledTimes(1);
    expect(s.load).not.toHaveBeenCalled();
    expect(out).toContain('Line owner');
    expect(out).toContain('Sales');
    expect(out).not.toContain('Ops');
    for (const control of ['Save line draft', 'Open line for pairing', 'Pause line', 'Confirm link and activate line', 'Add another line']) expect(out).not.toContain(control);
  });
  it('a lines.assign holder is told when the lines could not be read', async () => {
    f.canAssign = true;
    const s = services();
    s.loadLines = vi.fn(async () => { throw new WhatsAppSetupLoadError('unavailable', 'x'); });
    expect(await text(s)).toContain('could not be read right now');
  });
});

describe('line owners (S7 BW-S7-6, UI-S7-4)', () => {
  it('lists official sales lines for their owner too, with the standard picker', async () => {
    f.canAssign = true;
    const s = services();
    s.loadLines = vi.fn(async () => [line(), line({ session_name: 'app_cloud_1', provider: 'meta_cloud', label_en: 'Cloud sales' })] as never);
    const out = await text(s);
    expect(out).toContain('Cloud sales');
    expect(out).toContain('Official');
    expect(out).not.toContain('"select"');
  });
  it('says a refused save in plain words, never the database text', async () => {
    const { lineSaveMessage } = await import('./WhatsAppSetupPanel');
    expect(lineSaveMessage(new Error('This member already has a WhatsApp line'), false)).toContain('already has another WhatsApp line');
    expect(lineSaveMessage(Object.assign(new Error('duplicate key value violates unique constraint'), { code: '23505' }), true)).not.toMatch(/duplicate|constraint/);
    expect(lineSaveMessage({ code: '42501', message: 'Sales manager required' }, true)).toContain('عرض خطوط واتساب وتحديد مسؤول كل خط');
  });
});

describe('owner saves on a gateway line (RV-R1-01, RV-R1-02)', () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  const nodeText = (node: import('react-test-renderer').ReactTestInstance): string => node.children.map((child) => typeof child === 'string' ? child : nodeText(child)).join('');
  const mount = async (s: SetupServices) => {
    let r!: ReactTestRenderer;
    await act(async () => { r = create(<WhatsAppSetupPanel services={s} />); await settle(); });
    return r;
  };
  const button = (r: ReactTestRenderer, label: string) => r.root.find((node) => node.type === 'button' && nodeText(node).includes(label));
  /** The text box whose label reads this. */
  const field = (r: ReactTestRenderer, label: string) => {
    const caption = r.root.find((node) => node.type === 'label' && nodeText(node) === label);
    return r.root.find((node) => node.type === 'input' && node.props.id === caption.props.htmlFor);
  };
  /** The line's steps live in the pop-up its row's Manage button opens. */
  const manage = (r: ReactTestRenderer) => act(() => { button(r, 'Manage').props.onClick({ preventDefault() {} }); });
  const manager = (patch: object) => {
    f.canConnect = true; f.canAssign = true;
    const s = services();
    s.load = vi.fn(async () => [line({ pairing_enabled: false, ...patch })] as never);
    s.save = vi.fn(async (d: WhatsAppDraft) => d);
    s.setPairing = vi.fn(async (d: WhatsAppDraft, enabled: boolean) => ({ ...d, pairing_enabled: enabled }));
    return s;
  };

  it('the owner RPC\'s returned version is what the next save and opening carry', async () => {
    const s = manager({});
    f.rpc.mockResolvedValue({ data: { ...line({ pairing_enabled: false }), owner_user_id: 'user_b', version: 3 }, error: null });
    const r = await mount(s);
    manage(r);
    await act(async () => { r.root.findByType(SearchPicker).props.onChange('user_b'); await settle(); });
    expect(f.rpc).toHaveBeenCalledWith('app_whatsapp_line_owner_save', { p_session: 'app_mine_sales', p_user: 'user_b' });
    expect(r.root.findByType(SearchPicker).props.value).toBe('user_b');
    await act(async () => { button(r, 'Save line draft').props.onClick(); await settle(); });
    expect(s.save).toHaveBeenCalledWith(expect.objectContaining({ owner_user_id: 'user_b', version: 3 }));
    await act(async () => { button(r, 'Open line for pairing').props.onClick(); await settle(); });
    expect(s.setPairing).toHaveBeenCalledWith(expect.objectContaining({ owner_user_id: 'user_b', version: 3 }), true);
  });

  it('holds the line\'s steps while the owner saves, and a refused owner leaves the line and its edits as they were', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const s = manager({});
    let finish!: (value: unknown) => void;
    f.rpc.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    const r = await mount(s);
    manage(r);
    await act(async () => { r.root.findByType(SearchPicker).props.onChange('user_b'); await settle(); });
    expect(button(r, 'Save line draft').props.disabled).toBe(true);
    expect(button(r, 'Open line for pairing').props.disabled).toBe(true);
    const label = field(r, 'Name in English');
    act(() => { label.props.onChange({ target: { value: 'Sales east' } }); });
    await act(async () => { finish({ data: null, error: { code: 'P0001', message: 'This member already has a WhatsApp line' } }); await settle(); });
    expect(button(r, 'Save line draft').props.disabled).toBe(false);
    expect(JSON.stringify(r.toJSON())).toContain('already has another WhatsApp line');
    expect(r.root.findByType(SearchPicker).props.value).toBe('__none__');
    await act(async () => { button(r, 'Save line draft').props.onClick(); await settle(); });
    expect(s.save).toHaveBeenCalledWith(expect.objectContaining({ owner_user_id: null, version: 2, label_en: 'Sales east' }));
    quiet.mockRestore();
  });

  it('offers the owner only once the line is saved as Sales', async () => {
    const s = manager({ purpose: 'operations' });
    const r = await mount(s);
    manage(r);
    expect(r.root.findAllByType(SearchPicker)).toHaveLength(0);
    const purpose = r.root.find((node) => node.props.role === 'radiogroup' && node.props['aria-label'] === 'Line purpose');
    const sales = purpose.find((node) => node.type === 'button' && nodeText(node) === 'Sales and customers');
    act(() => { sales.props.onClick(); });
    expect(r.root.findAllByType(SearchPicker)).toHaveLength(0);
    await act(async () => { button(r, 'Save line draft').props.onClick(); await settle(); });
    expect(s.save).toHaveBeenCalledWith(expect.objectContaining({ purpose: 'sales' }));
    expect(r.root.findAllByType(SearchPicker)).toHaveLength(1);
  });
});

describe('a new line never reuses another line’s internal name (nobody types it any more)', () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  const nodeText = (node: import('react-test-renderer').ReactTestInstance): string => node.children.map((child) => typeof child === 'string' ? child : nodeText(child)).join('');
  const button = (r: ReactTestRenderer, label: string) => r.root.find((node) => node.type === 'button' && nodeText(node).includes(label));
  const press = (r: ReactTestRenderer, label: string) => act(() => { button(r, label).props.onClick({ preventDefault() {} }); });
  afterEach(() => { setWhatsAppTenant(null); });

  it('counts the company prefix the save adds, and fills gaps', () => {
    expect(freeLineSession([], 'app_operations', 'mine')).toBe('app_mine_operations');
    expect(freeLineSession([{ session_name: 'app_mine_operations' }], 'app_operations', 'mine')).toBe('app_mine_operations_2');
    expect(freeLineSession([{ session_name: 'app_mine_sales' }, { session_name: 'app_mine_sales_2' }], 'app_mine_sales', 'mine')).toBe('app_mine_sales_3');
    expect(freeLineSession([{ session_name: 'app_operations' }, { session_name: 'app_operations_3' }], 'app_operations', null)).toBe('app_operations_2');
  });

  it('a second operations number and a second sales number each save under their own name', async () => {
    setWhatsAppTenant('mine');
    f.canConnect = true;
    const s = services();
    s.load = vi.fn(async () => [line({ pairing_enabled: false }), line({ session_name: 'app_mine_operations', purpose: 'operations', label_en: 'Ops', pairing_enabled: false })] as never);
    s.save = vi.fn(async (d: WhatsAppDraft) => ({ ...d, version: 1 }));
    let r!: ReactTestRenderer;
    await act(async () => { r = create(<WhatsAppSetupPanel services={s} />); await settle(); });
    press(r, 'Add another line');
    await act(async () => { button(r, 'Save line draft').props.onClick({ preventDefault() {} }); await settle(); });
    expect(s.save).toHaveBeenLastCalledWith(expect.objectContaining({ session_name: 'app_mine_operations_2', purpose: 'operations', version: 0 }));
    press(r, 'Add another line');
    const sales = r.root.find((node) => node.type === 'button' && node.props.role === 'radio' && nodeText(node) === 'Sales and customers');
    act(() => { sales.props.onClick(); });
    await act(async () => { button(r, 'Save line draft').props.onClick({ preventDefault() {} }); await settle(); });
    expect(s.save).toHaveBeenLastCalledWith(expect.objectContaining({ session_name: 'app_mine_sales_2', purpose: 'sales', version: 0 }));
    const names = (s.save as ReturnType<typeof vi.fn>).mock.calls.map(([draft]) => (draft as WhatsAppDraft).session_name);
    expect(new Set([...names, 'app_mine_sales', 'app_mine_operations']).size).toBe(names.length + 2);
  });
});
