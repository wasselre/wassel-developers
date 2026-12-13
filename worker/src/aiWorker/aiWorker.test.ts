/**
 * The combined AI worker (AI-20, AI-23) without a network or a database: the wake's secret, the
 * drain across lanes, the idle exit, the union of the lanes' own allowlists, the lane switches,
 * the designer, file and writer lanes driving their own code through the registry, and
 * check-isolation.mjs accepting this entry only. Fake project ref, fake keys, fake clients.
 */
import { spawnSync } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { aiWorkerFetch, assertWorkerBinding, chooseLanes, lanesInPlan, LANES, missingProviderKeys, switchedOnLanes, type AiLane } from './lanes.js';
import { bearerMatches, cloudRunMode, createAiWorker, DEFAULT_IDLE_MS, DEFAULT_MAX_AWAKE_MS, idleMsFrom, maxAwakeMsFrom, type StartedLane } from './server.js';

const ref = 'faketestproject00000';
const origin = `https://${ref}.supabase.co`;
const key = (claims: object) => `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.y`;
const env = { APP_PROJECT_REF: ref, SUPABASE_URL: origin, SUPABASE_SERVICE_ROLE_KEY: key({ ref, role: 'service_role' }), APP_ANTHROPIC_API_KEY: 'test', FAL_KEY: 'test' };
const lane = (k: string) => LANES.find((l) => l.key === k)!;
const tick = () => new Promise((r) => setTimeout(r, 5));

/** A lane with a queue of n jobs. */
function fakeLane(key: StartedLane['key'], jobs: number, order: string[]): StartedLane & { swept: number } {
  const l = { key, swept: 0, run: { runOne: async () => { if (jobs <= 0) return false; jobs--; order.push(key); return true; }, sweep: async () => { l.swept++; } } };
  return l;
}

async function serve(worker: ReturnType<typeof createAiWorker>) {
  const server = worker.listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { base, close: () => new Promise((r) => server.close(r)) };
}

describe('wake', () => {
  it('compares the bearer in constant time and refuses without a secret', () => {
    expect(bearerMatches('Bearer s3cret', 's3cret')).toBe(true);
    expect(bearerMatches('Bearer s3cre', 's3cret')).toBe(false);
    expect(bearerMatches('s3cret', 's3cret')).toBe(false);
    expect(bearerMatches(undefined, 's3cret')).toBe(false);
    expect(bearerMatches('Bearer ', undefined)).toBe(false);
  });

  it('answers 202 at once to the right secret and drains every lane; refuses the rest', async () => {
    const order: string[] = [];
    const lanes = [fakeLane('fileAi', 2, order), fakeLane('studioDesigner', 1, order)];
    const worker = createAiWorker({ lanes, inPlan: async (l) => l, secret: 's3cret', onIdle: () => {}, log: () => {},
      refused: [{ key: 'writerBackup', reason: 'missing provider key: APP_ANTHROPIC_API_KEY or ANTHROPIC_API_KEY' }] });
    const { base, close } = await serve(worker);
    try {
      expect((await fetch(`${base}/wake`, { method: 'POST' })).status).toBe(401);
      expect((await fetch(`${base}/wake`, { method: 'POST', headers: { authorization: 'Bearer wrong' } })).status).toBe(401);
      expect((await fetch(`${base}/wake`, { method: 'GET', headers: { authorization: 'Bearer s3cret' } })).status).toBe(404);
      expect(order).toEqual([]);
      const res = await fetch(`${base}/wake`, { method: 'POST', headers: { authorization: 'Bearer s3cret' } });
      expect(res.status).toBe(202);
      await vi.waitFor(() => expect(worker.busy).toBe(false));
      // One job per lane in turn.
      expect(order).toEqual(['fileAi', 'studioDesigner', 'fileAi']);
      expect(lanes.every((l) => l.swept === 1)).toBe(true);
      const health = await (await fetch(`${base}/health`)).json();
      expect(health).toMatchObject({ capability: 'ai-worker', lanes: ['fileAi', 'studioDesigner'], busy: false, exiting: false,
        refused: [{ lane: 'writerBackup', reason: 'missing provider key: APP_ANTHROPIC_API_KEY or ANTHROPIC_API_KEY' }] });
      expect(JSON.stringify(health)).not.toContain('s3cret');
    } finally { await close(); }
  });

  it('accepts no wake when AI_WORKER_SECRET is missing', async () => {
    const worker = createAiWorker({ lanes: [], inPlan: async (l) => l, secret: undefined, onIdle: () => {}, log: () => {} });
    const { base, close } = await serve(worker);
    try { expect((await fetch(`${base}/wake`, { method: 'POST', headers: { authorization: 'Bearer ' } })).status).toBe(401); } finally { await close(); }
  });

  it('runs only the lanes the plan offers, and a failing lane does not stop the others', async () => {
    const order: string[] = [];
    const broken: StartedLane = { key: 'writerBackup', run: { runOne: async () => { throw new Error('claim failed'); }, sweep: async () => {} } };
    const lanes = [fakeLane('fileAi', 1, order), fakeLane('studioDesigner', 3, order), broken];
    const log = vi.fn();
    const worker = createAiWorker({ lanes, inPlan: async (l) => l.filter((x) => x.key !== 'studioDesigner'), secret: 's', onIdle: () => {}, log });
    await worker.drain();
    expect(order).toEqual(['fileAi']);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('[ai-worker writerBackup] claim failed'));
  });

  it('a wake during a drain looks once more when the drain ends', async () => {
    const order: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let queued = 1;
    const slow: StartedLane = { key: 'fileAi', run: { runOne: async () => { if (queued <= 0) return false; queued--; await gate; order.push('job'); return true; }, sweep: async () => {} } };
    const worker = createAiWorker({ lanes: [slow], inPlan: async (l) => l, secret: 's', onIdle: () => {}, log: () => {} });
    const first = worker.drain();
    queued++;
    void worker.drain();
    release();
    await first;
    expect(order).toEqual(['job', 'job']);
  });
});

