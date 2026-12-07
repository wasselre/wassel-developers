/** The assistant's delivery on a dead line: the row goes back to waiting, recorded as nothing. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

const f = vi.hoisted(() => {
  class LineDown extends Error {}
  return { LineDown, readLine: vi.fn(), sendOnLine: vi.fn(), registered: vi.fn(), verify: vi.fn(), upsert: vi.fn(), bump: vi.fn() };
});
vi.mock('../whatsappGateway.js', () => ({ readLine: f.readLine, sendOnLine: f.sendOnLine, uploadFile: vi.fn(), WhatsAppLineDownError: f.LineDown }));
vi.mock('../whatsappConnection.js', () => ({ requireRegisteredSession: f.registered, verifyPairedIdentity: f.verify }));
vi.mock('../companyProfile.js', async () => ({ loadCompanyProfile: async () => (await import('../../../src/lib/companyProfile/format.js')).EMPTY_COMPANY_PROFILE }));
vi.mock('../chatIngest.js', () => ({ upsertChatMessage: f.upsert, bumpConversationRecord: f.bump, uuidV5FromWidSync: () => 'chat' }));
vi.mock('../../../config/runtimeBindings.js', async (importOriginal) => ({
  ...(await importOriginal()),
  whatsappAgent: { enabled: true, providerEnabled: true, sendingEnabled: true },
  whatsapp: { aiRepliesEnabled: true, sendingEnabled: true },
}));
import { deliverAgentOnce } from './runtime.js';
import { handoverLine } from '../../../src/lib/whatsappAgent/settings.js';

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
  it.each(['line_down', 'line_paused_billing', 'new_contact_cap'])('waits with nothing recorded when the last check blocks for %s', async (why) => {
    const db = database({ app_wa_agent_delivery_ready: false, app_whatsapp_line_down_state: null, app_wa_agent_block: why });
    await expect(deliverAgentOnce(db.svc)).resolves.toEqual({ sent: false, reason: why });
    expect(db.args('app_wa_agent_block')).toEqual({ p_session: 'app_sales', p_chat: '966500000001@c.us', p_delivery: true, p_handoff: false });
    expect(db.names()).toContain('app_wa_agent_delivery_release');
    expect(db.names()).not.toContain('app_wa_agent_delivery_finish');
    expect(f.sendOnLine).not.toHaveBeenCalled();
  });
  it.each(['human', 'opted_out', 'restricted_new_contact'])('still fails when the last check blocks for %s', async (why) => {
    const db = database({ app_wa_agent_delivery_ready: false, app_whatsapp_line_down_state: null, app_wa_agent_block: why });
    await expect(deliverAgentOnce(db.svc)).resolves.toEqual({ sent: false, reason: 'pre_send_failed' });
    expect(db.names()).not.toContain('app_wa_agent_delivery_release');
  });
  it("sends a handover's own acknowledgement as one, so a person having the chat does not hold it", async () => {
    f.registered.mockResolvedValue({ expected_phone: '+966500000000' });
    const db = database({ app_wa_agent_delivery_claim: { ...delivery, payload: { kind: 'text', text: 'Hello', handoff_ack: true } } });
    await expect(deliverAgentOnce(db.svc)).resolves.toEqual({ sent: true });
    expect(f.sendOnLine).toHaveBeenCalledWith(expect.objectContaining({ delivery: true, handoff: true }));
  });
  it('writes the reply limit’s handover line at delivery, in the chat’s language, from the company’s rules', async () => {
    for (const language of ['ar', 'en'] as const) {
      f.sendOnLine.mockClear();
      const db = database({
        app_wa_agent_delivery_claim: { ...delivery, payload: { kind: 'text', fixed: 'handover', handoff_ack: true, language } },
        app_wa_agent_delivery_policy: { settings: {}, rules: null },
      });
      await expect(deliverAgentOnce(db.svc)).resolves.toEqual({ sent: true });
      expect(db.args('app_wa_agent_delivery_policy')).toEqual({ p_id: 'o1', p_token: 't1' });
      expect(f.sendOnLine).toHaveBeenCalledWith(expect.objectContaining({ body: handoverLine(language), handoff: true, delivery: true }));
    }
  });
  it('sends a company’s own handover line when it set one', async () => {
    const db = database({
      app_wa_agent_delivery_claim: { ...delivery, payload: { kind: 'text', fixed: 'handover', handoff_ack: true, language: 'ar' } },
      app_wa_agent_delivery_policy: { settings: {}, rules: { rules: { lines: { handover_ar: 'زميلنا بيرد عليك قريب.' } } } },
    });
    await deliverAgentOnce(db.svc);
    expect(f.sendOnLine).toHaveBeenCalledWith(expect.objectContaining({ body: 'زميلنا بيرد عليك قريب.' }));
  });
  it('sends any other reply as a plain delivery', async () => {
    const db = database();
    await deliverAgentOnce(db.svc);
    expect(f.sendOnLine).toHaveBeenCalledWith(expect.objectContaining({ delivery: true, handoff: false }));
  });
  it('cancels a reply the chat moved past instead of failing it', async () => {
    const db = database({ app_wa_agent_delivery_ready: false, app_whatsapp_line_down_state: null, app_wa_agent_block: null, app_wa_agent_delivery_supersede: true });
    await expect(deliverAgentOnce(db.svc)).resolves.toEqual({ sent: false, reason: 'superseded' });
    expect(db.args('app_wa_agent_delivery_supersede')).toEqual({ p_id: 'o1', p_token: 't1' });
    expect(db.names()).not.toContain('app_wa_agent_delivery_finish');
    expect(f.sendOnLine).not.toHaveBeenCalled();
  });
  it('fails as before where the public block check is not installed yet', async () => {
    const db = database({ app_wa_agent_delivery_ready: false, app_whatsapp_line_down_state: null });
    const rpc = db.svc.rpc as unknown as ReturnType<typeof vi.fn>;
    const inner = rpc.getMockImplementation()!;
    rpc.mockImplementation(async (name: string, args?: Record<string, unknown>) => (name === 'app_wa_agent_block'
      ? { data: null, error: { message: 'Could not find the function public.app_wa_agent_block' } }
      : inner(name, args)));
    await expect(deliverAgentOnce(db.svc)).resolves.toEqual({ sent: false, reason: 'pre_send_failed' });
  });
  it.each(['line_paused_billing', 'new_contact_cap', 'line_down'])('releases a send the gateway parks as waiting (%s), never uncertain', async (why) => {
    f.sendOnLine.mockResolvedValue({ status: 'waiting', reason: why });
    const db = database();
    await expect(deliverAgentOnce(db.svc)).resolves.toEqual({ sent: false, reason: why });
    expect(db.names()).toContain('app_wa_agent_delivery_release');
    expect(db.names()).not.toContain('app_wa_agent_delivery_finish');
    expect(f.upsert).not.toHaveBeenCalled();
  });
  it('a receipt with no provider id is still uncertain, not a wait', async () => {
    f.sendOnLine.mockResolvedValue({});
    const db = database();
    await expect(deliverAgentOnce(db.svc)).resolves.toEqual({ sent: false, reason: 'delivery_uncertain_or_post_send_reconcile_failed' });
    expect(db.args('app_wa_agent_delivery_finish')).toMatchObject({ p_uncertain: true });
  });
  it('sends as before on a line that is up', async () => {
    const db = database();
    await expect(deliverAgentOnce(db.svc)).resolves.toEqual({ sent: true });
    expect(db.names()).not.toContain('app_wa_agent_delivery_release');
  });
});
