// The combined AI worker's entry (AI-20): one machine per company (`wd-<slug>-ai`) for file AI,
// the designer and the writer's backup lane, later transcription and brochures. It never imports
// index.ts and starts only lanes whose own capability is on; each lane's job runs its own code.
// Started through `npm run start:ai`, which passes check-isolation.mjs --worker --entry=ai-worker.
//
// r1 (BW-3): the database binding is checked first (a wrong project or credential stops the
// worker), then the plan is asked, and only lanes in the plan are validated and started. A lane
// missing a provider key is skipped with a loud log and listed by /health; the others go on.
import { makeServiceClient } from './lib/serviceClient.js';
import { aiWorkerFetch, assertWorkerBinding, chooseLanes, lanesInPlan, LANES, switchedOnLanes, type AiLane } from './aiWorker/lanes.js';
import { cloudRunMode, createAiWorker, idleMsFrom, maxAwakeMsFrom } from './aiWorker/server.js';
import { randomUUID } from 'node:crypto';

/** After close(), a connection held open must not keep the machine running. */
const HARD_EXIT_MS = 15_000;

const on = switchedOnLanes(LANES);
if (on.length === 0) {
  // Nothing is switched on: exit cleanly, and the machine stays stopped.
  console.log('[ai-worker] no AI lane is switched on; exiting');
  process.exit(0);
}

const { origin } = assertWorkerBinding(process.env);
// Until the lanes are chosen, only the switched-on lanes' own lists apply (the plan read goes to
// this project alone); afterwards only the started lanes'.
const egress: { lanes: readonly AiLane[] } = { lanes: on };
// The hold (B9) goes to this worker's own address only, so it keeps the unwrapped fetch.
const cloudRun = cloudRunMode(process.env, globalThis.fetch, process.env.AI_WORKER_SECRET?.trim() || undefined);
globalThis.fetch = aiWorkerFetch(globalThis.fetch, () => egress.lanes, origin);
// On Cloud Run every copy is process 1: the revision and a random part tell copies apart.
const workerId = process.env.FLY_MACHINE_ID
  ?? (cloudRun.onCloudRun ? `${process.env.K_REVISION ?? 'cloud-run'}-${randomUUID().slice(0, 8)}` : `ai-worker-${process.pid}`);
const sb = makeServiceClient({ SUPABASE_URL: origin, SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY!, WORKER_ID: workerId },
  'app-ai-worker', { requestTimeoutMs: 120_000 });

const offered = await lanesInPlan(sb, on);
const { started: lanes, refused } = chooseLanes(process.env, on, offered);
egress.lanes = lanes;
for (const r of refused) console.error(`[ai-worker] lane ${r.key} not started: ${r.reason}`);
const started = lanes.map((lane) => ({ key: lane.key, run: lane.start({ sb, workerId }) }));

const exitSoon = (code: number) => { setTimeout(() => process.exit(code), HARD_EXIT_MS).unref(); };
let server: ReturnType<ReturnType<typeof createAiWorker>['listen']>;
const worker = createAiWorker({
  lanes: started,
  refused,
  inPlan: async (current) => {
    const offeredNow = new Set((await lanesInPlan(sb, lanes.filter((l) => current.some((s) => s.key === l.key)))).map((l) => l.key));
    return current.filter((s) => offeredNow.has(s.key));
  },
  secret: process.env.AI_WORKER_SECRET?.trim() || undefined,
  idleMs: idleMsFrom(process.env),
  maxAwakeMs: maxAwakeMsFrom(process.env),
  selfExit: !cloudRun.onCloudRun,
  hold: cloudRun.hold,
  onIdle: () => {
    console.log('[ai-worker] idle; exiting so the machine stops');
    exitSoon(0);
    server.close(() => process.exit(0));
  },
});
if (!process.env.AI_WORKER_SECRET?.trim()) console.warn('[ai-worker] AI_WORKER_SECRET is not set: no wake is accepted');
if (cloudRun.problem) console.warn(`[ai-worker] Cloud Run: ${cloudRun.problem}`);
else if (cloudRun.onCloudRun) console.log('[ai-worker] Cloud Run: no idle exit; a request to itself is held while it works');
server = worker.listen(Number(process.env.PORT ?? 8080));
console.log(`[ai-worker] lanes: ${started.map((s) => s.key).join(', ') || 'none'}${refused.length ? `; not started: ${refused.map((r) => r.key).join(', ')}` : ''}`);
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => { void worker.stop().then(() => server.close(() => process.exit(0))); });
}
// A machine started by a wake drains at once; the wake itself drains too, which only looks again.
void worker.drain();
