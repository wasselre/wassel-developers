/**
 * The screen checks' dev servers serve pages built once (owner, 14 Dec 2026; scripts/ci/preview-builds.mjs builds them).
 * vite.config.ts adds prebuiltPreviewPlugin while DESIGN_PREVIEW_BUILDS names the folder of builds: it serves a build's
 * pages and files when that build is of exactly this commit, configuration and VITE_ values, and leaves everything
 * else to Vite. Unset, it is not there. This module only serves: it is part of the app's Vite configuration, so it
 * has no work of its own to run (the builder is scripts/ci/preview-builds.mjs).
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative, resolve } from 'node:path';

/** The folder of built files in the served URL space: no source path starts with it. */
export const ASSETS = '__prebuilt';

// ---- The key that ties a build to a server -------------------------------------------------------------------------

/** The VITE_ values as Vite reads them (its loadEnv: .env files and the environment), sorted. */
export const viteValues = (env) => Object.fromEntries(Object.entries(env).filter(([name]) => name.startsWith('VITE_')).sort(([a], [b]) => (a < b ? -1 : 1)));

/** The key of a configuration (path from the repository) and its VITE_ values. */
export function buildKey(config, values) {
  return createHash('sha256').update(JSON.stringify({ config, env: viteValues(values) })).digest('hex').slice(0, 16);
}

/**
 * The commit and whether the files a build reads are as committed (the check runs against exactly those). Where git
 * cannot answer (GitHub's browser image has no git for the mounted checkout), DESIGN_PREVIEW_HEAD names the commit the
 * job checked out: a fresh checkout that nothing edits. Without either, nothing is served from a build.
 */
export function sourceState(dir, env = process.env) {
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  try {
    return { head: git('rev-parse', 'HEAD'), clean: git('status', '--porcelain', '--untracked-files=no') === '' };
  } catch (error) {
    const head = env.DESIGN_PREVIEW_HEAD?.trim();
    if (/^[0-9a-f]{40}$/.test(head ?? '')) return { head, clean: true };
    throw error;
  }
}

// ---- Serving: the plugin vite.config.ts adds while DESIGN_PREVIEW_BUILDS is set ------------------------------------

const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.pdf': 'application/pdf', '.wasm': 'application/wasm', '.txt': 'text/plain' };

/**
 * The dev server's plugin: serves a matching build's pages and files, and leaves everything else to Vite. `dir` is
 * DESIGN_PREVIEW_BUILDS; null when unset, so the plugin is not there at all (every local run, the app's own build).
 */
export function prebuiltPreviewPlugin({ dir = process.env.DESIGN_PREVIEW_BUILDS, state = sourceState } = {}) {
  if (!dir) return null;
  let build = null;
  let note = () => {};
  let why = '';
  return {
    name: 'wassel-prebuilt-previews',
    apply: 'serve',
    configResolved(config) {
      const configPath = config.configFile ? relative(config.root, config.configFile).split('\\').join('/') : '';
      const key = buildKey(configPath, config.env);
      const folder = join(resolve(config.root, dir), key);
      const log = join(resolve(config.root, dir), 'used.log');
      note = (line) => { try { appendFileSync(log, `${new Date().toISOString()} ${key} ${line}\n`); } catch { /* the log is a report only */ } };
      let manifest = null;
      try { manifest = JSON.parse(readFileSync(join(folder, 'build.json'), 'utf8')); } catch { /* no build for this key */ }
      // Told once a dev server starts (configureServer): `vite optimize` resolves the same configuration and serves nothing.
      if (!manifest) { why = `none for ${configPath} ${JSON.stringify(viteValues(config.env))}: Vite serves everything`; return; }
      let current;
      try { current = state(config.root); } catch { current = null; }
      if (!current?.clean || current.head !== manifest.head) { why = `stale (built from ${manifest.head.slice(0, 12)}, here ${current?.head?.slice(0, 12) ?? 'unknown'}${current?.clean === false ? ', changed files' : ''}): Vite serves everything`; return; }
      build = { folder, manifest };
      why = `serving ${manifest.pages.length} built pages for ${configPath}`;
    },
    configureServer(server) {
      note(why);
      if (!build) return undefined;
      const send = (response, file, type) => {
        response.statusCode = 200;
        response.setHeader('Content-Type', `${type}${/^text\/|javascript|json|svg/.test(type) ? '; charset=utf-8' : ''}`);
        response.setHeader('Cache-Control', 'no-cache');
        response.end(readFileSync(file));
      };
      const pathOf = (url) => decodeURIComponent(new URL(url ?? '/', 'http://x').pathname);
      // Before Vite's own: the build's files. (A module a check imports into a built page is the build's own copy
      // through the page's import map, scripts/ci/preview-builds.mjs withImportMap.)
      server.middlewares.use((request, response, next) => {
        if (request.method !== 'GET' && request.method !== 'HEAD') return next();
        const path = pathOf(request.url);
        if (path.startsWith(`/${ASSETS}/`)) {
          const file = join(build.folder, path);
          if (file.startsWith(join(build.folder, ASSETS)) && existsSync(file) && statSync(file).isFile()) return send(response, file, TYPES[extname(file)] ?? 'application/octet-stream');
        }
        return next();
      });
      // After Vite chose the page (its own fallback to the .html of a route): the built page, when there is one.
      return () => server.middlewares.use((request, response, next) => {
        if (request.method !== 'GET' && request.method !== 'HEAD') return next();
        const path = pathOf(request.url);
        if (!path.endsWith('.html')) return next();
        const page = path.slice(1);
        if (build.manifest.pages.includes(page)) {
          note(`built ${page}`);
          return send(response, join(build.folder, page), 'text/html');
        }
        note(`not built ${page}: Vite serves it`);
        return next();
      });
    },
  };
}
