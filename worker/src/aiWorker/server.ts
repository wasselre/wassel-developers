/**
 * The combined AI worker's wake, drain and idle exit (AI-20, plan C5). The database posts
 * /wake when a lane's job is queued (migration 20261112500006); the worker answers 202 at
 * once, then takes jobs from every started lane in turn until none has work. After
 * AI_WORKER_IDLE_MS without a wake or a job it calls onIdle, and the entry exits, so the
 * machine stops until the next wake. No side effects at import: aiWorker.ts wires it.
 *
 * r1: once idle has fired a wake answers 503 (the next timer wakes a fresh machine), and a
 * machine that finishes no job for AI_WORKER_MAX_AWAKE_MS (2 hours) exits even while a wake
 * storm or a stuck drain keeps it busy; the lanes' watchdogs take back a job left running.
 * /health lists the lanes that started and those that did not, with the reason (no secrets).
 *
 * B9 (Cloud Run, 10 Dec 2026): on Cloud Run an exit is a crash, so Cloud Run starts a new copy
 * at once and the worker never sleeps (seen on wd-test). There the worker does not exit when
 * idle (`selfExit: false`); Cloud Run stops it. And Cloud Run gives a copy CPU, and keeps it,
 * only while a request is open, but the database's wake gives up after 10 s. So while a drain
 * runs the worker holds one request to itself open (`hold`, POST /hold): /hold answers when the
 * drain ends, or after HOLD_MAX_MS, below Cloud Run's 900 s request timeout, and is sent again
 * while the drain goes on. A wake answers 202 only once that hold has arrived (or after
 * HOLD_WAIT_MS), so the hold is sent while the wake still gives the copy CPU. With this, the
 * service can use request-based billing: a sleeping or idle copy costs nothing and a job is
 * never cut off. The hold reaches this copy only while the service runs one copy (max 1).
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { LaneKey, LaneRun, RefusedLane } from './lanes.js';

export const DEFAULT_IDLE_MS = 300_000;
export const DEFAULT_MAX_AWAKE_MS = 7_200_000;
const SWEEP_EVERY_MS = 300_000;
/** A hold answers by then at the latest; Cloud Run's request timeout is 900 s. */
export const HOLD_MAX_MS = 840_000;
/** How long a wake waits for the drain's hold to arrive before it answers anyway. */
export const HOLD_WAIT_MS = 3_000;

export interface StartedLane { key: LaneKey; run: LaneRun }

export interface AiWorkerOptions {
  lanes: readonly StartedLane[];
  /** The lanes the plan offers now, asked at every drain. */
  inPlan: (lanes: readonly StartedLane[]) => Promise<readonly StartedLane[]>;
  /** AI_WORKER_SECRET. Without it no wake is accepted. */
  secret: string | undefined;
  idleMs?: number;
  /** Exit after this long without a finished job, busy or not. */
  maxAwakeMs?: number;
  /** Switched-on lanes that did not start, for /health. */
  refused?: readonly RefusedLane[];
  onIdle: () => void;
  /**
   * Exit when idle (Fly, default). False on Cloud Run, which stops the copy itself and treats
   * an exit as a crash; the awake ceiling then applies only to a drain that never ends.
   */
  selfExit?: boolean;
  /** Sends one request to this worker's own POST /hold and resolves when it is answered (B9). */
  hold?: () => Promise<void>;
  holdMaxMs?: number;
  holdWaitMs?: number;
  now?: () => number;
  log?: (message: string) => void;
}

/** AI_WORKER_IDLE_MS, or five minutes. */
export function idleMsFrom(env: NodeJS.ProcessEnv): number {
  const n = Number(env.AI_WORKER_IDLE_MS);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_IDLE_MS;
}

/** AI_WORKER_MAX_AWAKE_MS, or two hours. */
export function maxAwakeMsFrom(env: NodeJS.ProcessEnv): number {
  const n = Number(env.AI_WORKER_MAX_AWAKE_MS);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_MAX_AWAKE_MS;
}

/**
 * Cloud Run (B9): set by Cloud Run itself (K_SERVICE). There the worker does not exit when idle
 * and, when AI_WORKER_SELF_URL is this service's own https://….run.app address, holds a request
 * to itself while it works. Returns no hold elsewhere, or when the address is missing or not a
 * plain run.app address (logged by the entry).
 */
