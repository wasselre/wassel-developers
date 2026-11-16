import { act, create } from 'react-test-renderer';
import { describe, expect, it, vi, beforeEach } from 'vitest';

const f = vi.hoisted(() => ({ canConnect: false, status: 'ready' as string }));
vi.mock('@/stores/appStore', () => ({ useAppStore: Object.assign((selector: (state: { language: string }) => unknown) => selector({ language: 'en' }), { getState: () => ({ loadWhatsAppNumbers: async () => undefined }) }) }));
vi.mock('@/lib/access/useAccess', () => ({
  useHas: (_kind: string, key: string) => key === 'connections.manage' && f.canConnect,
  useAccessStore: (selector: (state: { status: string; me: null }) => unknown) => selector({ status: f.status, me: null }),
}));
vi.mock('@/lib/supabase', () => ({ supabase: null }));
vi.mock('@/lib/access/client', () => ({ loadWorkspaceConfig: vi.fn() }));
vi.mock('@/lib/waha/client', () => ({ activateWahaLine: vi.fn() }));
vi.mock('./WahaConnectionCard', () => ({ default: () => null }));
vi.mock('@/pages/Chats/components/WhatsAppReadiness', () => ({ default: () => null }));

import WhatsAppSetupPanel, { setupLoadMessage, type SetupServices } from './WhatsAppSetupPanel';
import { WhatsAppSetupLoadError } from '@/lib/whatsappSetup/client';

const services = (): SetupServices => ({ load: vi.fn(async () => []), save: vi.fn(), setPairing: vi.fn(), activate: vi.fn() });
const text = async (s: SetupServices) => {
  let r: ReturnType<typeof create> | null = null;
  await act(async () => { r = create(<WhatsAppSetupPanel services={s} />); });
  return JSON.stringify(r!.toJSON());
};

beforeEach(() => { f.canConnect = false; f.status = 'ready'; });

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
});
