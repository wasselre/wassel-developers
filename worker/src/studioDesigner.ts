// The designer's own entry point: never imports index.ts or starts any other job.
import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { makeServiceClient } from './lib/serviceClient.js';
import { designerFetch, loadDesignerEnvironment } from './studioDesigner/capability.js';
import { runOne, sweep } from './studioDesigner/runner.js';

const POLL_MS = 4_000;
const IDLE_MS = 30_000;
const WATCHDOG_MS = 5 * 60_000;

const env = loadDesignerEnvironment();
globalThis.fetch = designerFetch(globalThis.fetch);
const sb = makeServiceClient(env, 'app-studio-designer', { requestTimeoutMs: 120_000 });
let stopping = false;
let busy = false;
let lastClaimOk = Date.now();
const server = createServer((req, res) => {
  if (req.method !== 'GET' || req.url !== '/healthz') { res.writeHead(404).end(); return; }
  res.writeHead(busy || Date.now() - lastClaimOk < 180_000 ? 200 : 503, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ application: 'wassel-developers', capability: 'designer-only',
    project: process.env.APP_PROJECT_REF, sha: process.env.RELEASE_SHA ?? 'local', busy }));
});
server.listen(Number(process.env.PORT ?? 8080), '0.0.0.0');
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { stopping = true; });

let lastSweep = 0;
while (!stopping) {
  let claimed = false;
  let wait = POLL_MS;
  try {
    busy = true;
    claimed = await runOne({ sb, workerId: env.WORKER_ID });
    lastClaimOk = Date.now();
    if (Date.now() - lastSweep > WATCHDOG_MS) {
      lastSweep = Date.now();
      await sweep(sb);
    }
  } catch (e) {
    console.error(`[studio-designer] ${e instanceof Error ? e.message : String(e)}`);
    wait = IDLE_MS;
  } finally {
    busy = false;
  }
  if (!claimed && !stopping) await sleep(wait);
}
await new Promise<void>((resolve) => server.close(() => resolve()));
