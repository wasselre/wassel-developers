// The combined AI worker's entry (AI-20): one machine per company (`wd-<slug>-ai`) for file AI,
// the designer and the writer's backup lane, later transcription and brochures. It never imports
// index.ts and starts only lanes whose own capability is on; each lane's job runs its own code.
// Started through `npm run start:ai`, which passes check-isolation.mjs --worker --entry=ai-worker.
import { makeServiceClient } from './lib/serviceClient.js';
import { aiWorkerFetch, enabledLanes, lanesInPlan, LANES } from './aiWorker/lanes.js';
import { createAiWorker, idleMsFrom } from './aiWorker/server.js';

const lanes = enabledLanes(process.env, LANES);
if (lanes.length === 0) {
  // Nothing is switched on: exit cleanly, and the machine stays stopped.
  console.log('[ai-worker] no AI lane is switched on; exiting');
  process.exit(0);
}

const ref = process.env.APP_PROJECT_REF!.trim();
globalThis.fetch = aiWorkerFetch(globalThis.fetch, lanes, `https://${ref}.supabase.co`);
const workerId = process.env.FLY_MACHINE_ID ?? `ai-worker-${process.pid}`;
// Every lane's validator has already checked this URL and the service credential's project.
const sb = makeServiceClient({ SUPABASE_URL: `https://${ref}.supabase.co`, SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY!, WORKER_ID: workerId },
  'app-ai-worker', { requestTimeoutMs: 120_000 });
const started = lanes.map((lane) => ({ key: lane.key, run: lane.start({ sb, workerId }) }));

let server: ReturnType<ReturnType<typeof createAiWorker>['listen']>;
const worker = createAiWorker({
  lanes: started,
  inPlan: async (current) => {
    const offered = new Set((await lanesInPlan(sb, lanes.filter((l) => current.some((s) => s.key === l.key)))).map((l) => l.key));
    return current.filter((s) => offered.has(s.key));
  },
  secret: process.env.AI_WORKER_SECRET?.trim() || undefined,
  idleMs: idleMsFrom(process.env),
  onIdle: () => {
    console.log('[ai-worker] idle; exiting so the machine stops');
    server.close(() => process.exit(0));
  },
});
if (!process.env.AI_WORKER_SECRET?.trim()) console.warn('[ai-worker] AI_WORKER_SECRET is not set: no wake is accepted');
server = worker.listen(Number(process.env.PORT ?? 8080));
console.log(`[ai-worker] lanes: ${started.map((s) => s.key).join(', ')}`);
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => { void worker.stop().then(() => server.close(() => process.exit(0))); });
}
// A machine started by a wake drains at once; the wake itself drains too, which only looks again.
void worker.drain();