describe('idle exit', () => {
  it('reads AI_WORKER_IDLE_MS, five minutes by default', () => {
    expect(idleMsFrom({})).toBe(DEFAULT_IDLE_MS);
    expect(DEFAULT_IDLE_MS).toBe(300_000);
    expect(idleMsFrom({ AI_WORKER_IDLE_MS: '1500' })).toBe(1500);
    expect(idleMsFrom({ AI_WORKER_IDLE_MS: 'soon' })).toBe(DEFAULT_IDLE_MS);
  });

  it('exits after the idle time, never during a drain, and a wake moves the clock', async () => {
    let t = 0;
    const onIdle = vi.fn();
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let jobs = 1;
    const lanes: StartedLane[] = [{ key: 'fileAi', run: { runOne: async () => { if (!jobs) return false; jobs--; await gate; return true; }, sweep: async () => {} } }];
    const worker = createAiWorker({ lanes, inPlan: async (l) => l, secret: 's', idleMs: 1000, onIdle, now: () => t, log: () => {} });
    t = 999; worker.checkIdle(); expect(onIdle).not.toHaveBeenCalled();
    const draining = worker.drain();
    t = 5000; worker.checkIdle(); expect(onIdle).not.toHaveBeenCalled();
    release(); await draining;
    t = 5999; worker.checkIdle(); expect(onIdle).not.toHaveBeenCalled();
    t = 6000; worker.checkIdle(); expect(onIdle).toHaveBeenCalledTimes(1);
    worker.checkIdle(); expect(onIdle).toHaveBeenCalledTimes(1);
  });

  it('once idle has fired, a wake answers 503 and drains nothing', async () => {
    let t = 0;
    const order: string[] = [];
    const lanes = [fakeLane('fileAi', 1, order)];
    const worker = createAiWorker({ lanes, inPlan: async (l) => l, secret: 's', idleMs: 1000, onIdle: () => {}, now: () => t, log: () => {} });
    const { base, close } = await serve(worker);
    try {
      t = 2000; worker.checkIdle();
      expect(worker.exiting).toBe(true);
      const res = await fetch(`${base}/wake`, { method: 'POST', headers: { authorization: 'Bearer s' } });
      expect(res.status).toBe(503);
      await worker.drain();
      expect(order).toEqual([]);
      expect((await (await fetch(`${base}/health`)).json()).exiting).toBe(true);
    } finally { await close(); }
  });

  it('exits after the awake ceiling without a finished job, even while busy', async () => {
    expect(maxAwakeMsFrom({})).toBe(DEFAULT_MAX_AWAKE_MS);
    expect(DEFAULT_MAX_AWAKE_MS).toBe(7_200_000);
    expect(maxAwakeMsFrom({ AI_WORKER_MAX_AWAKE_MS: '60000' })).toBe(60_000);
    let t = 0;
    const onIdle = vi.fn();
    const log = vi.fn();
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const lanes: StartedLane[] = [{ key: 'fileAi', run: { runOne: async () => { await gate; return false; }, sweep: async () => {} } }];
    const worker = createAiWorker({ lanes, inPlan: async (l) => l, secret: 's', idleMs: 1000, maxAwakeMs: 10_000, onIdle, now: () => t, log });
    const draining = worker.drain();
    t = 9_999; worker.checkIdle(); expect(onIdle).not.toHaveBeenCalled();
    t = 10_000; worker.checkIdle(); expect(onIdle).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('no job finished'));
    release(); await draining;
  });

  it('a finished job moves the awake ceiling', async () => {
    let t = 0;
    const onIdle = vi.fn();
    let jobs = 1;
    const lanes: StartedLane[] = [{ key: 'fileAi', run: { runOne: async () => { if (!jobs) return false; jobs--; t = 8_000; return true; }, sweep: async () => {} } }];
    const worker = createAiWorker({ lanes, inPlan: async (l) => l, secret: 's', idleMs: 100_000, maxAwakeMs: 10_000, onIdle, now: () => t, log: () => {} });
    await worker.drain();
    t = 17_999; worker.checkIdle(); expect(onIdle).not.toHaveBeenCalled();
    t = 18_000; worker.checkIdle(); expect(onIdle).toHaveBeenCalledTimes(1);
  });

  it('calls onIdle on its own with a short idle time', async () => {
    const onIdle = vi.fn();
    const worker = createAiWorker({ lanes: [], inPlan: async (l) => l, secret: 's', idleMs: 120, onIdle, log: () => {} });
    const { close } = await serve(worker);
    try { await vi.waitFor(() => expect(onIdle).toHaveBeenCalledTimes(1), { timeout: 2000 }); } finally { await close(); }
  });
});

