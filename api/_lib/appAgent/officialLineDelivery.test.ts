/** The assistant's delivery on an official (Meta Cloud API) line: Meta, not the WAHA server, says whether it is up. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

const f = vi.hoisted(() => {
  class LineDown extends Error {}
  return { LineDown, readLine: vi.fn(), sendOnLine: vi.fn(), cloudLine: vi.fn(), registered: vi.fn(), verify: vi.fn(), upsert: vi.fn(), bump: vi.fn() };
});
vi.mock('../whatsappGateway.js', () => ({ readLine: f.readLine, sendOnLine: f.sendOnLine, uploadFile: vi.fn(), WhatsAppLineDownError: f.LineDown }));
vi.mock('../whatsappCloud/lines.js', () => ({ cloudLineForSend: f.cloudLine }));
vi.mock('../whatsappConnection.js', () => ({ requireRegisteredSession: f.registered, verifyPairedIdentity: f.verify }));
vi.mock('../chatIngest.js', () => ({ upsertChatMessage: f.upsert, bumpConversationRecord: f.bump, uuidV5FromWidSync: () => 'chat' }));
vi.mock('../../../config/runtimeBindings.js', async (importOriginal) => ({
  ...(await importOriginal()),
  whatsappAgent: { enabled: true, providerEnabled: true, sendingEnabled: true },
  whatsapp: { aiRepliesEnabled: true, sendingEnabled: true },
}));
import { deliverAgentOnce, DELIVERY_WAIT_REASONS } from './runtime.js';

const delivery = { id: 'o1', token: 't1', session: 'app_official', chat_wid: '966500000001@c.us', payload: { kind: 'text', text: 'Hello' } };
const official = { session: 'app_official', phoneNumberId: 'number-1', wabaId: 'account', purpose: 'sales', expectedPhone: '+966500000000', open: true, active: true };
function database(answers: Record<string, unknown> = {}) {
  const calls: string[] = [];
  const svc = {
    rpc: vi.fn(async (name: string) => {
      calls.push(name);
      const data = name === 'app_wa_agent_delivery_claim' ? delivery : name === 'app_wa_agent_delivery_ready' ? true : name === 'app_wa_agent_delivery_release' ? true : null;
      return { data: name in answers ? answers[name] : data, error: null };
    }),
    from: () => ({ update: () => ({ eq: async () => ({ error: null }) }) }),
  } as unknown as SupabaseClient;
  return { svc, names: () => calls };
}

beforeEach(() => {
  vi.clearAllMocks();
  f.registered.mockResolvedValue({ expected_phone: '+966500000000' });
  // An official line has no WAHA session: the WAHA server answers NOT_FOUND for it.
  f.readLine.mockResolvedValue({ name: 'app_official', status: 'NOT_FOUND', me: null, activityTs: null });
  f.cloudLine.mockResolvedValue(official);
  f.sendOnLine.mockResolvedValue({ wid: 'wamid.out-1' });
  f.upsert.mockResolvedValue({ isNew: true });
});

describe('a delivery on an official line', () => {
  it('is sent on that same line, never parked as line_down because WAHA does not know it', async () => {
    const db = database();
    await expect(deliverAgentOnce(db.svc)).resolves.toEqual({ sent: true });
    expect(f.readLine).not.toHaveBeenCalled();
    expect(f.sendOnLine).toHaveBeenCalledWith(expect.objectContaining({ deviceId: 'app_official', phone: '966500000001@c.us', reference: 'ai:o1' }));
    expect(db.names()).toContain('app_wa_agent_delivery_finish');
    expect(db.names()).not.toContain('app_wa_agent_delivery_release');
  });
  it.each([['not active at Meta yet', { active: false }], ['closed in Settings', { open: false }]])('waits as line_down when the official line is %s', async (_why, change) => {
    f.cloudLine.mockResolvedValue({ ...official, ...change });
    const db = database();
    await expect(deliverAgentOnce(db.svc)).resolves.toEqual({ sent: false, reason: 'line_down' });
    expect(f.sendOnLine).not.toHaveBeenCalled();
    expect(db.names()).toContain('app_wa_agent_delivery_release');
    expect(db.names()).not.toContain('app_wa_agent_delivery_finish');
  });
  it('still goes through the single safety check and waits when it parks the send', async () => {
    f.sendOnLine.mockResolvedValue({ status: 'waiting', reason: 'line_paused_billing' });
    const db = database();
    await expect(deliverAgentOnce(db.svc)).resolves.toEqual({ sent: false, reason: 'line_paused_billing' });
    expect(db.names()).toContain('app_wa_agent_delivery_release');
  });
  // Decision (A4): Meta's 24-hour window is not a wait. Only the customer writing again reopens it,
  // and that message starts a new turn with a fresh reply, so a held one would go out stale.
  it('fails visibly, never waits, when the last check says the 24-hour window has closed', async () => {
    expect(DELIVERY_WAIT_REASONS.has('window_closed')).toBe(false);
    const db = database({ app_wa_agent_delivery_ready: false, app_whatsapp_line_down_state: null, app_wa_agent_block: 'window_closed' });
    await expect(deliverAgentOnce(db.svc)).resolves.toEqual({ sent: false, reason: 'pre_send_failed' });
    expect(f.sendOnLine).not.toHaveBeenCalled();
    expect(db.names()).toContain('app_wa_agent_delivery_finish');
    expect(db.names()).not.toContain('app_wa_agent_delivery_release');
  });
  it('waits, never uncertain, when Meta refuses the line itself', async () => {
    f.sendOnLine.mockRejectedValue(new f.LineDown('app_official is down (FAILED)'));
    const db = database();
    await expect(deliverAgentOnce(db.svc)).resolves.toEqual({ sent: false, reason: 'line_down' });
    expect(db.names()).toContain('app_wa_agent_delivery_release');
    expect(db.names()).not.toContain('app_wa_agent_delivery_finish');
  });
  it('a WAHA line is still asked about on the WAHA server', async () => {
    f.cloudLine.mockResolvedValue(null);
    f.readLine.mockResolvedValue({ name: 'app_official', status: 'WORKING', me: { id: '966500000000@c.us' }, activityTs: null });
    await expect(deliverAgentOnce(database().svc)).resolves.toEqual({ sent: true });
    expect(f.readLine).toHaveBeenCalledWith('app_official', 'delivery', 2);
    expect(f.verify).toHaveBeenCalled();
  });
});
