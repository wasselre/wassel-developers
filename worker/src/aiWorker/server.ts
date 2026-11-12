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
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { LaneKey, LaneRun, RefusedLane } from './lanes.js';

export const DEFAULT_IDLE_MS = 300_000;
export const DEFAULT_MAX_AWAKE_MS = 7_200_000;
const SWEEP_EVERY_MS = 300_000;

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
    return draining;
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
      res.writeHead(202, { 'content-type': 'application/json' });
      res.end('{"accepted":true}');
      req.resume();
      if (!stopping) void drain();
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