describe('Cloud Run (B9): no idle exit, a request held while working', () => {
  const okFetch = vi.fn(async () => new Response('{}', { status: 200 })) as unknown as typeof fetch;

  it('is on only where Cloud Run sets K_SERVICE, and needs its own plain run.app address', () => {
    expect(cloudRunMode({}, okFetch, 's')).toEqual({ onCloudRun: false });
    expect(cloudRunMode({ K_SERVICE: 'test-ai' }, okFetch, 's')).toMatchObject({ onCloudRun: true, problem: expect.stringContaining('AI_WORKER_SELF_URL') });
    for (const bad of ['http://test-ai-1.me-central2.run.app', 'https://example.com', 'https://test-ai-1.me-central2.run.app/x', 'nope']) {
      const mode = cloudRunMode({ K_SERVICE: 'test-ai', AI_WORKER_SELF_URL: bad }, okFetch, 's');
      expect(mode.hold, bad).toBeUndefined();
      expect(mode.problem, bad).toBeTruthy();
    }
    expect(cloudRunMode({ K_SERVICE: 'test-ai', AI_WORKER_SELF_URL: 'https://test-ai-1.me-central2.run.app' }, okFetch, undefined).hold).toBeUndefined();
  });

  it('the hold posts to its own /hold with the secret, and a refusal is an error', async () => {
    const seen: [string, RequestInit | undefined][] = [];
    const f = (async (u: string, init?: RequestInit) => { seen.push([u, init]); return new Response('', { status: seen.length === 1 ? 200 : 401 }); }) as unknown as typeof fetch;
    const { hold } = cloudRunMode({ K_SERVICE: 'test-ai', AI_WORKER_SELF_URL: 'https://test-ai-1.me-central2.run.app/' }, f, 's3cret');
    await hold!();
    expect(seen[0][0]).toBe('https://test-ai-1.me-central2.run.app/hold');
    expect(seen[0][1]).toMatchObject({ method: 'POST', headers: { authorization: 'Bearer s3cret' } });
    await expect(hold!()).rejects.toThrow('401');
  });

  it('never exits when idle; a drain that never ends still exits at the ceiling', async () => {
    let t = 0;
    const onIdle = vi.fn();
    const idle = createAiWorker({ lanes: [], inPlan: async (l) => l, secret: 's', idleMs: 1000, maxAwakeMs: 10_000, selfExit: false, onIdle, now: () => t, log: () => {} });
    t = 50_000; idle.checkIdle(); t = 500_000; idle.checkIdle();
    expect(onIdle).not.toHaveBeenCalled();
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const lanes: StartedLane[] = [{ key: 'fileAi', run: { runOne: async () => { await gate; return false; }, sweep: async () => {} } }];
    const stuck = createAiWorker({ lanes, inPlan: async (l) => l, secret: 's', idleMs: 1000, maxAwakeMs: 10_000, selfExit: false, onIdle, now: () => t, log: () => {} });
    t = 900_000; stuck.checkIdle();
    const draining = stuck.drain();
    t = 909_999; stuck.checkIdle(); expect(onIdle).not.toHaveBeenCalled();
    t = 910_000; stuck.checkIdle(); expect(onIdle).toHaveBeenCalledTimes(1);
    release(); await draining;
  });

  it('a wake answers 202 once the hold is open; the hold stays open until the drain ends', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let jobs = 1;
    const lanes: StartedLane[] = [{ key: 'studioDesigner', run: { runOne: async () => { if (!jobs) return false; jobs--; await gate; return true; }, sweep: async () => {} } }];
    let base = '';
    const holds: number[] = [];
    const hold = async () => {
      const res = await fetch(`${base}/hold`, { method: 'POST', headers: { authorization: 'Bearer s' } });
      holds.push(res.status); await res.text();
    };
    const worker = createAiWorker({ lanes, inPlan: async (l) => l, secret: 's', selfExit: false, hold, holdWaitMs: 5_000, log: () => {}, onIdle: () => {} });
    const served = await serve(worker);
    base = served.base;
    try {
      expect((await fetch(`${base}/hold`, { method: 'POST' })).status).toBe(401);
      const wake = await fetch(`${base}/wake`, { method: 'POST', headers: { authorization: 'Bearer s' } });
      expect(wake.status).toBe(202);
      expect(worker.busy).toBe(true);
      await tick(); await tick();
      expect(holds).toEqual([]);            // still held while the job runs
      release();
      await vi.waitFor(() => expect(holds).toEqual([200]), { timeout: 3_000 });
      expect(worker.busy).toBe(false);
    } finally { await served.close(); }
  });

  it('a hold answers at its ceiling and is sent again while the drain goes on', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let jobs = 1;
    const lanes: StartedLane[] = [{ key: 'brochures', run: { runOne: async () => { if (!jobs) return false; jobs--; await gate; return true; }, sweep: async () => {} } }];
    let base = '';
    let sent = 0;
    const hold = async () => { sent++; const res = await fetch(`${base}/hold`, { method: 'POST', headers: { authorization: 'Bearer s' } }); await res.text(); };
    const worker = createAiWorker({ lanes, inPlan: async (l) => l, secret: 's', selfExit: false, hold, holdMaxMs: 300, log: () => {}, onIdle: () => {} });
    const served = await serve(worker);
    base = served.base;
    try {
      const drained = worker.drain();
      await vi.waitFor(() => expect(sent).toBeGreaterThanOrEqual(3), { timeout: 5_000 });
      release(); await drained;
    } finally { await served.close(); }
  });

  it('without a hold (Fly) a wake still answers 202 at once', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let jobs = 1;
    const lanes: StartedLane[] = [{ key: 'fileAi', run: { runOne: async () => { if (!jobs) return false; jobs--; await gate; return true; }, sweep: async () => {} } }];
    const worker = createAiWorker({ lanes, inPlan: async (l) => l, secret: 's', log: () => {}, onIdle: () => {} });
    const served = await serve(worker);
    try {
      expect((await fetch(`${served.base}/wake`, { method: 'POST', headers: { authorization: 'Bearer s' } })).status).toBe(202);
      expect(worker.busy).toBe(true);
      release();
      await vi.waitFor(() => expect(worker.busy).toBe(false));
    } finally { await served.close(); }
  });
});

