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
import { DELIVERY_MIN_MS, runAgentTick, TICK_DEADLINE_MS } from './runtime.js';

function database(jobs: Array<{ id: string; token: string }>) {
  const names: string[] = [];
  const svc = { rpc: vi.fn(async (name: string) => { names.push(name); return { data: name === 'app_wa_agent_claim' ? jobs.shift() ?? null : null, error: null }; }) } as unknown as SupabaseClient;
  return { svc, names };
}

beforeEach(() => { flags.sending = true; });

/** A delivery stand-in that sends whatever the turns have composed, oldest first, and records when. */
function outbox(clock: { t: number }) {
  const pending: string[] = [];
  const sent: Array<{ reply: string; at: number }> = [];
  const deliver = vi.fn(async () => {
    const reply = pending.shift();
    if (!reply) return { sent: false, reason: 'no_delivery' };
    clock.t += 1_000;
    sent.push({ reply, at: clock.t });
    return { sent: true };
  });
  return { pending, sent, deliver };
}

describe('one tick', () => {
  it('runs every claimable turn, fails a broken one visibly, and sends after each turn until a delivery has to wait', async () => {
    const db = database([{ id: 'j1', token: 'a' }, { id: 'j2', token: 'b' }, { id: 'j3', token: 'c' }]);
    const runTurn = vi.fn(async (_svc: unknown, job: { id: string }) => { if (job.id === 'j2') throw new Error('model down'); return { committed: true }; });
    const deliver = vi.fn()
      .mockResolvedValueOnce({ sent: false, reason: 'no_delivery' })
      .mockResolvedValueOnce({ sent: true }).mockResolvedValueOnce({ sent: false, reason: 'no_delivery' })
      .mockResolvedValueOnce({ sent: false, reason: 'no_delivery' })
      .mockResolvedValueOnce({ sent: true }).mockResolvedValueOnce({ sent: false, reason: 'line_down' });
    const result = await runAgentTick(db.svc, { now: () => 0, runTurn: runTurn as never, deliver: deliver as never });
    expect(result).toEqual({ turns: 2, failed: 1, delivered: 2, stopped: 'line_down' });
    expect(db.names.filter((n) => n === 'app_wa_agent_claim')).toHaveLength(4);
    expect(db.names).toContain('app_wa_agent_fail');
    // Follow-up rounds become deliveries before anything else is sent.
    expect(db.names[0]).toBe('app_wa_agent_followup_tick');
    expect(deliver).toHaveBeenCalledTimes(6);
  });
  it('does nothing more than look when nothing is due', async () => {
    const db = database([]);
    const runTurn = vi.fn();
    const deliver = vi.fn().mockResolvedValue({ sent: false, reason: 'no_delivery' });
    expect(await runAgentTick(db.svc, { now: () => 0, runTurn: runTurn as never, deliver: deliver as never })).toEqual({ turns: 0, failed: 0, delivered: 0, stopped: 'no_delivery' });
    expect(runTurn).not.toHaveBeenCalled();
  });
  it('sends a reply composed early before the later turns run', async () => {
    const clock = { t: 0 };
    const db = database([{ id: 'j1', token: 'a' }, { id: 'j2', token: 'b' }, { id: 'j3', token: 'c' }]);
    const box = outbox(clock);
    const finished: Array<{ job: string; at: number }> = [];
    const runTurn = vi.fn(async (_svc: unknown, job: { id: string }) => { clock.t += 2_000; box.pending.push(`reply ${job.id}`); finished.push({ job: job.id, at: clock.t }); return { committed: true }; });
    const result = await runAgentTick(db.svc, { now: () => clock.t, turnMs: 10_000, runTurn: runTurn as never, deliver: box.deliver as never });
    expect(result.turns).toBe(3);
    expect(box.sent.map((s) => s.reply)).toEqual(['reply j1', 'reply j2', 'reply j3']);
    // j1's reply left before j2 and j3 had even finished.
    expect(box.sent[0]!.at).toBeLessThan(finished[1]!.at);
    expect(box.sent[1]!.at).toBeLessThan(finished[2]!.at);
  });
  it('claims a turn only while a whole turn and its margin fit before the deadline, measured from the request start', async () => {
    const clock = { t: 0 };
    const db = database([{ id: 'j1', token: 'a' }, { id: 'j2', token: 'b' }]);
    // A turn may take 85 s (config deadlineMs): after one of 15 s, 85 s are left, under 85 s + the margin.
    const runTurn = vi.fn(async () => { clock.t += 15_000; return { committed: true }; });
    const deliver = vi.fn().mockResolvedValue({ sent: false, reason: 'no_delivery' });
    const result = await runAgentTick(db.svc, { now: () => clock.t, runTurn: runTurn as never, deliver: deliver as never, turnMs: 85_000 });
    expect(TICK_DEADLINE_MS).toBe(100_000);
    expect(result.turns).toBe(1);
    expect(result.stopped).toBe('time_budget');
    expect(db.names.filter((n) => n === 'app_wa_agent_claim')).toHaveLength(1);
  });
  it('claims nothing when the request already spent its time before the work began', async () => {
    const clock = { t: 20_000 };
    const db = database([{ id: 'j1', token: 'a' }]);
    const runTurn = vi.fn();
    const deliver = vi.fn().mockResolvedValue({ sent: false, reason: 'no_delivery' });
    // Started at 0, now 20 s: 80 s left is under 85 s + the margin.
    const result = await runAgentTick(db.svc, { startedAt: 0, now: () => clock.t, turnMs: 85_000, runTurn: runTurn as never, deliver: deliver as never });
    expect(runTurn).not.toHaveBeenCalled();
    expect(db.names).not.toContain('app_wa_agent_claim');
    expect(result.stopped).toBe('time_budget');
  });
  it('starts no delivery with under 30 seconds left, and a turn that runs long leaves its reply for the next tick', async () => {
    const clock = { t: 0 };
    const db = database([{ id: 'j1', token: 'a' }]);
    const box = outbox(clock);
    const runTurn = vi.fn(async () => { clock.t += 75_000; box.pending.push('late reply'); return { committed: true }; });
    const result = await runAgentTick(db.svc, { now: () => clock.t, turnMs: 85_000, runTurn: runTurn as never, deliver: box.deliver as never });
    expect(DELIVERY_MIN_MS).toBe(30_000);
    expect(result).toEqual({ turns: 1, failed: 0, delivered: 0, stopped: 'time_budget' });
    // The opening round (at 0 s) looked once; after the turn (75 s, 25 s left) nothing was started.
    expect(box.deliver).toHaveBeenCalledTimes(1);
    expect(box.pending).toEqual(['late reply']);
  });
  it('stops a delivery round when the time runs short', async () => {
    const clock = { t: 0 };
    const db = database([]);
    const deliver = vi.fn(async () => { clock.t += 20_000; return { sent: true }; });
    const result = await runAgentTick(db.svc, { now: () => clock.t, runTurn: vi.fn() as never, deliver: deliver as never });
    // Started at 0, 20, 40, 60 s (40 s left); at 80 s only 20 s are left.
    expect(deliver).toHaveBeenCalledTimes(4);
    expect(result.stopped).toBe('time_budget');
  });
  it('runs turns, sends nothing and rests the timer\'s delivery part while sending is switched off', async () => {
    flags.sending = false;
    const db = database([{ id: 'j1', token: 'a' }]);
    const deliver = vi.fn();
    expect(await runAgentTick(db.svc, { now: () => 0, runTurn: vi.fn(async () => ({ committed: true })) as never, deliver: deliver as never })).toEqual({ turns: 1, failed: 0, delivered: 0, stopped: 'sending_inactive' });
    expect(deliver).not.toHaveBeenCalled();
    expect(db.names).not.toContain('app_wa_agent_followup_tick');
    expect(db.names).toContain('app_wa_agent_tick_rest');
  });
});
