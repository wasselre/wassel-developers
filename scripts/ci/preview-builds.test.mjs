import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { buildKey, prebuiltPreviewPlugin, sourceState } from './prebuilt-previews.mjs';
import { configOf, envOverridesOf, needsOf, pagesOf, plan, report, runtimeModulesOf, withImportMap } from './preview-builds.mjs';

const VITE = "spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1'])";
const dirs = [];
const tempDir = () => { const dir = mkdtempSync(join(tmpdir(), 'preview-builds-')); dirs.push(dir); return dir; };
afterAll(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

describe('what a check needs, read from its source', () => {
  it('names the configuration: the app\'s own, a screen configuration, or none when it names two', () => {
    expect(configOf(VITE)).toBe('vite.config.ts');
    expect(configOf("'--config', 'src/dev/screens/property/vite.config.mjs'")).toBe('src/dev/screens/property/vite.config.mjs');
    expect(configOf("'src/dev/screens/a/vite.config.mjs' 'src/dev/screens/b/vite.config.mjs'")).toBeNull();
  });

  it('reads the VITE_ values a check gives its server, and refuses what it cannot read', () => {
    const source = "const ref = 'fakeabcdefghijklmno1'; env: { VITE_APP_PROJECT_REF: ref, VITE_SUPABASE_URL: `https://${ref}.supabase.co`, VITE_SUPABASE_ANON_KEY: '' }";
    expect(envOverridesOf(source)).toEqual({ VITE_APP_PROJECT_REF: 'fakeabcdefghijklmno1', VITE_SUPABASE_URL: 'https://fakeabcdefghijklmno1.supabase.co', VITE_SUPABASE_ANON_KEY: '' });
    expect(envOverridesOf("VITE_X: `${other}`")).toBeNull();
    expect(envOverridesOf("VITE_X: 'a', VITE_X: 'b'")).toBeNull();
    expect(envOverridesOf("VITE_X: `${ref}`")).toBeNull();
    expect(envOverridesOf(VITE)).toEqual({});
  });

  it('keeps only pages that exist and modules no page loads as its entry', () => {
    expect(pagesOf("goto('/a-preview.html?x=1'); 'missing.html'", ['a-preview.html', 'b-preview.html'])).toEqual(['a-preview.html']);
    expect(runtimeModulesOf("import('/src/main.tsx'); await import('/src/lib/services.ts')", new Set(['/src/main.tsx']))).toEqual(['/src/lib/services.ts']);
  });

  it('needs nothing for a check that starts no Vite server of its own', () => {
    expect(needsOf('reads-files.mjs', "readFileSync('a-preview.html')")).toBeNull();
  });
});

describe('the builds the chosen checks need', () => {
  const sources = {
    'a.mjs': `${VITE} '/design-standard-followups-preview.html'`,
    'b.mjs': `${VITE} '/design-standard-clientpage-preview.html'`,
    'c.mjs': `${VITE} const ref = 'fakeabcdefghijklmno1'; env: { VITE_APP_PROJECT_REF: ref } '/design-standard-clientpage-preview.html'`,
    'd.mjs': `${VITE} VITE_X: \`\${unknown}\` '/design-standard-clientpage-preview.html'`,
  };
  const read = (file) => sources[file];

  it('builds one set per configuration and VITE_ values, and leaves unreadable checks to Vite', () => {
    const { builds, unread } = plan(Object.keys(sources), { env: { VITE_APP_PROJECT_REF: 'fakelocalproject0000' }, read });
    expect(unread).toEqual(['d.mjs']);
    expect(builds).toHaveLength(2);
    const shared = builds.find((b) => b.checks.length === 2);
    expect(shared.checks).toEqual(['a.mjs', 'b.mjs']);
    expect(shared.pages).toEqual(['design-standard-clientpage-preview.html', 'design-standard-followups-preview.html']);
    expect(shared.values.VITE_APP_PROJECT_REF).toBe('fakelocalproject0000');
    const own = builds.find((b) => b.checks[0] === 'c.mjs');
    expect(own.values.VITE_APP_PROJECT_REF).toBe('fakeabcdefghijklmno1');
    expect(own.key).toBe(buildKey('vite.config.ts', own.values));
  });
});

describe('the dev server plugin', () => {
  const HEAD = 'a'.repeat(40);
  const values = { VITE_APP_PROJECT_REF: 'fakelocalproject0000' };
  const key = buildKey('vite.config.ts', values);
  function fixture() {
    const dir = tempDir();
    const folder = join(dir, key);
    mkdirSync(join(folder, '__prebuilt'), { recursive: true });
    writeFileSync(join(folder, 'build.json'), JSON.stringify({ head: HEAD, key, pages: ['p-preview.html'], modules: { '/src/lib/x.ts': { file: '__prebuilt/x.js' } } }));
    writeFileSync(join(folder, 'p-preview.html'), '<html>built</html>');
    writeFileSync(join(folder, '__prebuilt', 'x.js'), 'export const a = 1;');
    return dir;
  }
  function server(dir, state) {
    const plugin = prebuiltPreviewPlugin({ dir, state: () => state });
    plugin.configResolved({ root: '/repo', configFile: '/repo/vite.config.ts', env: { ...values, MODE: 'development' } });
    const pre = []; const post = [];
    let after = false;
    const middlewares = { use: (fn) => (after ? post : pre).push(fn) };
    const late = plugin.configureServer({ middlewares });
    after = true;
    late?.();
    const call = (stack, url, extra = {}) => {
      const response = { statusCode: 0, headers: {}, body: null, setHeader(name, value) { this.headers[name] = value; }, end(body) { this.body = String(body); } };
      let passed = false;
      stack[0]?.({ method: 'GET', url, originalUrl: extra.originalUrl ?? url, headers: extra.headers ?? {} }, response, () => { passed = true; });
      return passed || !stack.length ? null : response;
    };
    return { pre: (url, extra) => call(pre, url, extra), post: (url, extra) => call(post, url, extra) };
  }

  it('is not there without DESIGN_PREVIEW_BUILDS', () => {
    expect(prebuiltPreviewPlugin({ dir: '' })).toBeNull();
  });

  it('serves a build of this commit: its pages and its files, and leaves source modules to Vite', () => {
    const dir = fixture();
    const s = server(dir, { head: HEAD, clean: true });
    expect(s.post('/p-preview.html', { originalUrl: '/p' }).body).toBe('<html>built</html>');
    expect(s.pre('/__prebuilt/x.js').body).toBe('export const a = 1;');
    expect(s.pre('/src/lib/x.ts')).toBeNull();
    expect(s.pre('/__prebuilt/missing.js')).toBeNull();
    expect(s.post('/other-preview.html')).toBeNull();
    expect(s.pre('/__prebuilt/../build.json')).toBeNull();
    expect(readFileSync(join(dir, 'used.log'), 'utf8')).toMatch(/serving 1 built pages[\s\S]*built p-preview\.html[\s\S]*not built other-preview\.html/);
  });

  it('serves nothing from a build of another commit or with changed files', () => {
    for (const state of [{ head: 'b'.repeat(40), clean: true }, { head: HEAD, clean: false }]) {
      const dir = fixture();
      const s = server(dir, state);
      expect(s.post('/p-preview.html')).toBeNull();
      expect(s.pre('/__prebuilt/x.js')).toBeNull();
      expect(readFileSync(join(dir, 'used.log'), 'utf8')).toMatch(/stale/);
    }
  });

  it('takes the commit from DESIGN_PREVIEW_HEAD only where git cannot answer', () => {
    const dir = tempDir();
    expect(sourceState(dir, { DESIGN_PREVIEW_HEAD: HEAD })).toEqual({ head: HEAD, clean: true });
    expect(() => sourceState(dir, { DESIGN_PREVIEW_HEAD: 'not-a-commit' })).toThrow();
    expect(sourceState(process.cwd(), { DESIGN_PREVIEW_HEAD: HEAD }).head).not.toBe(HEAD);
  });
});

describe('a built page\'s import map', () => {
  it('maps the modules a check imports into the page to the build\'s copies, first in <head>', () => {
    const html = '<!doctype html>\n<html lang="ar">\n  <head>\n    <meta charset="UTF-8" />\n    <script type="module" src="/__prebuilt/p.js"></script>\n  </head>\n</html>';
    const out = withImportMap(html, { '/src/stores/appStore.ts': { file: '__prebuilt/module-0-appStore-ts.js' } });
    expect(out).toContain('<head>\n    <script type="importmap">{"imports":{"/src/stores/appStore.ts":"/__prebuilt/module-0-appStore-ts.js"}}</script>\n    <meta charset');
    expect(withImportMap(html, {})).toBe(html);
  });
});

describe('the report of what the servers served', () => {
  it('counts built pages and names what Vite served', () => {
    const log = [
      '2026-12-14T00:00:00Z k1 serving 2 built pages for vite.config.ts',
      '2026-12-14T00:00:01Z k1 built a-preview.html',
      '2026-12-14T00:00:02Z k1 built a-preview.html',
      '2026-12-14T00:00:03Z k1 not built b-preview.html: Vite serves it',
      '2026-12-14T00:00:04Z k2 none for x {}: Vite serves everything',
    ].join('\n');
    expect(report(log)).toBe('Pages served from the build made once: 1 (a-preview.html).\nPages Vite served as before (not built): b-preview.html.\nServers that used no build: none for x {}.');
  });
});
