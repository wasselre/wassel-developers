/** The database timer's round (app-wa-agent-tick): the route's bearer and one round of work. No network. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { IncomingMessage, ServerResponse } from 'node:http';

const m = vi.hoisted(() => ({ active: true, tick: vi.fn(), deliver: vi.fn(), turn: vi.fn() }));
vi.mock('../isolation.js', () => ({ isolatedHandler: (handler: unknown) => handler }));
vi.mock('../supabaseServer.js', () => ({ getServiceSupabase: () => ({}) }));
vi.mock('./runtime.js', () => ({
  assertAgentActivated: () => { if (!m.active) throw new Error('inactive'); },
  runAgentTick: m.tick, deliverAgentOnce: m.deliver, runClaimedAgent: m.turn, rpc: vi.fn(async () => null),
}));
import route from '../../whatsapp/agent-turn';

const TICK = 't'.repeat(40), RUNNER = 'r'.repeat(40);
async function post(headers: Record<string, string>, body: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  let status = 0, text = '';
  const res = { set statusCode(v: number) { status = v; }, setHeader: () => undefined, end: (v: string) => { text = v; } } as unknown as ServerResponse;
  await (route as unknown as (req: IncomingMessage, res: ServerResponse) => Promise<void>)({ method: 'POST', headers, body } as unknown as IncomingMessage, res);
  return { status, body: JSON.parse(text) };
}

beforeEach(() => {
  vi.clearAllMocks();
  m.active = true;
  vi.stubEnv('APP_WA_AGENT_TICK_SECRET', TICK);
  vi.stubEnv('APP_WHATSAPP_AGENT_SECRET', RUNNER);
  m.tick.mockResolvedValue({ turns: 0, failed: 0, delivered: 0, stopped: 'no_delivery' });
});

describe('agent-turn and the database timer', () => {
  it('runs one tick for the timer bearer', async () => {
    const r = await post({ authorization: `Bearer ${TICK}` }, { action: 'tick' });
    expect(r).toEqual({ status: 200, body: { turns: 0, failed: 0, delivered: 0, stopped: 'no_delivery' } });
    expect(m.tick).toHaveBeenCalledTimes(1);
  });
  it('refuses a wrong, short or missing bearer', async () => {
    expect((await post({ authorization: `Bearer ${TICK}x` }, { action: 'tick' })).status).toBe(401);
    expect((await post({ authorization: TICK }, { action: 'tick' })).status).toBe(401);
    expect((await post({}, { action: 'tick' })).status).toBe(401);
    vi.stubEnv('APP_WA_AGENT_TICK_SECRET', 'short');
    expect((await post({ authorization: 'Bearer short' }, { action: 'tick' })).status).toBe(401);
    expect(m.tick).not.toHaveBeenCalled();
  });
  it('lets the timer bearer ask only for a tick, and the runner secret not for a tick', async () => {
    expect((await post({ authorization: `Bearer ${TICK}` }, { action: 'deliver' })).status).toBe(400);
    expect((await post({ authorization: `Bearer ${TICK}` }, { action: 'tick', job_id: 'x' })).status).toBe(400);
    expect((await post({ 'x-app-agent-secret': RUNNER }, { action: 'tick' })).status).toBe(400);
    expect(m.tick).not.toHaveBeenCalled();
    expect(m.deliver).not.toHaveBeenCalled();
  });
  it('stays shut while the agent switches are off', async () => {
    m.active = false;
    expect((await post({ authorization: `Bearer ${TICK}` }, { action: 'tick' })).status).toBe(503);
    expect(m.tick).not.toHaveBeenCalled();
  });
  it('keeps the runner secret working for one delivery', async () => {
    m.deliver.mockResolvedValue({ sent: false, reason: 'no_delivery' });
    expect(await post({ 'x-app-agent-secret': RUNNER }, { action: 'deliver' })).toEqual({ status: 200, body: { sent: false, reason: 'no_delivery' } });
  });
});
