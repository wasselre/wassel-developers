// Entry point of the app image for Google Cloud Run (docs/cloud-run.md). Built by
// server/build.mjs into server/dist/, next to the app's own dist/. Cloud Run sends PORT
// and SIGTERM; work handed to waitUntil() gets up to 9 seconds to finish after SIGTERM.
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import middleware, { config as middlewareConfig } from '../middleware';
import { createApp, settlePending } from './app';
import { routes } from './.generated/routes';

const here = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT ?? 8080);

// `node server/dist/index.js --check-routes`: load every route once, as the image build's test does,
// so a route that cannot load in the bundle fails the build instead of its first caller.
if (process.argv.includes('--check-routes')) {
  const failed: string[] = [];
  for (const route of routes) {
    try { const module = await route.load(); if (typeof module.default !== 'function') failed.push(`${route.path}: no default handler`); }
    catch (error) { failed.push(`${route.path}: ${(error as Error).message}`); }
  }
  console.log(failed.length ? `routes that failed to load:\n${failed.join('\n')}` : `all ${routes.length} routes load`);
  process.exit(failed.length ? 1 : 0);
}

const app = createApp({
  routes,
  middleware,
  matcher: middlewareConfig.matcher,
  distDir: process.env.APP_DIST_DIR ?? join(here, '..', '..', 'dist'),
  behindLoadBalancer: process.env.APP_BEHIND_LOAD_BALANCER === 'true',
});

const server = createServer((req, res) => { void app(req, res); });
// Long routes (the writer tick, TikTok media) run up to 800 s on Vercel; Cloud Run's own timeout governs.
server.requestTimeout = 0;
server.headersTimeout = 65_000;
server.keepAliveTimeout = 620_000;
server.listen(port, () => console.log(JSON.stringify({ severity: 'INFO', message: `app server listening on ${port}`, routes: routes.length })));

process.on('SIGTERM', () => {
  server.close();
  // Cloud Run allows 10 s after SIGTERM: waitUntil() work gets up to 9 s of it (docs/cloud-run.md).
  void settlePending(9_000).finally(() => process.exit(0));
});