describe('egress', () => {
  const probe = (lanes: AiLane[]) => {
    const guarded = aiWorkerFetch(async (_i, init) => { expect(init?.redirect).toBe('error'); return new Response('ok'); }, lanes, origin);
    return (url: string) => { try { void guarded(url); return true; } catch { return false; } };
  };

  it('is the union of the started lanes\' own lists, and nothing else', () => {
    const fileOnly = probe([lane('fileAi')]);
    expect(fileOnly(`${origin}/rest/v1/files`)).toBe(true);
    expect(fileOnly('https://api.anthropic.com/v1/messages')).toBe(true);
    expect(fileOnly('https://queue.fal.run/fal-ai/wizper')).toBe(true);
    expect(fileOnly('https://v3.fal.media/files/x.png')).toBe(false);
    const both = probe([lane('fileAi'), lane('studioDesigner'), lane('writerBackup')]);
    expect(both('https://v3.fal.media/files/x.png')).toBe(true);
    for (const url of ['https://other0project000000.supabase.co/rest/v1/files', 'https://example.com/', 'https://user:pw@api.anthropic.com/v1/messages', 'https://api.moonshot.ai/v1/chat/completions'])
      expect(both(url)).toBe(false);
    const writerOnly = probe([lane('writerBackup')]);
    expect(writerOnly('https://queue.fal.run/fal-ai/wizper')).toBe(false);
    expect(probe([])('https://api.anthropic.com/v1/messages')).toBe(false);
  });

  it('follows the lanes chosen after start-up when given a getter', () => {
    let current: AiLane[] = [lane('fileAi'), lane('studioDesigner')];
    const guarded = aiWorkerFetch(async () => new Response('ok'), () => current, origin);
    const passes = (url: string) => { try { void guarded(url); return true; } catch { return false; } };
    expect(passes('https://v3.fal.media/files/x.png')).toBe(true);
    current = [lane('fileAi')];
    expect(passes('https://v3.fal.media/files/x.png')).toBe(false);
    expect(passes(`${origin}/rest/v1/files`)).toBe(true);
  });

  it('every lane is built: each has its own capability file, and the new lanes reach only their own providers', () => {
    for (const l of LANES) expect(l.config).toMatch(/\.json$/);
    expect(lane('transcription').allows(new URL('https://api.anthropic.com/'), origin)).toBe(false);
    expect(lane('transcription').allows(new URL('https://api.elevenlabs.io/v1/speech-to-text'), origin)).toBe(true);
    expect(lane('transcription').allows(new URL('https://queue.fal.run/fal-ai/wizper'), origin)).toBe(false);
    expect(lane('brochures').allows(new URL('https://queue.fal.run/'), origin)).toBe(false);
    expect(lane('brochures').allows(new URL('https://api.anthropic.com/v1/messages'), origin)).toBe(true);
  });
});

