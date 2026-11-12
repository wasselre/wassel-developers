// Dedicated file lane: never imports index.ts or starts another company's jobs.
import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { makeServiceClient } from './lib/serviceClient.js';
import { loadFileAiEnvironment, fileAiFetch } from './fileAi/capability.js';
import { runFileAiOne, sweepFileAi } from './fileAi/lane.js';

const env = loadFileAiEnvironment();
globalThis.fetch = fileAiFetch(globalThis.fetch);
const sb = makeServiceClient(env, 'app-file-ai', { requestTimeoutMs: 120_000 });
let stopping = false;
let busy = false;
let lastClaimOk = Date.now();
const server = createServer((req, res) => {
  if (req.method !== 'GET' || req.url !== '/healthz') { res.writeHead(404).end(); return; }
  res.writeHead(busy || Date.now() - lastClaimOk < 180_000 ? 200 : 503, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ application: 'wassel-developers', capability: 'file-enrichment-only',
    project: process.env.APP_PROJECT_REF, sha: process.env.RELEASE_SHA ?? 'local', busy }));
});
server.listen(Number(process.env.PORT ?? 8080), '0.0.0.0');
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { stopping = true; });

let lastSweep = 0;
while (!stopping) {
  let claimed = false;
  try {
    busy = true;
    claimed = await runFileAiOne(sb, env.WORKER_ID);
    lastClaimOk = Date.now();
    if (Date.now() - lastSweep > 300_000) {
      lastSweep = Date.now();
      await sweepFileAi(sb);
    }
  } catch (e) { console.error(`[file-ai] ${e instanceof Error ? e.message : String(e)}`); }
  finally { busy = false; }
  if (!claimed && !stopping) await sleep(3000);
}
await new Promise<void>(resolve => server.close(() => resolve()));
