import { act, create } from 'react-test-renderer';
import { describe, expect, it, vi, beforeEach } from 'vitest';

const f = vi.hoisted(() => ({ canConnect: false, canAssign: false, status: 'ready' as string }));
vi.mock('@/stores/appStore', () => ({ useAppStore: Object.assign((selector: (state: { language: string }) => unknown) => selector({ language: 'en' }), { getState: () => ({ loadWhatsAppNumbers: async () => undefined }) }) }));
vi.mock('@/lib/access/useAccess', () => ({
  useHas: (_kind: string, key: string) => (key === 'connections.manage' && f.canConnect) || (key === 'lines.assign' && f.canAssign),
  useAccessStore: (selector: (state: { status: string; me: null }) => unknown) => selector({ status: f.status, me: null }),
}));
vi.mock('@/lib/supabase', () => ({ supabase: null }));
vi.mock('@/lib/access/client', () => ({ loadWorkspaceConfig: vi.fn() }));
vi.mock('@/lib/waha/client', () => ({ activateWahaLine: vi.fn() }));
vi.mock('./WahaConnectionCard', () => ({ default: () => null }));
// The standard picker draws in the browser; here it is its label and value.
vi.mock('@/components/ui/standard/SearchPicker', () => ({ SearchPicker: ({ label, value }: { label: string; value: string }) => <div data-part="picker">{label}{value}</div> }));
vi.mock('@/pages/Chats/components/WhatsAppReadiness', () => ({ default: () => null }));

import WhatsAppSetupPanel, { setupLoadMessage, type SetupServices } from './WhatsAppSetupPanel';
import { WhatsAppSetupLoadError } from '@/lib/whatsappSetup/client';

const line = (patch: object = {}) => ({ session_name: 'app_mine_sales', expected_phone: '+966500000009', purpose: 'sales', label_ar: 'المبيعات', label_en: 'Sales',
  pairing_enabled: true, version: 2, provider: 'waha', owner_user_id: null, ...patch });
const services = (): SetupServices => ({ load: vi.fn(async () => []), loadLines: vi.fn(async () => [line(), line({ session_name: 'app_mine_ops', purpose: 'operations', label_en: 'Ops' })] as never), save: vi.fn(), setPairing: vi.fn(), activate: vi.fn() });
const text = async (s: SetupServices) => {
  let r: ReturnType<typeof create> | null = null;
  await act(async () => { r = create(<WhatsAppSetupPanel services={s} />); });
  return JSON.stringify(r!.toJSON());
};

beforeEach(() => { f.canConnect = false; f.canAssign = false; f.status = 'ready'; });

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