describe('lane switches', () => {
  const configs = (over: Record<string, boolean>) => (name: string) => {
    if (name === 'isolation.json') return { application: 'wassel-developers' };
    const scope = { 'file-ai.json': 'file-enrichment-only', 'studio-designer.json': 'designer-only', 'studio-writer.json': 'writer-only', 'transcription.json': 'transcription-only', 'studio-brochures.json': 'brochures-only' }[name]!;
    return { application: 'wassel-developers', activation: { enabled: over[name] ?? false, scope }, credentials: { providerKey: 'ANTHROPIC_API_KEY' } };
  };
  const all = { 'file-ai.json': true, 'studio-designer.json': true, 'studio-writer.json': true };
  const keys = (lanes: readonly { key: string }[]) => lanes.map((l) => l.key);

  it('only lanes whose own capability is on are candidates', () => {
    expect(keys(switchedOnLanes(LANES, configs({})))).toEqual([]);
    expect(keys(switchedOnLanes(LANES, configs({ 'studio-designer.json': true })))).toEqual(['studioDesigner']);
    expect(keys(switchedOnLanes(LANES, configs({ 'file-ai.json': true, 'studio-writer.json': true })))).toEqual(['fileAi', 'writerBackup']);
  });

  it('checks the database binding first: a wrong project or credential stops everything', () => {
    expect(assertWorkerBinding(env)).toEqual({ ref, origin });
    expect(() => assertWorkerBinding({ ...env, APP_PROJECT_REF: '' })).toThrow(/APP_PROJECT_REF/);
    expect(() => assertWorkerBinding({ ...env, SUPABASE_URL: 'https://other0project000000.supabase.co' })).toThrow(/project exactly/);
    expect(() => assertWorkerBinding({ ...env, SUPABASE_SERVICE_ROLE_KEY: key({ ref: 'other0project000000', role: 'service_role' }) })).toThrow(/credential/);
    expect(() => assertWorkerBinding({ ...env, SUPABASE_SERVICE_ROLE_KEY: key({ ref, role: 'anon' }) })).toThrow(/credential/);
    expect(() => assertWorkerBinding({ ...env, SUPABASE_SERVICE_ROLE_KEY: 'not-a-jwt' })).toThrow(/credential/);
  });

  it('validates and starts only lanes in the plan', () => {
    const read = configs(all);
    const on = switchedOnLanes(LANES, read);
    const validate = vi.spyOn(lane('studioDesigner'), 'validate');
    const { started, refused } = chooseLanes(env, on, on.filter((l) => l.key !== 'studioDesigner'), read, () => {});
    expect(keys(started)).toEqual(['fileAi', 'writerBackup']);
    expect(refused).toEqual([{ key: 'studioDesigner', reason: 'not in the plan (image_design)' }]);
    expect(validate).not.toHaveBeenCalled();
    validate.mockRestore();
  });

  it('a missing provider key skips that lane loudly; the others start', () => {
    const read = configs(all);
    const on = switchedOnLanes(LANES, read);
    const log = vi.fn();
    const { started, refused } = chooseLanes({ ...env, FAL_KEY: '' }, on, on, read, log);
    expect(keys(started)).toEqual(['studioDesigner', 'writerBackup']);
    expect(refused).toEqual([{ key: 'fileAi', reason: 'missing provider key: FAL_KEY' }]);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('LANE NOT STARTED: fileAi'));
    expect(JSON.stringify(log.mock.calls)).not.toContain(env.SUPABASE_SERVICE_ROLE_KEY);
    const none = chooseLanes({ ...env, APP_ANTHROPIC_API_KEY: '' }, on, on, read, () => {});
    expect(none.started).toEqual([]);
    expect(none.refused.map((r) => r.reason)).toEqual([
      'missing provider key: APP_ANTHROPIC_API_KEY or ANTHROPIC_API_KEY',
      'missing provider key: APP_ANTHROPIC_API_KEY or ANTHROPIC_API_KEY',
      'missing provider key: APP_ANTHROPIC_API_KEY or ANTHROPIC_API_KEY',
    ]);
    expect(keys(chooseLanes({ ...env, APP_ANTHROPIC_API_KEY: '', ANTHROPIC_API_KEY: 'legacy' }, on, on, read, () => {}).started)).toHaveLength(3);
    expect(missingProviderKeys({ ...env, FAL_KEY: '  ' }, lane('fileAi'))).toEqual(['FAL_KEY']);
  });

  it('a lane in the plan with a wrong binding still fails closed', () => {
    const read = configs({ 'studio-writer.json': true });
    const on = switchedOnLanes(LANES, read);
    expect(() => chooseLanes({ ...env, SUPABASE_SERVICE_ROLE_KEY: key({ ref: 'other0project000000', role: 'service_role' }) }, on, on, read, () => {})).toThrow(/credential/);
    expect(() => chooseLanes({ ...env, SUPABASE_URL: 'https://other0project000000.supabase.co' }, on, on, read, () => {})).toThrow();
  });

  it('the designer and the brochures stay off in the shipped configs, the writer is on', () => {
    const shipped = keys(switchedOnLanes());
    expect(shipped).not.toContain('studioDesigner');
    expect(shipped).not.toContain('brochures');
    expect(shipped).toContain('writerBackup');
  });

  it('asks the plan for each lane\'s feature; a missing function or a failed read leaves it to each job\'s own hold', async () => {
    const lanes = [lane('fileAi'), lane('studioDesigner')];
    const rpc = vi.fn(async () => ({ data: { file_tagging: true, image_design: false }, error: null }));
    expect((await lanesInPlan({ rpc } as unknown as SupabaseClient, lanes)).map((l) => l.key)).toEqual(['fileAi']);
    expect(rpc).toHaveBeenCalledWith('ai_worker_features_in_plan', { p_features: ['file_tagging', 'image_design'] });
    const missing = { rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'not found' } }) } as unknown as SupabaseClient;
    expect((await lanesInPlan(missing, lanes)).length).toBe(2);
    const failing = { rpc: async () => ({ data: null, error: { code: '57014', message: 'timeout' } }) } as unknown as SupabaseClient;
    const log = vi.fn();
    expect((await lanesInPlan(failing, lanes, log)).length).toBe(2);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('plan check failed (57014)'));
  });
});