export function cloudRunMode(env: NodeJS.ProcessEnv, rawFetch: typeof fetch, secret: string | undefined, holdMaxMs = HOLD_MAX_MS):
  { onCloudRun: boolean; hold?: () => Promise<void>; problem?: string } {
  if (!env.K_SERVICE) return { onCloudRun: false };
  const raw = env.AI_WORKER_SELF_URL?.trim();
  if (!raw) return { onCloudRun: true, problem: 'AI_WORKER_SELF_URL is not set: no hold, so a job may lose its CPU' };
  let url: URL;
  try { url = new URL(raw); } catch { return { onCloudRun: true, problem: 'AI_WORKER_SELF_URL is not a URL' }; }
  if (url.protocol !== 'https:' || !url.hostname.endsWith('.run.app') || !['', '/'].includes(url.pathname) || url.search || url.username) {
    return { onCloudRun: true, problem: 'AI_WORKER_SELF_URL must be this service\'s plain https://….run.app address' };
  }
  if (!secret) return { onCloudRun: true, problem: 'AI_WORKER_SECRET is not set: no hold' };
  const target = `${url.origin}/hold`;
  const hold = async () => {
    const res = await rawFetch(target, { method: 'POST', headers: { authorization: `Bearer ${secret}` }, signal: AbortSignal.timeout(holdMaxMs + 60_000) });
    await res.text();
    if (!res.ok) throw new Error(`/hold answered ${res.status}`);
  };
  return { onCloudRun: true, hold };
}

const digest = (value: string) => createHash('sha256').update(value).digest();

/** A bearer token equal to the secret, compared in constant time. */
export function bearerMatches(header: string | undefined, secret: string | undefined): boolean {
  if (!secret || !header?.startsWith('Bearer ')) return false;
  return timingSafeEqual(digest(header.slice('Bearer '.length)), digest(secret));
}

