/// <reference types="vitest/config" />
import { appendFileSync } from 'node:fs';
import { createLogger, defineConfig, loadEnv, type Logger, type Plugin } from 'vite';
import { configDefaults } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'path';
import { validateProjectEnv } from './scripts/validate-project-env.mjs';
import { readAcceptedDrift, readChain } from './scripts/fleet/lib/chain.mjs';
import { codeSwitches } from './scripts/fleet/lib/release.mjs';
import { prebuiltPreviewPlugin } from './scripts/ci/prebuilt-previews.mjs';

// What this build expects of its company's database, for the health page (src/lib/health): every
// migration file with the start of its hash, the reviewed differences of this company only, and the
// code's on/off switches.
const releaseFacts = (ownRef: string | undefined) => ({
  migrations: readChain(path.resolve(__dirname, 'supabase/migrations')).map((m: { file: string; sha256: string }) => [m.file, m.sha256.slice(0, 16)]),
  accepted: readAcceptedDrift(path.resolve(__dirname, 'scripts/fleet/accepted-drift.json'))
    .filter((d: { ref: string }) => d.ref === ownRef)
    .map((d: { ref: string; file: string; applied: string }) => [d.ref, d.file, d.applied.slice(0, 16)]),
  switches: codeSwitches(path.resolve(__dirname, 'config')),
});

// Build version stamp — used by the in-app update detector.
// On Vercel git deploys: `VERCEL_GIT_COMMIT_SHA` is set automatically per build.
// On Vercel CLI deploys (which carry no commit context): the env var is
// either unset or a string of zeros — both treated as fallback.
// Locally: falls back to a timestamp so dev rebuilds still differ.
// Off Vercel (the Google build, docs/cloud-run.md) the build passes APP_COMMIT_SHA instead.
const rawSha = (process.env.VERCEL_GIT_COMMIT_SHA ?? process.env.APP_COMMIT_SHA ?? '').trim();
const isZeroes = /^0+$/.test(rawSha);
const buildVersion =
  rawSha && !isZeroes
    ? rawSha.slice(0, 12)
    : `dev-${new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14)}`;

/**
 * Dev-only: run SELECTED `/api/*` functions from THIS checkout inside the vite
 * dev server, so a new endpoint can be tested locally before it is deployed.
 * Opt-in: `WASSEL_DEV_LOCAL_API=client-prefs/from-text,other` (paths under
 * api/, without .ts). Every other `/api` path still falls through to
 * `WASSEL_DEV_API_PROXY`. The handler gets the raw Node req/res, exactly like
 * a Vercel nodejs function; server env (.env.local) is copied into
 * process.env for it. Never active in a build.
 */
function localApiPlugin(names: string[], env: Record<string, string>): Plugin {
  return {
    name: 'wassel-local-api',
    apply: 'serve',
    configureServer(server) {
      for (const [k, v] of Object.entries(env)) if (process.env[k] === undefined) process.env[k] = v;
      server.middlewares.use(async (req, res, next) => {
        const path = (req.url ?? '').split('?')[0] ?? '';
        const name = names.find((n) => path === `/api/${n}`);
        if (!name) return next();
        try {
          const mod = (await server.ssrLoadModule(`/api/${name}.ts`)) as {
            default: (q: typeof req, s: typeof res) => Promise<void>;
          };
          await mod.default(req, res);
        } catch (err) {
          console.error(`[local-api] /api/${name} failed:`, err);
          if (!res.headersSent) {
            res.statusCode = 500;
            res.setHeader('Content-Type', 'application/json');
          }
          res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
        }
      });
    },
  };
}

/**
 * The rendered design checks start Vite with its output ignored. When DESIGN_VITE_LOG names a file (set by
 * scripts/product/check-design-screens.mjs for each check), Vite's messages also go there, so a failed check can show
 * what the server did meanwhile: a dependency optimised mid-run, a reload it asked for, an error it hit.
 */
function designCheckLogger(file: string | undefined): Logger | undefined {
  if (!file) return undefined;
  const logger = createLogger('info', { allowClearScreen: false });
  const write = (level: string, message: string) => {
    try {
      appendFileSync(file, `${new Date().toISOString()} ${level} ${message.replace(/\x1b\[[0-9;]*m/g, '').trim()}\n`);
    } catch { /* the log is only an aid */ }
  };
  const { info, warn, warnOnce, error } = logger;
  logger.info = (message, options) => { write('info', message); info(message, options); };
  logger.warn = (message, options) => { write('warn', message); warn(message, options); };
  logger.warnOnce = (message, options) => { write('warn', message); warnOnce(message, options); };
  logger.error = (message, options) => { write('error', message); error(message, options); };
  return logger;
}

