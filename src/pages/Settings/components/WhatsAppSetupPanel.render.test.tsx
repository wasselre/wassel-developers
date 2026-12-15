import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, it, vi, beforeEach } from 'vitest';

const f = vi.hoisted(() => ({ canConnect: false, canAssign: false, status: 'ready' as string, rpc: vi.fn(), choicesFail: false }));
vi.mock('@/stores/appStore', () => ({ useAppStore: Object.assign((selector: (state: { language: string }) => unknown) => selector({ language: 'en' }), { getState: () => ({ loadWhatsAppNumbers: async () => undefined }) }) }));
vi.mock('@/lib/access/useAccess', () => ({
  useHas: (_kind: string, key: string) => (key === 'connections.manage' && f.canConnect) || (key === 'lines.assign' && f.canAssign),
  useAccessStore: (selector: (state: { status: string; me: null }) => unknown) => selector({ status: f.status, me: null }),
}));
// The owner picker reads only the people a line may belong to (app_whatsapp_line_owner_choices), never the Sales
// workspace configuration, which needs workspace settings access (RV, 15 Dec: 403 for the WhatsApp manager).
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: (name: string, ...args: unknown[]) => name === 'app_whatsapp_line_owner_choices'
  ? Promise.resolve(f.choicesFail ? { data: null, error: { code: '500', message: 'down' } } : { data: [{ user_id: 'user_b', name_en: 'Bader', name_ar: 'بدر' }], error: null })
  : f.rpc(name, ...args) } }));
vi.mock('@/lib/access/client', () => ({ loadWorkspaceConfig: () => { throw new Error('the owner picker must not read the workspace configuration'); } }));
vi.mock('@/lib/waha/client', () => ({ activateWahaLine: vi.fn() }));
vi.mock('./WahaConnectionCard', () => ({ default: () => null }));
// The standard picker draws in the browser; here it is its label and value.
vi.mock('@/components/ui/standard/SearchPicker', () => ({ SearchPicker: ({ label, value, valueLabel }: { label: string; value: string; valueLabel?: string }) => <div data-part="picker">{label}{value}{valueLabel}</div> }));
vi.mock('@/pages/Chats/components/WhatsAppReadiness', async (original) => ({ ...(await original<typeof import('@/pages/Chats/components/WhatsAppReadiness')>()), default: () => null }));

import WhatsAppSetupPanel, { setupLoadMessage, type SetupServices } from './WhatsAppSetupPanel';
import { WhatsAppSetupLoadError } from '@/lib/whatsappSetup/client';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { TextField } from '@/components/ui/standard/Field';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import type { WhatsAppDraft } from '@/lib/whatsappSetup/config';

const line = (patch: object = {}) => ({ session_name: 'app_mine_sales', expected_phone: '+966500000009', purpose: 'sales', label_ar: 'المبيعات', label_en: 'Sales',
  pairing_enabled: true, version: 2, provider: 'waha', owner_user_id: null, ...patch });
const services = (): SetupServices => ({ load: vi.fn(async () => []), loadLines: vi.fn(async () => [line(), line({ session_name: 'app_mine_ops', purpose: 'operations', label_en: 'Ops' })] as never), save: vi.fn(), setPairing: vi.fn(), activate: vi.fn() });
const text = async (s: SetupServices) => {
  let r: ReturnType<typeof create> | null = null;
  await act(async () => { r = create(<WhatsAppSetupPanel services={s} />); });
  return JSON.stringify(r!.toJSON());
};

// The standard pieces read the screen width; here the screen is a computer.
vi.stubGlobal('window', { ...globalThis, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });

beforeEach(() => { f.canConnect = false; f.canAssign = false; f.status = 'ready'; f.rpc.mockReset(); f.choicesFail = false; });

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
  it('loads it for holders of connections.manage', async () => {
    f.canConnect = true;
    const s = services();
    const out = await text(s);
    expect(s.load).toHaveBeenCalledTimes(1);
    expect(out).toContain('Save line draft');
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
  it('names a stored owner who is no longer in Sales, never as an unavailable selection', async () => {
    f.canAssign = true;
    const s = services();
    s.loadLines = vi.fn(async () => [line({ owner_user_id: 'user_gone' })] as never);
    const out = await text(s);
    expect(out).toContain('The owner is no longer active in Sales');
  });
  it('says the salespeople could not load, offers a retry, and never shows a stored owner as unavailable (review UI-1)', async () => {
    f.canAssign = true;
    f.choicesFail = true;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const out = await text(services());
    expect(out).toContain('The salespeople could not load');
    expect(out).toContain('Set; the name could not load');
    expect(out).not.toContain('Selection unavailable');
  });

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
    await act(async () => { r.root.findByType(SearchPicker).props.onChange('user_b'); await settle(); });
    expect(button(r, 'Save line draft').props.disabled).toBe(true);
    expect(button(r, 'Open line for pairing').props.disabled).toBe(true);
    const label = r.root.find((node) => node.type === TextField && node.props.label === 'English label');
    act(() => { label.props.onChange('Sales east'); });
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
    expect(r.root.findAllByType(SearchPicker)).toHaveLength(0);
    const purpose = r.root.find((node) => node.type === ChoiceButtons && node.props.label === 'Line purpose');
    act(() => { purpose.props.onChange('sales'); });
    expect(r.root.findAllByType(SearchPicker)).toHaveLength(0);
    await act(async () => { button(r, 'Save line draft').props.onClick(); await settle(); });
    expect(s.save).toHaveBeenCalledWith(expect.objectContaining({ purpose: 'sales' }));
    expect(r.root.findAllByType(SearchPicker)).toHaveLength(1);
  });
});

describe('constant view (owner UI rule 3, P13.S4.6)', () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  it('shows every line step at once, each greyed with its reason until it can be used', async () => {
    f.canConnect = true;
    const s = services();
    s.load = vi.fn(async () => [line({ pairing_enabled: false })] as never);
    let r!: ReactTestRenderer;
    await act(async () => { r = create(<WhatsAppSetupPanel services={s} />); await settle(); });
    const out = JSON.stringify(r.toJSON());
    for (const control of ['Save line draft', 'Open line for pairing', 'Confirm link and activate line', 'Pause line']) expect(out).toContain(control);
    expect(out).toContain('Open the line for pairing and link the phone first');
    expect(out).toContain('The line is not open');
    // The next step names the action and why (W2), and the old purple header is gone.
    expect(out).toContain('Open the line for pairing');
    expect(out).not.toContain('Live connection status below');
  });
});