describe('lanes run their own code through the registry', () => {
  const recorder = () => {
    const calls: [string, unknown][] = [];
    const sb = { rpc: async (name: string, args: unknown) => { calls.push([name, args]); return { data: name.endsWith('watchdog') ? 0 : [], error: null }; } } as unknown as SupabaseClient;
    return { calls, sb };
  };

  it('the designer claims its own kinds and sweeps its own jobs (AI-23)', async () => {
    const { calls, sb } = recorder();
    const run = lane('studioDesigner').start({ sb, workerId: 'machine-1' });
    expect(await run.runOne()).toBe(false);
    await run.sweep();
    expect(calls).toEqual([
      ['mos_design_job_claim', { p_worker_id: 'machine-1', p_kinds: ['design_read', 'design_build', 'design_samples', 'design_make'] }],
      ['mos_design_jobs_watchdog', undefined],
    ]);
  });

  it('the writer\'s backup lane takes lane worker only', async () => {
    const { calls, sb } = recorder();
    const run = lane('writerBackup').start({ sb, workerId: 'machine-1' });
    expect(await run.runOne()).toBe(false);
    expect(calls[0]![0]).toBe('mos_writing_job_claim');
    expect(calls.some(([n]) => n === 'mos_writing_job_claim_vercel')).toBe(false);
  });

  it('file AI claims through its own queue', async () => {
    const { calls, sb } = recorder();
    expect(await lane('fileAi').start({ sb, workerId: 'machine-1' }).runOne()).toBe(false);
    expect(calls).toEqual([['file_enrichment_claim_next', { p_worker_id: 'machine-1' }]]);
  });

  it('a drain over the real designer lane ends when its queue is empty', async () => {
    const { calls, sb } = recorder();
    const started: StartedLane[] = [{ key: 'studioDesigner', run: lane('studioDesigner').start({ sb, workerId: 'm' }) }];
    const worker = createAiWorker({ lanes: started, inPlan: async (l) => l, secret: 's', onIdle: () => {}, log: () => {} });
    await worker.drain();
    await tick();
    expect(calls.map(([n]) => n)).toEqual(['mos_design_jobs_watchdog', 'mos_design_job_claim']);
  });
});