export function createAiWorker(options: AiWorkerOptions) {
  const now = options.now ?? Date.now;
  const log = options.log ?? ((m: string) => console.log(m));
  const idleMs = options.idleMs ?? DEFAULT_IDLE_MS;
  const maxAwakeMs = options.maxAwakeMs ?? DEFAULT_MAX_AWAKE_MS;
  let lastActive = now();
  let lastFinished = now();
  let lastSweep = 0;
  let draining: Promise<void> | null = null;
  let again = false;
  let stopping = false;
  let idleFired = false;
  const selfExit = options.selfExit ?? true;
  const holdMaxMs = options.holdMaxMs ?? HOLD_MAX_MS;
  const holdWaitMs = options.holdWaitMs ?? HOLD_WAIT_MS;
  let holding = false;
  /** Resolved by the next /hold that arrives; a wake waits on it before answering. */
  let holdArrived: { promise: Promise<void>; resolve: () => void } | null = null;
  const nextHold = () => {
    if (!holdArrived) { let resolve!: () => void; const promise = new Promise<void>((r) => { resolve = r; }); holdArrived = { promise, resolve }; }
    return holdArrived.promise;
  };
  const wait = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms).unref?.(); });

  /** Keeps one request to this worker open while a drain runs, so Cloud Run keeps it running. */
  async function holdWhileDraining(): Promise<void> {
    if (!options.hold || holding) return;
    holding = true;
    try {
      while (draining && !stopping) {
        try { await options.hold(); } catch (e) {
          log(`[ai-worker] hold: ${e instanceof Error ? e.message : String(e)}`);
          await wait(2_000);
        }
      }
    } finally { holding = false; }
  }

  async function drainOnce(): Promise<void> {
    const active = [...await options.inPlan(options.lanes)];
    if (now() - lastSweep >= SWEEP_EVERY_MS) {
      lastSweep = now();
      for (const lane of active) {
        try { await lane.run.sweep(); } catch (e) { log(`[ai-worker ${lane.key}] sweep: ${e instanceof Error ? e.message : String(e)}`); }
      }
    }
    // One job per lane in turn, so a long queue in one lane never starves the others.
    let working = active;
    while (working.length > 0 && !stopping) {
      const next: StartedLane[] = [];
      for (const lane of working) {
        if (stopping) break;
        try {
          if (await lane.run.runOne()) { next.push(lane); lastFinished = now(); }
        } catch (e) {
          // A failed claim leaves this lane out until the next wake; the others go on.
          log(`[ai-worker ${lane.key}] ${e instanceof Error ? e.message : String(e)}`);
        }
        lastActive = now();
      }
      working = next;
    }
  }

  /** Drains every lane; a wake during a drain makes it look once more when it ends. */
  function drain(): Promise<void> {
    if (idleFired) return Promise.resolve();
    lastActive = now();
    if (draining) { again = true; return draining; }
    draining = (async () => {
      try {
        do { again = false; await drainOnce(); } while (again && !stopping);
      } catch (e) {
        log(`[ai-worker] drain: ${e instanceof Error ? e.message : String(e)}`);
      } finally {
        lastActive = now();
        draining = null;
      }
    })();
    void holdWhileDraining();
    return draining;
  }

  /** POST /hold: answers when no drain runs any more, or after holdMaxMs. */
  async function answerHold(req: IncomingMessage, res: ServerResponse) {
    req.resume();
    holdArrived?.resolve();
    holdArrived = null;
    const started = now();
    let closed = false;
    res.on('close', () => { closed = true; });
    while (draining && !closed && now() - started < holdMaxMs) await wait(250);
    if (!closed) { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ busy: draining !== null })); }
  }

  function handle(req: IncomingMessage, res: ServerResponse) {
    const path = (req.url ?? '').split('?')[0];
    if (req.method === 'GET' && (path === '/health' || path === '/healthz')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ application: 'wassel-developers', capability: 'ai-worker', lanes: options.lanes.map((l) => l.key),
        refused: (options.refused ?? []).map((r) => ({ lane: r.key, reason: r.reason })),
        busy: draining !== null, exiting: idleFired, sha: process.env.RELEASE_SHA ?? 'local' }));
      return;
    }
    if (req.method === 'POST' && path === '/wake') {
      if (!bearerMatches(req.headers.authorization, options.secret)) { res.writeHead(401).end(); return; }
      if (idleFired) {
        // This process is on its way out: the database's next wake starts a fresh machine.
        res.writeHead(503, { 'content-type': 'application/json', 'retry-after': '30' });
        res.end('{"accepted":false,"reason":"exiting"}');
        req.resume();
        return;
      }
      req.resume();
      const accept = () => { res.writeHead(202, { 'content-type': 'application/json' }); res.end('{"accepted":true}'); };
      if (stopping) { accept(); return; }
      if (!options.hold) { accept(); void drain(); return; }
      // Answer once the drain's hold is open (or a hold already is), so the copy keeps its CPU.
      const arrived = holding ? Promise.resolve() : nextHold();
      void drain();
      void Promise.race([arrived, wait(holdWaitMs)]).then(accept);
      return;
    }
    if (req.method === 'POST' && path === '/hold') {
      if (!bearerMatches(req.headers.authorization, options.secret)) { res.writeHead(401).end(); return; }
      void answerHold(req, res);
      return;
    }
    res.writeHead(404).end();
  }

  /**
   * Fires onIdle once: when nothing has happened for idleMs and no drain is running, or when no
   * job has finished for maxAwakeMs, whatever keeps the machine busy.
   */
  function checkIdle() {
    if (idleFired) return;
    // Without self-exit (Cloud Run) an idle copy is stopped by the platform; only a drain that
    // never ends still exits, and the clock starts again when a drain does.
    if (!selfExit && !draining) { lastFinished = now(); return; }
    if (now() - lastFinished >= maxAwakeMs) {
      log(`[ai-worker] no job finished for ${Math.round(maxAwakeMs / 60_000)} minutes; exiting`);
      idleFired = true;
      stopping = true;
      options.onIdle();
      return;
    }
    if (draining || now() - lastActive < idleMs) return;
    idleFired = true;
    options.onIdle();
  }

  return {
    handle, drain, checkIdle,
    /** Stop taking jobs; resolves when the job in hand is done. */
    async stop() { stopping = true; await draining; },
    get busy() { return draining !== null; },
    get exiting() { return idleFired; },
    listen(port: number): Server {
      const server = createServer(handle);
      server.listen(port, '0.0.0.0');
      const timer = setInterval(checkIdle, Math.max(50, Math.min(10_000, Math.floor(idleMs / 4))));
      server.on('close', () => clearInterval(timer));
      return server;
    },
  };
}
