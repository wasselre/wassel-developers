// The connect relay (infra/connect-relay) on Google Cloud Run (docs/cloud-run.md): its two Web
// functions at the addresses its vercel.json rewrites give them, with the address unchanged
// (the functions read it). Nothing else is served. /healthz answers the load balancer.
import { createServer } from 'node:http';
import { createApp, settlePending } from './app';

const app = createApp({
  routes: [
    { path: '/api/index', aliases: ['/start/x_ads', '/callback/[platform]'], load: () => import('../infra/connect-relay/api/index') },
    { path: '/api/deletion', aliases: ['/data-deletion/meta', '/data-deletion/status'], load: () => import('../infra/connect-relay/api/deletion') },
  ],
  distDir: process.env.APP_DIST_DIR ?? '/nonexistent',
  behindLoadBalancer: process.env.APP_BEHIND_LOAD_BALANCER === 'true',
  spaFallback: false,
  health: { path: '/healthz', service: 'connect-relay' },
});
const server = createServer((req, res) => { void app(req, res); });
server.listen(Number(process.env.PORT ?? 8080), () => console.log(JSON.stringify({ severity: 'INFO', message: 'connect relay listening' })));
process.on('SIGTERM', () => { server.close(); void settlePending(2_000).finally(() => process.exit(0)); });
