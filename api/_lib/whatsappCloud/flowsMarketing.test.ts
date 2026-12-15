// A flow's marketing template step for a customer who has not agreed to marketing (docs/whatsapp/workspace.md
// "Consent"): not sent, counted on the run, and the run goes on to its next step.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HaberchatError } from '../whatsappTypes.js';

const f = vi.hoisted(() => ({ rpc: vi.fn(), updates: [] as Array<{ table: string; patch: Record<string, unknown> }>, upserts: [] as Array<{ table: string; row: Record<string, unknown> }>,
  rows: {} as Record<string, unknown>, lists: {} as Record<string, unknown[]>, line: vi.fn(), send: vi.fn() }));

function from(table: string) {
  let patch: Record<string, unknown> | null = null;
  const chain: Record<string, unknown> = {
    select: () => chain, eq: () => chain, in: () => chain, gte: () => chain, is: () => chain, order: () => chain, limit: () => chain,
    update: (p: Record<string, unknown>) => { patch = p; return chain; },
    upsert: async (row: Record<string, unknown>) => { f.upserts.push({ table, row }); return { error: null }; },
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

import { advanceRun } from './flows';

const line = { session: 'app_official', phoneNumberId: '1', wabaId: 'w1', open: true, active: true };
const graph = { version: 1, start: 'tpl', nodes: [
  { id: 'tpl', type: 'template', name: 'offer', language: 'ar', params: [], next: 'tpl2' },
  { id: 'tpl2', type: 'template', name: 'visit_reminder', language: 'ar', params: [], next: null },
] };
const run = { id: 'r1', flow_id: 'f1', session_name: 'app_official', chat_wid: '966511111111@c.us', chat_record_id: 'c1', contact_name: null,
  status: 'running', state: { node: 'tpl', waiting: null, vars: {}, steps: 0 }, lease_token: 't1' };

// The reason the database gives for not sending marketing now; null when it may go.
const block = (reason: string | null) => f.rpc.mockImplementation(async (name: string) => ({ data: name === 'app_whatsapp_marketing_block' ? reason : null, error: null }));
const consent = (agreed: boolean) => block(agreed ? null : 'no_consent');

beforeEach(() => {
  f.rpc.mockReset(); consent(true); f.updates = []; f.upserts = []; f.lists = {}; f.line.mockReset().mockResolvedValue(line); f.send.mockReset();
  f.rows = { app_whatsapp_flow_runs: run, app_whatsapp_flows: { id: 'f1', status: 'active', published_graph: graph } };
});

describe('a marketing step in a flow', () => {
  it('is not sent to a customer who has not agreed to marketing; it is counted and the run goes on', async () => {
    f.rows.app_whatsapp_templates = { category: 'MARKETING' };
    consent(false);
    await advanceRun('r1', 't1', { type: 'none' });
    // Both templates read as marketing here, so neither goes; each is counted.
    expect(f.send).not.toHaveBeenCalled();
    expect(f.rpc.mock.calls.filter(([name]) => name === 'app_whatsapp_flow_run_skipped')).toEqual([
      ['app_whatsapp_flow_run_skipped', { p_run: 'r1', p_lease: 't1', p_reason: 'no_consent' }], ['app_whatsapp_flow_run_skipped', { p_run: 'r1', p_lease: 't1', p_reason: 'no_consent' }]]);
    expect(f.updates.filter((u) => u.table === 'app_whatsapp_flow_runs').at(-1)!.patch).toMatchObject({ status: 'done' });
  });

  it('counts the reason the database gives: marketing off in WhatsApp or a stop is not called "no consent"', async () => {
    f.rows.app_whatsapp_templates = { category: 'MARKETING' };
    block('marketing_off');
    await advanceRun('r1', 't1', { type: 'none' });
    block('stopped');
    await advanceRun('r1', 't1', { type: 'none' });
    expect(f.send).not.toHaveBeenCalled();
    expect(f.rpc.mock.calls.filter(([name]) => name === 'app_whatsapp_flow_run_skipped').map(([, args]) => (args as { p_reason: string }).p_reason))
      .toEqual(['marketing_off', 'marketing_off', 'stopped', 'stopped']);
  });

  it('still goes when the template is not marketing, or the customer agreed', async () => {
    f.send.mockResolvedValue({ ok: true, wid: 'wamid.1' });
    f.rows.app_whatsapp_templates = { category: 'UTILITY' };
    consent(false);
    await advanceRun('r1', 't1', { type: 'none' });
    expect(f.send).toHaveBeenCalledTimes(2);
    f.send.mockClear();
    f.rows.app_whatsapp_templates = { category: 'MARKETING' };
    consent(true);
    expect(f.rpc).not.toHaveBeenCalledWith('app_whatsapp_marketing_block', expect.anything());
    await advanceRun('r1', 't1', { type: 'none' });
    expect(f.send).toHaveBeenCalledTimes(2);
  });

  it("records Meta's 131050 on a flow's template, skips the step and goes on", async () => {
    f.rows.app_whatsapp_templates = { category: 'MARKETING' };
    f.send.mockRejectedValueOnce(new HaberchatError(400, 'refused', { code: 'META_REFUSED', meta_code: 131050, retryable: false }))
      .mockResolvedValueOnce({ ok: true, wid: 'wamid.2' });
    await advanceRun('r1', 't1', { type: 'none' });
    expect(f.rpc).toHaveBeenCalledWith('app_whatsapp_marketing_off_flow', { p_chat_wid: run.chat_wid, p_chat_record_id: 'c1' });
    expect(f.rpc).toHaveBeenCalledWith('app_whatsapp_flow_run_skipped', { p_run: 'r1', p_lease: 't1', p_reason: 'marketing_off' });
    expect(f.send).toHaveBeenCalledTimes(2);
    expect(f.updates.filter((u) => u.table === 'app_whatsapp_flow_runs').at(-1)!.patch).toMatchObject({ status: 'done' });
  });
});
