/** One round of the database timer, on the real runtime with a stand-in database. No network. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

const flags = vi.hoisted(() => ({ sending: true }));
vi.mock('../whatsappGateway.js', () => ({ readLine: vi.fn(), sendOnLine: vi.fn(), uploadFile: vi.fn(), WhatsAppLineDownError: class extends Error {} }));
vi.mock('../whatsappConnection.js', () => ({ requireRegisteredSession: vi.fn(), verifyPairedIdentity: vi.fn() }));
vi.mock('../chatIngest.js', () => ({ upsertChatMessage: vi.fn(), bumpConversationRecord: vi.fn(), uuidV5FromWidSync: () => 'chat' }));
vi.mock('../../../config/runtimeBindings.js', async (importOriginal) => ({
  ...(await importOriginal()),
  whatsappAgent: { enabled: true, providerEnabled: true, get sendingEnabled() { return flags.sending; } },
  whatsapp: { aiRepliesEnabled: true, sendingEnabled: true },
}));
import { runAgentTick } from './runtime.js';

function database(jobs: Array<{ id: string; token: string }>) {
  const names: string[] = [];
  const svc = { rpc: vi.fn(async (name: string) => { names.push(name); return { data: name === 'app_wa_agent_claim' ? jobs.shift() ?? null : null, error: null }; }) } as unknown as SupabaseClient;
  return { svc, names };
}

beforeEach(() => { flags.sending = true; });

describe('one tick', () => {
  it('runs every claimable turn, fails a broken one visibly, then sends until a delivery has to wait', async () => {
    const db = database([{ id: 'j1', token: 'a' }, { id: 'j2', token: 'b' }, { id: 'j3', token: 'c' }]);
    const runTurn = vi.fn(async (_svc: unknown, job: { id: string }) => { if (job.id === 'j2') throw new Error('model down'); return { committed: true }; });
    const deliver = vi.fn().mockResolvedValueOnce({ sent: true }).mockResolvedValueOnce({ sent: true }).mockResolvedValueOnce({ sent: false, reason: 'line_down' });
    const result = await runAgentTick(db.svc, { runTurn: runTurn as never, deliver: deliver as never });
    expect(result).toEqual({ turns: 2, failed: 1, delivered: 2, stopped: 'line_down' });
    expect(db.names.filter((n) => n === 'app_wa_agent_claim')).toHaveLength(4);
    expect(db.names).toContain('app_wa_agent_fail');
    expect(db.names.indexOf('app_wa_agent_followup_tick')).toBeGreaterThan(db.names.lastIndexOf('app_wa_agent_claim'));
    expect(deliver).toHaveBeenCalledTimes(3);
  });
  it('does nothing more than look when nothing is due', async () => {
    const db = database([]);
    const runTurn = vi.fn();
    const deliver = vi.fn().mockResolvedValue({ sent: false, reason: 'no_delivery' });
    expect(await runAgentTick(db.svc, { runTurn: runTurn as never, deliver: deliver as never })).toEqual({ turns: 0, failed: 0, delivered: 0, stopped: 'no_delivery' });
    expect(runTurn).not.toHaveBeenCalled();
  });
  it('stops claiming turns at its time budget and leaves the rest for the next tick', async () => {
    let t = 0;
    const db = database([{ id: 'j1', token: 'a' }, { id: 'j2', token: 'b' }]);
    const runTurn = vi.fn(async () => { t += 50_000; return { committed: true }; });
    const deliver = vi.fn().mockResolvedValue({ sent: false, reason: 'no_delivery' });
    const result = await runAgentTick(db.svc, { now: () => t, runTurn: runTurn as never, deliver: deliver as never });
    expect(result.turns).toBe(1);
  });
  it('runs turns but sends nothing while sending is switched off', async () => {
    flags.sending = false;
    const db = database([{ id: 'j1', token: 'a' }]);
    const deliver = vi.fn();
    expect(await runAgentTick(db.svc, { runTurn: vi.fn(async () => ({ committed: true })) as never, deliver: deliver as never })).toEqual({ turns: 1, failed: 0, delivered: 0, stopped: 'sending_inactive' });
    expect(deliver).not.toHaveBeenCalled();
    expect(db.names).not.toContain('app_wa_agent_followup_tick');
  });
});
