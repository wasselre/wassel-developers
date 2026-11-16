import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({ rpc: vi.fn(), getSession: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: f.rpc, auth: { getSession: f.getSession } } }));

import { loadWhatsAppDrafts, saveWhatsAppDraft } from './client';
import { emptySalesDraft, setWhatsAppTenant, type WhatsAppDraft } from './config';

const draft = (patch: Partial<WhatsAppDraft> = {}): WhatsAppDraft => ({
  session_name: 'app_sales', expected_phone: null, purpose: 'sales', label_ar: 'المبيعات', label_en: 'Sales',
  pairing_enabled: false, version: 0, ...patch,
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ tenant: 'mine' })));
  f.getSession.mockResolvedValue({ data: { session: { access_token: 'fixture-user-token' } }, error: null });
  f.rpc.mockImplementation(async (name: string, args?: { p_draft?: WhatsAppDraft }) => ({
    data: name === 'app_whatsapp_save_draft' ? { ...args?.p_draft, version: 1 } : [], error: null,
  }));
});
afterEach(() => {
  setWhatsAppTenant(null);
  vi.unstubAllGlobals();
});

describe('tenant supplied by the session endpoint', () => {
  it('loads the tenant before proposing an empty sales draft', async () => {
    await expect(loadWhatsAppDrafts()).resolves.toEqual([]);
    expect(emptySalesDraft().session_name).toBe('app_mine_sales');
    expect(fetch).toHaveBeenCalledWith('/api/whatsapp/session?mode=tenant', {
      cache: 'no-store', headers: { Authorization: 'Bearer fixture-user-token' },
    });
  });

  it('prefixes a new operations draft without a browser environment variable', async () => {
    await saveWhatsAppDraft(draft({ session_name: 'app_operations', purpose: 'operations' }));
    expect(f.rpc).toHaveBeenCalledWith('app_whatsapp_save_draft', {
      p_draft: expect.objectContaining({ session_name: 'app_mine_operations', version: 0 }),
    });
  });

  it('never rewrites an existing saved session name', async () => {
    await saveWhatsAppDraft(draft({ session_name: 'app_sales', version: 3 }));
    expect(fetch).not.toHaveBeenCalled();
    expect(f.rpc).toHaveBeenCalledWith('app_whatsapp_save_draft', {
      p_draft: expect.objectContaining({ session_name: 'app_sales', version: 3 }),
    });
  });

  it('does not save a new legacy name if the server tenant is invalid', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ tenant: 'INVALID' })));
    await expect(saveWhatsAppDraft(draft())).rejects.toThrow(/invalid WhatsApp tenant/);
    expect(f.rpc).not.toHaveBeenCalled();
  });
});

describe('why the setup could not be read', () => {
  it('a refused tenant read is "not allowed"', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: 'no' }, { status: 403 })));
    await expect(loadWhatsAppDrafts()).rejects.toMatchObject({ problem: 'not_allowed' });
  });
  it('a refused setup read is "not allowed"; a missing function is "not set up"', async () => {
    f.rpc.mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'x' } });
    await expect(loadWhatsAppDrafts()).rejects.toMatchObject({ problem: 'not_allowed' });
    f.rpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'x' } });
    await expect(loadWhatsAppDrafts()).rejects.toMatchObject({ problem: 'not_set_up' });
    f.rpc.mockResolvedValueOnce({ data: null, error: { code: 'XX000', message: 'x' } });
    await expect(loadWhatsAppDrafts()).rejects.toMatchObject({ problem: 'unavailable' });
  });
  it('a server failure on the tenant is "unavailable"', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: 'boom' }, { status: 500 })));
    await expect(loadWhatsAppDrafts()).rejects.toMatchObject({ problem: 'unavailable' });
  });
});
