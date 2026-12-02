// Wassel HQ (control/app) on Google Cloud Run (docs/cloud-run.md): its built files only, with
// the headers scripts/jobs/build-hq.mjs gives it on Vercel. HQ routes by the address hash, so
// there is no single-page fallback. /healthz answers the load balancer.
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createApp, settlePending } from './app';

const here = dirname(fileURLToPath(import.meta.url));
const SECURITY = { 'X-Frame-Options': 'DENY', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' };

export const hqFileHeaders = (path: string): Record<string, string> =>
  path === '/version.json' ? { ...SECURITY, 'Cache-Control': 'no-store' } : SECURITY;

const app = createApp({
  routes: [],
  distDir: process.env.APP_DIST_DIR ?? join(here, '..', '..', 'dist'),
  behindLoadBalancer: process.env.APP_BEHIND_LOAD_BALANCER === 'true',
  spaFallback: false,
  fileHeaders: hqFileHeaders,
  health: { path: '/healthz', service: 'wassel-hq' },
});
const server = createServer((req, res) => { void app(req, res); });
server.listen(Number(process.env.PORT ?? 8080), () => console.log(JSON.stringify({ severity: 'INFO', message: 'hq server listening' })));
process.on('SIGTERM', () => { server.close(); void settlePending(2_000).finally(() => process.exit(0)); });
