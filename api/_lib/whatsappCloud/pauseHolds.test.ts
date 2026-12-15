// Pausing an official line holds its work (docs/whatsapp/workspace.md "Pausing a line"): a broadcast recipient goes
// back to wait instead of failing, and a flow run keeps its place with the customer's answer kept for resuming.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({ rpc: vi.fn(), updates: [] as Array<{ table: string; patch: Record<string, unknown> }>, rows: {} as Record<string, unknown>, line: vi.fn(), send: vi.fn() }));

/** A small stand-in for the service client: reads answer from `f.rows[table]`, updates are recorded. */
function from(table: string) {
  let patch: Record<string, unknown> | null = null;
  const chain: Record<string, unknown> = {
    select: () => chain, eq: () => chain, in: () => chain, gte: () => chain, order: () => chain, limit: () => chain,
    update: (p: Record<string, unknown>) => { patch = p; return chain; },
    maybeSingle: async () => ({ data: f.rows[table] ?? null, error: null }),
    then: (resolve: (v: unknown) => unknown) => { if (patch) f.updates.push({ table, patch }); return Promise.resolve({ data: null, error: null }).then(resolve); },
  };
  return chain;
}
vi.mock('../supabaseServer.js', () => ({ getServiceSupabase: () => ({ rpc: f.rpc, from }) }));
vi.mock('./lines.js', () => ({ cloudLineBySession: f.line }));
vi.mock('./send.js', () => ({ sendCloudTemplate: f.send, sendCloudMessage: f.send, sendCloudButtons: f.send, sendCloudList: f.send, sendOnCloudLine: f.send }));
vi.mock('../whatsappSendAuth.js', () => ({ recordOutboundMessage: vi.fn() }));
vi.mock('../../../src/lib/isolation/whatsappCloud.js', async (original) => ({
  ...(await original<typeof import('../../../src/lib/isolation/whatsappCloud.js')>()),
  whatsappCloudCapability: { flowsEnabled: true, broadcastsEnabled: true, sendingEnabled: true, templateSendingEnabled: true, inboundEnabled: true },
}));

import { sendDueBroadcasts } from './broadcasts';
import { advanceRun, runDueFlows } from './flows';

const paused = { session: 'app_official', phoneNumberId: '1', open: false, active: false };

beforeEach(() => {
  f.rpc.mockReset(); f.updates = []; f.rows = {}; f.line.mockReset(); f.send.mockReset();
});

describe('a paused line holds its broadcast', () => {
  it('puts the recipient back to wait, never failed, and sends nothing', async () => {
    f.line.mockResolvedValue(paused);
    f.rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => {
      if (name === 'app_whatsapp_broadcast_claim') return { data: f.rpc.mock.calls.filter(([n]) => n === name).length === 1
        ? [{ broadcast_id: 'b1', chat_wid: '966511111111@c.us', name: null, session_name: 'app_official', template_name: 'offer', template_language: 'ar', params: [] }] : [], error: null };
      return { data: args, error: null };
    });
    const turn = await sendDueBroadcasts();
    expect(turn).toEqual({ sent: 0, failed: 0, retried: 1 });
    expect(f.rpc).toHaveBeenCalledWith('app_whatsapp_broadcast_sent', expect.objectContaining({ p_retry: true, p_error: null }));
    expect(f.send).not.toHaveBeenCalled();
  });

  it('still fails a recipient whose line no longer exists', async () => {
    f.line.mockResolvedValue(null);
    f.rpc.mockImplementation(async (name: string) => name === 'app_whatsapp_broadcast_claim'
      ? { data: f.rpc.mock.calls.filter(([n]) => n === name).length === 1 ? [{ broadcast_id: 'b1', chat_wid: '966511111111@c.us', name: null, session_name: 'app_gone', template_name: 'offer', template_language: 'ar', params: [] }] : [], error: null }
      : { data: null, error: null });
    expect((await sendDueBroadcasts()).failed).toBe(1);
  });
});

describe('a paused line holds its flow run', () => {
  const run = { id: 'r1', flow_id: 'f1', session_name: 'app_official', chat_wid: '966511111111@c.us', chat_record_id: null, contact_name: null, status: 'waiting_reply', state: {}, lease_token: 't1' };
  it("keeps the customer's answer and the run's place, ending nothing", async () => {
    f.rows = { app_whatsapp_flow_runs: run, app_whatsapp_flows: { id: 'f1', status: 'active', published_graph: { version: 1, start: null, nodes: [] } } };
    f.line.mockResolvedValue(paused);
    await advanceRun('r1', 't1', { type: 'reply', text: 'نعم', choiceId: null });
    const patch = f.updates.find((u) => u.table === 'app_whatsapp_flow_runs')!.patch;
    expect(patch).toMatchObject({ last_error: 'line_paused', held_input: { type: 'reply', text: 'نعم', choiceId: null } });
    expect(patch).not.toHaveProperty('status');
    expect(patch).not.toHaveProperty('ended_at');
    expect(f.send).not.toHaveBeenCalled();
  });

  it('a started run waits to be taken on resuming', async () => {
    f.rows = { app_whatsapp_flow_runs: { ...run, status: 'running' }, app_whatsapp_flows: { id: 'f1', status: 'active', published_graph: { version: 1, start: null, nodes: [] } } };
    f.line.mockResolvedValue(paused);
    await advanceRun('r1', 't1', { type: 'none' });
    const patch = f.updates.find((u) => u.table === 'app_whatsapp_flow_runs')!.patch;
    expect(patch.wake_at).toEqual(expect.any(String));
    expect(patch).not.toHaveProperty('held_input');
  });

  it('on resuming, the timer hands the kept answer to the run, once', async () => {
    f.rpc.mockResolvedValue({ data: [{ id: 'r1', lease_token: 't1' }], error: null });
    f.rows = { app_whatsapp_flow_runs: { ...run, held_input: { type: 'reply', text: 'نعم', choiceId: null } }, app_whatsapp_flows: null };
    f.line.mockResolvedValue({ ...paused, open: true, active: true });
    await runDueFlows();
    expect(f.updates[0]).toEqual({ table: 'app_whatsapp_flow_runs', patch: { held_input: null } });
  });
});
