/** The assistant's delivery on a dead line: the row goes back to waiting, recorded as nothing. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

const f = vi.hoisted(() => {
  class LineDown extends Error {}
  return { LineDown, readLine: vi.fn(), sendOnLine: vi.fn(), registered: vi.fn(), verify: vi.fn(), upsert: vi.fn(), bump: vi.fn() };
});
vi.mock('../whatsappGateway.js', () => ({ readLine: f.readLine, sendOnLine: f.sendOnLine, uploadFile: vi.fn(), WhatsAppLineDownError: f.LineDown }));
vi.mock('../whatsappConnection.js', () => ({ requireRegisteredSession: f.registered, verifyPairedIdentity: f.verify }));
vi.mock('../chatIngest.js', () => ({ upsertChatMessage: f.upsert, bumpConversationRecord: f.bump, uuidV5FromWidSync: () => 'chat' }));
vi.mock('../../../config/runtimeBindings.js', async (importOriginal) => ({
  ...(await importOriginal()),
  whatsappAgent: { enabled: true, providerEnabled: true, sendingEnabled: true },
  whatsapp: { aiRepliesEnabled: true, sendingEnabled: true },
}));
import { deliverAgentOnce } from './runtime.js';

const delivery = { id: 'o1', token: 't1', session: 'app_sales', chat_wid: '966500000001@c.us', payload: { kind: 'text', text: 'Hello' } };
function database(answers: Record<string, unknown> = {}) {
  const calls: Array<[string, Record<string, unknown>]> = [];
  const svc = {
    rpc: vi.fn(async (name: string, args: Record<string, unknown> = {}) => {
      calls.push([name, args]);
      const data = name === 'app_wa_agent_delivery_claim' ? delivery : name === 'app_wa_agent_delivery_ready' ? true : name === 'app_wa_agent_delivery_release' ? true : null;
      return { data: name in answers ? answers[name] : data, error: null };
    }),
    from: () => ({ update: () => ({ eq: async () => ({ error: null }) }) }),
  } as unknown as SupabaseClient;
  return { svc, names: () => calls.map(([name]) => name), args: (name: string) => calls.find(([n]) => n === name)?.[1] };
}

beforeEach(() => {
  vi.clearAllMocks();
  f.registered.mockResolvedValue({ expected_phone: '+966500000000' });
  f.readLine.mockResolvedValue({ name: 'app_sales', status: 'WORKING', me: { id: '966500000000@c.us' }, activityTs: null });
  f.sendOnLine.mockResolvedValue({ wid: 'wid-1' });
  f.upsert.mockResolvedValue({ isNew: true });
});

describe('a delivery on a dead line', () => {
  it('goes back to waiting when the gateway says the line is down, and nothing is sent or failed', async () => {
    f.readLine.mockResolvedValue({ name: 'app_sales', status: 'SCAN_QR_CODE', me: null, activityTs: null });
    const db = database();
    await expect(deliverAgentOnce(db.svc)).resolves.toEqual({ sent: false, reason: 'line_down' });
    expect(f.readLine).toHaveBeenCalledWith('app_sales', 'delivery', 2);
    expect(db.args('app_wa_agent_delivery_release')).toEqual({ p_id: 'o1', p_token: 't1' });
    expect(db.names()).not.toContain('app_wa_agent_delivery_finish');
    expect(f.sendOnLine).not.toHaveBeenCalled();
  });
  it('waits when the gateway cannot be reached', async () => {
    f.readLine.mockResolvedValue({ name: 'app_sales', status: 'UNREACHABLE', me: null, activityTs: null });
    const db = database();
    await expect(deliverAgentOnce(db.svc)).resolves.toMatchObject({ reason: 'line_down' });
    expect(db.names()).not.toContain('app_wa_agent_delivery_finish');
  });
  it('waits when the line died between the claim and the last check', async () => {
    const db = database({ app_wa_agent_delivery_ready: false, app_whatsapp_line_down_state: { session_name: 'app_sales' } });
    await expect(deliverAgentOnce(db.svc)).resolves.toMatchObject({ reason: 'line_down' });
    expect(db.names()).toContain('app_wa_agent_delivery_release');
    expect(db.names()).not.toContain('app_wa_agent_delivery_finish');
    expect(f.sendOnLine).not.toHaveBeenCalled();
  });
  it('still fails for any other reason the last check says no', async () => {
    const db = database({ app_wa_agent_delivery_ready: false, app_whatsapp_line_down_state: null });
    await expect(deliverAgentOnce(db.svc)).resolves.toEqual({ sent: false, reason: 'pre_send_failed' });
    expect(db.args('app_wa_agent_delivery_finish')).toMatchObject({ p_provider: null, p_uncertain: false });
    expect(db.names()).not.toContain('app_wa_agent_delivery_release');
  });
  it('waits when the gateway refused the send: it never left, so it is not uncertain', async () => {
    f.sendOnLine.mockRejectedValue(new f.LineDown('down'));
    const db = database();
    await expect(deliverAgentOnce(db.svc)).resolves.toMatchObject({ reason: 'line_down' });
    expect(db.names()).toContain('app_wa_agent_delivery_release');
    expect(db.names()).not.toContain('app_wa_agent_delivery_finish');
  });
  it('stays uncertain when the send got no answer: it may have gone, and is never resent', async () => {
    f.sendOnLine.mockRejectedValue(new TypeError('fetch failed'));
    const db = database();
    await expect(deliverAgentOnce(db.svc)).resolves.toEqual({ sent: false, reason: 'delivery_uncertain_or_post_send_reconcile_failed' });
    expect(db.args('app_wa_agent_delivery_finish')).toMatchObject({ p_uncertain: true });
    expect(db.names()).not.toContain('app_wa_agent_delivery_release');
  });
  it('sends as before on a line that is up', async () => {
    const db = database();
    await expect(deliverAgentOnce(db.svc)).resolves.toEqual({ sent: true });
    expect(db.names()).not.toContain('app_wa_agent_delivery_release');
  });
});