// Tests run as a clearly fake company: the guards need a deployment to compare with.
const FAKE_REF = 'faketestproject00000';
const FAKE_DEPLOYMENT = {
  APP_PROJECT_REF: FAKE_REF,
  VITE_APP_PROJECT_REF: FAKE_REF,
  APP_ORIGIN: 'https://app.invalid',
  SUPABASE_URL: `https://${FAKE_REF}.supabase.co`,
  VITE_SUPABASE_URL: `https://${FAKE_REF}.supabase.co`,
  WAHA_PROXY_URL: 'https://gateway.invalid',
  META_APP_ID: '100000000000001',
  META_AD_ACCOUNT_ID: '100000000000002',
  META_PAGE_ID: '100000000000003',
  META_INSTAGRAM_ID: '100000000000004',
  META_INSTAGRAM_HANDLE: 'fake_instagram',
  BUNDLE_SOCIAL_ORGANIZATION_ID: '00000000-0000-4000-8000-000000000001',
  BUNDLE_SOCIAL_TEAM_ID: '00000000-0000-4000-8000-000000000002',
  BUNDLE_SOCIAL_INSTAGRAM_ACCOUNT_ID: '00000000-0000-4000-8000-000000000003',
  BUNDLE_SOCIAL_INSTAGRAM_EXTERNAL_ID: '100000000000004',
  BUNDLE_SOCIAL_INSTAGRAM_HANDLE: 'fake_instagram',
};

export default defineConfig(({ command, mode }) => {
  // `vite dev` serves the SPA only — the `/api/*` Vercel functions do not run
  // here, so every API-driven surface (the Marketing workspace, chats, decks…)
  // 404s locally. Opt-in escape hatch for live verification: set
  // `WASSEL_DEV_API_PROXY=https://app.invalid` in `.env.local` and the dev
  // server forwards `/api` to that origin (same-origin from the browser's
  // point of view, so the user's Supabase JWT rides along and CORS never
  // enters). Unset = unchanged behaviour. Never a default: it points a dev
  // tab at PRODUCTION data.
  const devEnv = loadEnv(mode, process.cwd(), '');
  // A build is bound to one project and fails closed. The dev server and the tests
  // may run with no project at all (offline), but never with a mismatched one.
  const deployment = { ...devEnv, ...process.env };
  if (command === 'build' || deployment.SUPABASE_URL || deployment.VITE_SUPABASE_URL || deployment.VITE_SUPABASE_READ_URL) {
    validateProjectEnv(deployment);
  }
  const apiProxy = '';
  const localApis = (devEnv.WASSEL_DEV_LOCAL_API ?? '').split(',').map((s) => s.trim()).filter((s) => /^[a-z0-9/-]+$/i.test(s));
  // The cloud checks run several rendered checks at once (scripts/ci/screens.mjs). Each check's Vite then keeps its
  // prebundled dependencies in its own folder, so one server optimising again never changes another's files. Unset
  // (every local run and the build): Vite's own default.
  const designCacheDir = command === 'serve' ? process.env.DESIGN_VITE_CACHE_DIR?.trim() : '';
  return {
  customLogger: command === 'serve' ? designCheckLogger(process.env.DESIGN_VITE_LOG?.trim()) : undefined,
  ...(designCacheDir ? { cacheDir: designCacheDir } : {}),
  // The screen checks on GitHub (DESIGN_PREVIEW_BUILDS, scripts/ci/preview-builds.mjs): the dev server serves pages
  // built once for this commit, configuration and VITE_ values (scripts/ci/prebuilt-previews.mjs), and everything else
  // as always. Unset: not there.
  plugins: [react(), ...(localApis.length ? [localApiPlugin(localApis, devEnv)] : []), prebuiltPreviewPlugin()],
  // Honor an assigned PORT (Claude preview tooling / parallel worktree dev
  // servers all sharing one machine) — falls back to the historical fixed
  // port. Explicit `--port` CLI flags still win over this.
  server: {
    port: Number(process.env.PORT) || 5182,
    ...(apiProxy
      ? { proxy: { '/api': { target: apiProxy, changeOrigin: true, secure: true } } }
      : {}),
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
    // Dedupe React so a parent-vs-worktree node_modules layout (or any other
    // accidental dual-install) can't end up with two React copies in the
    // bundle, which would trip "Invalid hook call" in dev. Harmless on a
    // single-install setup.
    dedupe: ['react', 'react-dom'],
  },
  // Inject the build version into the bundle as a literal — readable at
  // runtime as `__BUILD_VERSION__`. The version poller compares this against
  // /api/version to detect when a new build is live and prompt the user to
  // reload, instead of asking real users to clear their browser cache.
  define: {
    __BUILD_VERSION__: JSON.stringify(buildVersion),
    __RELEASE_FACTS__: JSON.stringify(releaseFacts(deployment.VITE_APP_PROJECT_REF?.trim())),
  },
  test: {
    env: FAKE_DEPLOYMENT,
    exclude: [...configDefaults.exclude, 'dist/**', 'scripts/product/check-design.test.mjs', 'scripts/product/check-screens.test.mjs'],
    // Tests that start a database get a longer time limit for starting it (not for what they check): see the file.
    setupFiles: ['scripts/vitest-database-time-limit.mjs'],
    // Windows starts processes (git, node) far slower than Linux, so a full run there overruns vitest's 5 s per test
    // under load; GitHub's Linux machines keep the 5 s default.
    ...(process.platform === 'win32' ? { testTimeout: 30_000 } : {}),
  },
  };
});