describe('check-isolation.mjs --worker', () => {
  const run = (...args: string[]) => spawnSync(process.execPath, ['scripts/check-isolation.mjs', ...args], {
    encoding: 'utf8',
    env: { ...process.env, APP_PROJECT_REF: ref, VITE_APP_PROJECT_REF: ref, SUPABASE_URL: origin, VITE_SUPABASE_URL: origin, APP_ORIGIN: 'http://localhost:5205', VERCEL_ENV: '', APP_ENVIRONMENT: '' },
  });

  it('accepts the AI worker entry only', () => {
    expect(run().status).toBe(0);
    expect(run('--worker', '--entry=ai-worker').status).toBe(0);
    for (const args of [['--worker'], ['--worker', '--entry=file-ai'], ['--worker', '--entry=index'], ['--worker', '--entry=']]) {
      const r = run(...args);
      expect(r.status).not.toBe(0);
      expect(r.stderr).toMatch(/Workers are disabled during setup/);
    }
  }, 30_000);

  it('the worker package starts the AI worker only through it', async () => {
    const pkg = (await import('../../package.json', { with: { type: 'json' } })).default as { scripts: Record<string, string> };
    expect(pkg.scripts['start:ai']).toBe('node ../scripts/check-isolation.mjs --worker --entry=ai-worker && node dist/aiWorker.js');
    expect(pkg.scripts.start).toBe('node ../scripts/check-isolation.mjs --worker');
  });
});
