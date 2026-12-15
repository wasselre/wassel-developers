// Pausing an official line holds its work (docs/whatsapp/workspace.md "Pausing a line"): a broadcast recipient goes
// back to wait instead of failing, and a flow run keeps its place with the customer's answer kept for resuming.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({ rpc: vi.fn(), updates: [] as Array<{ table: string; patch: Record<string, unknown> }>, rows: {} as Record<string, unknown>, lists: {} as Record<string, unknown[]>, line: vi.fn(), send: vi.fn() }));

/** A small stand-in for the service client: reads answer from `f.rows[table]`, updates are recorded. */
function from(table: string) {
  let patch: Record<string, unknown> | null = null;
  const chain: Record<string, unknown> = {
    select: () => chain, eq: () => chain, in: () => chain, gte: () => chain, order: () => chain, limit: () => chain,
    update: (p: Record<string, unknown>) => { patch = p; return chain; },
    maybeSingle: async () => ({ data: f.rows[table] ?? null, error: null }),
    then: (resolve: (v: unknown) => unknown) => { if (patch) f.updates.push({ table, patch }); return Promise.resolve({ data: patch ? null : f.lists[table] ?? [], error: null }).then(resolve); },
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
import { advanceRun, flowsOnInbound, runDueFlows } from './flows';

const paused = { session: 'app_official', phoneNumberId: '1', open: false, active: false };

beforeEach(() => {
  f.rpc.mockReset(); f.updates = []; f.rows = {}; f.lists = {}; f.line.mockReset(); f.send.mockReset();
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
    expect(patch.held_input).toBeNull();
  });

  it('keeps the first answer when the customer answers twice during the pause (a choice counts once)', async () => {
    f.rows = { app_whatsapp_flow_runs: { ...run, held_input: { type: 'reply', text: 'نعم', choiceId: 'yes' } }, app_whatsapp_flows: { id: 'f1', status: 'active', published_graph: { version: 1, start: null, nodes: [] } } };
    f.line.mockResolvedValue(paused);
    await advanceRun('r1', 't1', { type: 'reply', text: 'لا', choiceId: 'no' });
    expect(f.updates.find((u) => u.table === 'app_whatsapp_flow_runs')!.patch.held_input).toEqual({ type: 'reply', text: 'نعم', choiceId: 'yes' });
  });

  it('after a pause longer than 24 hours, a person takes the conversation instead of the run failing unseen', async () => {
    f.rows = { app_whatsapp_flow_runs: { ...run, status: 'running', last_error: 'line_paused', state: { node: 'txt', waiting: null, vars: {}, steps: 0 } },
      app_whatsapp_flows: { id: 'f1', status: 'active', published_graph: { version: 1, start: 'txt', nodes: [{ id: 'txt', type: 'text', text: 'مرحبا', next: null }] } } };
    f.lists = { chat_messages: [{ date: new Date(Date.now() - 30 * 3_600_000).toISOString() }] };
    f.line.mockResolvedValue({ ...paused, open: true, active: true });
    await advanceRun('r1', 't1', { type: 'none' });
    expect(f.updates.find((u) => u.table === 'app_whatsapp_flow_runs')!.patch).toMatchObject({ status: 'handed_off', last_error: 'line_paused_window_closed', held_input: null });
    expect(f.send).not.toHaveBeenCalled();
  });

  it('after a long pause a template still goes (Meta allows it), then a free-form step goes to a person', async () => {
    const graph = { version: 1, start: 'tpl', nodes: [
      { id: 'tpl', type: 'template', name: 'visit_reminder', language: 'ar', params: [], next: 'txt' },
      { id: 'txt', type: 'text', text: 'مرحبا', next: null },
    ] };
    f.rows = { app_whatsapp_flow_runs: { ...run, status: 'running', last_error: 'line_paused', state: { node: 'tpl', waiting: null, vars: {}, steps: 0 } }, app_whatsapp_flows: { id: 'f1', status: 'active', published_graph: graph } };
    f.lists = { chat_messages: [{ date: new Date(Date.now() - 30 * 3_600_000).toISOString() }] };
    f.line.mockResolvedValue({ ...paused, open: true, active: true });
    f.send.mockResolvedValue({ ok: true, messageId: 'wamid.1', id: 'wamid.1' });
    await advanceRun('r1', 't1', { type: 'none' });
    expect(f.send).toHaveBeenCalledTimes(1);
    expect(f.updates.filter((u) => u.table === 'app_whatsapp_flow_runs').at(-1)!.patch).toMatchObject({ status: 'handed_off', last_error: 'line_paused_window_closed' });
  });

  it('on resuming, the timer hands the kept answer to the run, once', async () => {
    f.rpc.mockResolvedValue({ data: [{ id: 'r1', lease_token: 't1' }], error: null });
    f.rows = { app_whatsapp_flow_runs: { ...run, held_input: { type: 'reply', text: 'نعم', choiceId: null } }, app_whatsapp_flows: null };
    f.line.mockResolvedValue({ ...paused, open: true, active: true });
    await runDueFlows();
    // Spent by the release that moves the run on, never cleared on its own before it is used.
    expect(f.updates.some((u) => u.patch.held_input === null && Object.keys(u.patch).length === 1)).toBe(false);
    expect(f.updates.some((u) => u.table === 'app_whatsapp_flow_runs' && u.patch.held_input === null)).toBe(true);
  });
});

describe('a message on a paused line', () => {
  const inbound = { line: paused, chatWid: '966511111111@c.us', chatRecordId: null, contactName: null, messageId: 'm1', text: 'مرحبا', choiceId: null, buttonPayload: null };
  it('starts and replaces no flow', async () => {
    f.line.mockResolvedValue(paused);
    await flowsOnInbound(inbound as never);
    expect(f.rpc).not.toHaveBeenCalled();
    expect(f.updates).toHaveLength(0);
  });

  it('is kept as the answer to a question already asked', async () => {
    f.rows = { app_whatsapp_flow_runs: { id: 'r1', flow_id: 'f1', session_name: 'app_official', chat_wid: '966511111111@c.us', chat_record_id: null, contact_name: null, status: 'waiting_reply', state: {}, lease_token: 't1' },
      app_whatsapp_flows: { id: 'f1', status: 'active', published_graph: { version: 1, start: null, nodes: [] } } };
    f.rpc.mockResolvedValue({ data: 't1', error: null });
    f.line.mockResolvedValue(paused);
    await flowsOnInbound(inbound as never);
    expect(f.updates.find((u) => u.table === 'app_whatsapp_flow_runs')!.patch).toMatchObject({ last_error: 'line_paused', held_input: { type: 'reply', text: 'مرحبا' } });
  });
});
