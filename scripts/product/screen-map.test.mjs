import { afterAll, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHECK_GROUPS } from './screen-groups.mjs';
import { AREAS, buildScreenMap, chooseScreenChecks, frameChecks, GENERAL, LAYOUT_FRAME, mayReachScreens, migrationNames, SHARED, SPACE_GATE, workspaceOf, WORKSPACES } from './screen-map.mjs';

// A made-up repository: two checks, each opening its own preview page, with one module both pages share.
const root = mkdtempSync(join(tmpdir(), 'screen-map-test-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const write = (file, text) => { mkdirSync(dirname(join(root, file)), { recursive: true }); writeFileSync(join(root, file), text); };
write('scripts/product/rendered/alpha.mjs', "import { fixture } from '../../../src/dev/alphaFixture.mjs';\nimport { CONFIG } from '../../../src/dev/alphaServer.mjs';\nconst PREVIEW = '/alpha-preview.html';\nexport { fixture, PREVIEW, CONFIG };\n");
write('src/dev/alphaFixture.mjs', 'export const fixture = 1;\n');
write('scripts/product/rendered/beta.mjs', "const PREVIEW = '/beta-preview.html';\n// The page loads a module through Vite while it runs; the check reads files by path.\nexport const load = () => import('/src/beta/late.ts');\nexport const files = ['config/beta.json', 'src/beta/fixtures/'];\nexport { PREVIEW };\n");
write('alpha-preview.html', '<script type="module" src="/src/alpha/preview.tsx"></script>\n');
write('beta-preview.html', '<script type="module" src="/src/beta/preview.tsx"></script>\n');
write('src/alpha/preview.tsx', "import { shared } from '@/common/shared';\nimport './alpha.css';\nexport const page = () => <p>{shared}</p>;\n");
write('src/alpha/alpha.css', "@import './tokens.css';\n@import 'tailwindcss';\n.a { background: url('/brand/a.png'); }\n");
write('src/alpha/tokens.css', ':root { --a: 1px; }\n');
write('src/beta/preview.tsx', "import { shared } from '../common/shared';\nimport text from './words.txt?raw';\nimport { render } from '../../api/_lib/site/render';\nconst pages = import.meta.glob('./pages/*.tsx');\nexport { shared, text, pages, render };\n");
write('src/beta/words.txt', 'words\n');
write('src/beta/pages/One.tsx', 'export default 1;\n');
write('src/beta/late.ts', "export const late = 1;\nexport const rows = (db) => db.rpc('app_beta_rows');\n");
write('src/common/shared.ts', "export const shared = 'shared';\nexport const read = (db) => db.from('app_common_rows');\n");
write('src/alpha/preview.test.tsx', 'export {};\n');
// alpha starts Vite with its own configuration, which imports a helper and swaps in a fake (that imports a module).
write('src/dev/alphaServer.mjs', "export const CONFIG = 'src/dev/screens/alpha/vite.config.mjs';\n");
write('src/dev/screens/alpha/vite.config.mjs', "import { fileURLToPath } from 'node:url';\nimport { helper } from './helper.mjs';\nexport default { helper, resolve: { alias: [{ find: '@/lib/auth', replacement: fileURLToPath(new URL('./fakeAuth.ts', import.meta.url)) }] } };\n");
write('src/dev/screens/alpha/helper.mjs', 'export const helper = 1;\n');
write('src/dev/screens/alpha/fakeAuth.ts', "import { who } from './fakeWho';\nexport const auth = who;\n");
write('src/dev/screens/alpha/fakeWho.ts', "export const who = 'fake';\n");
// beta reads a configuration file and a folder of fixtures while it runs, and its page imports server code.
write('config/beta.json', '{}\n');
write('config/unused.json', '{}\n');
write('src/beta/fixtures/one.json', '{}\n');
write('api/_lib/site/render.ts', "export const render = () => 'html';\n");
write('api/unused.ts', 'export {};\n');

describe('screen map: the screen checks a change reaches', async () => {
  const map = await buildScreenMap(root);

  it('maps each check to its page, its modules (CSS imports, ?raw, glob folders, Vite-loaded) and its own files', () => {
    expect(map.error).toBeUndefined();
    expect(map.checks).toEqual(['alpha.mjs', 'beta.mjs']);
    const owners = (file) => [...(map.owners.get(file) ?? [])].sort();
    expect(owners('src/alpha/tokens.css')).toEqual(['alpha.mjs']);
    expect(owners('src/common/shared.ts')).toEqual(['alpha.mjs', 'beta.mjs']);
    expect(owners('src/beta/words.txt')).toEqual(['beta.mjs']);
    expect(owners('src/beta/pages/One.tsx')).toEqual(['beta.mjs']);
    expect(owners('src/beta/late.ts')).toEqual(['beta.mjs']);
    expect(owners('src/dev/alphaFixture.mjs')).toEqual(['alpha.mjs']);
    expect(owners('beta-preview.html')).toEqual(['beta.mjs']);
    // What a check names by path: its Vite configuration with what that imports and swaps in, files and folders it reads.
    expect(owners('src/dev/screens/alpha/vite.config.mjs')).toEqual(['alpha.mjs']);
    expect(owners('src/dev/screens/alpha/helper.mjs')).toEqual(['alpha.mjs']);
    expect(owners('src/dev/screens/alpha/fakeAuth.ts')).toEqual(['alpha.mjs']);
    expect(owners('src/dev/screens/alpha/fakeWho.ts')).toEqual(['alpha.mjs']);
    expect(owners('config/beta.json')).toEqual(['beta.mjs']);
    expect(owners('src/beta/fixtures/one.json')).toEqual(['beta.mjs']);
    expect(owners('api/_lib/site/render.ts')).toEqual(['beta.mjs']);
  });

  // The made-up repository's own areas and workspaces (the real ones name real checks: tested below).
  const options = {
    areas: [{ area: 'the made-up shared area', check: 'alpha.mjs', match: ['src/shared-area/', 'tokens.config'] }],
    workspaces: [{ name: 'Beta', check: 'beta.mjs', paths: ['src/beta/'], words: ['beta'] }],
    general: 'alpha.mjs',
  };
  const choose = (files, extra = {}) => chooseScreenChecks(files, map, { ...options, ...extra });

  it('runs only the checks that load a changed file, and says which file chose which', () => {
    expect(choose(['src/alpha/tokens.css'])).toEqual({ all: false, checks: ['alpha.mjs'], reason: 'each changed file checked once: 1 screen check', why: ['alpha.mjs: src/alpha/tokens.css (loaded only here)'], parts: {} });
    expect(choose(['src/beta/words.txt', 'src/beta/late.ts', 'docs/x.md'])).toMatchObject({ all: false, checks: ['beta.mjs'], why: ['beta.mjs: src/beta/words.txt (loaded only here); src/beta/late.ts (loaded only here)'] });
  });

  it('runs none for files no screen loads: docs, tests, build files, worker, infra, and server code no check imports', () => {
    expect(choose(['docs/x.md', 'README.md', 'src/alpha/preview.test.tsx', 'cloudbuild/x.yaml', '.github/x.yml', 'worker/src/x.ts', 'infra/x', 'api/unused.ts', 'scripts/fleet/x.mjs']))
      .toEqual({ all: false, checks: [], reason: 'no screen check loads these files', why: ['no check loads 2 other changed files (api/unused.ts, scripts/fleet/x.mjs)'], parts: {} });
  });

  it('runs the checks that load server code or configuration (RV-SM-1)', () => {
    expect(choose(['api/_lib/site/render.ts'])).toMatchObject({ all: false, checks: ['beta.mjs'] });
    expect(choose(['config/beta.json'])).toMatchObject({ all: false, checks: ['beta.mjs'] });
  });

  it('checks a file several screens load once (owner decision, 7 Dec 2026), on a check the change already runs when there is one', () => {
    const once = choose(['src/common/shared.ts']);
    expect(once.checks).toHaveLength(1);
    expect(once.why[0]).toMatch(/src\/common\/shared\.ts \(used by 2 checks: checked once, on the most specific\)/);
    expect(choose(['src/common/shared.ts', 'src/beta/words.txt'])).toMatchObject({ checks: ['beta.mjs'], why: ['beta.mjs: src/beta/words.txt (loaded only here); src/common/shared.ts (used by 2 checks: checked once, on one already chosen)'] });
    expect(choose(['src/common/shared.ts', 'src/alpha/tokens.css']).checks).toEqual(['alpha.mjs']);
  });

  it('checks shared code once, on its area\'s check, and a file no check loads on its workspace\'s check (owner decision, 7 Dec 2026)', () => {
    expect(choose(['src/shared-area/Button.tsx', 'tokens.config.js'])).toMatchObject({ all: false, checks: ['alpha.mjs'], why: ['alpha.mjs: src/shared-area/Button.tsx (the made-up shared area: shared, checked once here); tokens.config.js (the made-up shared area: shared, checked once here)'] });
    expect(choose(['src/beta/unused.ts'])).toMatchObject({ checks: ['beta.mjs'], why: ["beta.mjs: src/beta/unused.ts (in no check's map: Beta's check)"] });
    expect(choose(['config/unused.json'])).toMatchObject({ checks: ['alpha.mjs'], why: ["alpha.mjs: config/unused.json (in no check's map: the general check)"] });
    expect(choose(['public/brand/a.png', 'newfolder/x.ts']).checks).toEqual(['alpha.mjs']);
  });

  it('checks a shared file on a check that loads it; the area\'s check only when it loads the file or nobody does (UI-1)', () => {
    const area = (match) => ({ areas: [{ area: 'the made-up shared area', check: 'alpha.mjs', match }] });
    // Only beta loads words.txt, so the area's alpha.mjs, which never draws it, cannot check it.
    expect(choose(['src/beta/words.txt'], area(['src/beta/']))).toMatchObject({ checks: ['beta.mjs'], why: ['beta.mjs: src/beta/words.txt (the made-up shared area, which alpha.mjs does not load; loaded only here)'] });
    // alpha loads shared.ts itself: the area's check.
    expect(choose(['src/common/shared.ts'], area(['src/common/']))).toMatchObject({ checks: ['alpha.mjs'], why: ['alpha.mjs: src/common/shared.ts (the made-up shared area: shared, checked once here)'] });
    // Nobody loads it: the area's check stands in.
    expect(choose(['src/shared-area/Unused.tsx']).checks).toEqual(['alpha.mjs']);
  });

  it('checks a page on its own check, also when another that loads it already runs; other shared files keep one already chosen', () => {
    const fake = { checks: ['list.mjs', 'shell.mjs', 'x.mjs'], sizes: new Map([['list.mjs', 5], ['shell.mjs', 500]]),
      owners: new Map([['src/pages/a/ListPage.tsx', new Set(['shell.mjs', 'list.mjs'])], ['src/pages/a/row.tsx', new Set(['shell.mjs', 'list.mjs'])], ['src/bar.ts', new Set(['shell.mjs'])]]) };
    const own = { areas: [], workspaces: [], general: 'x.mjs' };
    expect(chooseScreenChecks(['src/pages/a/ListPage.tsx', 'src/bar.ts'], fake, own)).toMatchObject({ checks: ['list.mjs', 'shell.mjs'], why: ['list.mjs: src/pages/a/ListPage.tsx (a page: checked once, on its own check)', 'shell.mjs: src/bar.ts (loaded only here)'] });
    expect(chooseScreenChecks(['src/pages/a/row.tsx', 'src/bar.ts'], fake, own).checks).toEqual(['shell.mjs']);
  });

  it('runs every workspace\'s representative for a layout frame file, besides its own pick (owner\'s exception, 8 Dec 2026)', () => {
    // A map of its own: the made-up repository has two checks, so any wider choice would be all of them.
    const fake = { checks: ['a.mjs', 'b.mjs', 'c.mjs', 'home.mjs', 'shell.mjs', 'x.mjs'], owners: new Map([['src/frame/Top.tsx', new Set(['x.mjs'])], ['src/frame/Bar.css', new Set(['x.mjs', 'c.mjs'])], ['src/ui/Button.tsx', new Set(['x.mjs', 'a.mjs'])]]) };
    const own = { areas: [], workspaces: [{ name: 'A', check: 'a.mjs', paths: ['src/a/'], words: [] }, { name: 'B', check: 'b.mjs', paths: ['src/b/'], words: [] }], general: 'home.mjs', frame: { area: 'the made-up frame', match: ['src/frame/'], checks: ['shell.mjs'] } };
    expect(frameChecks(own)).toEqual(['a.mjs', 'b.mjs', 'home.mjs', 'shell.mjs']);
    const framed = chooseScreenChecks(['src/frame/Top.tsx'], fake, own);
    // Its own pick (x.mjs, the only check that loads it) stays, and every representative, home and shell run too; c.mjs
    // is no workspace's representative and does not load it.
    expect(framed).toMatchObject({ all: false, checks: ['a.mjs', 'b.mjs', 'home.mjs', 'shell.mjs', 'x.mjs'] });
    expect(framed.reason).toBe("each changed file checked once, and the layout frame changed, so every workspace's representative runs too (owner's exception, 8 Dec 2026): 5 screen checks");
    // Its own pick's line is exactly what it was without the exception.
    expect(framed.why.find((line) => line.startsWith('x.mjs: '))).toBe('x.mjs: src/frame/Top.tsx (loaded only here)');
    expect(framed.why.find((line) => line.startsWith('a.mjs: '))).toMatch(/^a\.mjs: src\/frame\/Top\.tsx \(the made-up frame: every workspace's representative runs too, owner's exception of 8 Dec 2026\)$/);
    // No pick narrows: what the frame file chose without the exception is still chosen.
    const without = chooseScreenChecks(['src/frame/Bar.css'], fake, { ...own, frame: { ...own.frame, match: [] } });
    expect(without.checks).toHaveLength(1);
    expect(chooseScreenChecks(['src/frame/Bar.css'], fake, own).checks).toEqual(expect.arrayContaining([...without.checks, ...frameChecks(own)]));
    // Several frame files are named once per check.
    expect(chooseScreenChecks(['src/frame/Top.tsx', 'src/frame/Bar.css'], fake, own).why.find((line) => line.startsWith('b.mjs: '))).toMatch(/^b\.mjs: 2 files \(src\/frame\/Top\.tsx, src\/frame\/Bar\.css\)/);
    // Buttons and other shared code keep the check-once rule; a frame file's test runs nothing.
    expect(chooseScreenChecks(['src/ui/Button.tsx'], fake, own).checks).toHaveLength(1);
    expect(chooseScreenChecks(['src/frame/Top.test.tsx'], fake, own)).toMatchObject({ all: false, checks: [] });
    // A representative that is not a check runs all of them.
    expect(chooseScreenChecks(['src/frame/Top.tsx'], fake, { ...own, general: 'gone.mjs' })).toMatchObject({ all: true, reason: 'gone.mjs, which this map names, is not a screen check' });
  });

  it('also runs the P13 space gate for a file it measures, a PM page or a frame file, never for shared code (coordinator decision, 8 Dec 2026)', () => {
    const fake = { checks: ['a.mjs', 'g.mjs', 'shell.mjs', 'x.mjs'], owners: new Map([
      ['src/pm/Today.tsx', new Set(['x.mjs', 'g.mjs'])], ['src/b/Page.tsx', new Set(['a.mjs', 'g.mjs'])], ['src/c/Other.tsx', new Set(['a.mjs'])],
      ['src/ui/Button.tsx', new Set(['a.mjs', 'g.mjs'])], ['src/frame/Top.tsx', new Set(['x.mjs', 'g.mjs'])]]),
    // The gate loads the most files, as space.mjs does, so it is never the most specific pick.
    sizes: new Map([['a.mjs', 10], ['g.mjs', 900], ['shell.mjs', 5], ['x.mjs', 10]]) };
    const own = { areas: [{ area: 'the made-up shared area', match: ['src/ui/', 'src/frame/'], check: 'a.mjs' }], workspaces: [], general: 'a.mjs',
      frame: { area: 'the made-up frame', match: ['src/frame/'], checks: ['shell.mjs'] }, gate: { check: 'g.mjs', area: 'the made-up gate', paths: ['src/pm/'] } };
    // A page the gate measures: its own pick (the most specific) stays, and the gate runs too.
    const page = chooseScreenChecks(['src/b/Page.tsx'], fake, own);
    expect(page.checks).toEqual(['a.mjs', 'g.mjs']);
    expect(page.why.find((line) => line.startsWith('g.mjs: '))).toBe('g.mjs: src/b/Page.tsx (the made-up gate: measured by it, so it runs too; coordinator decision of 8 Dec 2026, owner may reverse)');
    expect(page.reason).toMatch(/so space\.mjs runs too \(coordinator decision, 8 Dec 2026\)/);
    // A PM page by its path, even one that is gone (no map entry), and a frame file, also run it.
    expect(chooseScreenChecks(['src/pm/Gone.tsx'], fake, own).checks).toContain('g.mjs');
    expect(chooseScreenChecks(['src/frame/Top.tsx'], fake, own).checks).toEqual(expect.arrayContaining(['g.mjs', 'shell.mjs']));
    // Shared code the gate loads keeps the check-once rule; a page it does not load, and a test, run no gate.
    expect(chooseScreenChecks(['src/ui/Button.tsx'], fake, own).checks).toEqual(['a.mjs']);
    expect(chooseScreenChecks(['src/c/Other.tsx'], fake, own).checks).toEqual(['a.mjs']);
    expect(chooseScreenChecks(['src/pm/Today.test.tsx'], fake, own).checks).toEqual([]);
    // Without the gate the PM page keeps only its own pick: the gate only adds.
    expect(chooseScreenChecks(['src/pm/Today.tsx'], fake, { ...own, gate: null }).checks).toEqual(['x.mjs']);
    expect(chooseScreenChecks(['src/pm/Today.tsx'], fake, own).checks).toEqual(['g.mjs', 'x.mjs']);
  });

  it('runs all only when nothing can be read, a representative is not a check, or every check is reached', () => {
    expect(choose(null)).toMatchObject({ all: true, checks: ['alpha.mjs', 'beta.mjs'], reason: 'there is no diff to read' });
    expect(chooseScreenChecks(['docs/x.md'], { checks: ['alpha.mjs', 'beta.mjs'], error: 'broken' })).toMatchObject({ all: true, reason: 'broken' });
    expect(choose(['src/shared-area/x.ts'], { areas: [{ area: 'gone', check: 'renamed.mjs', match: ['src/shared-area/'] }] }))
      .toMatchObject({ all: true, reason: 'renamed.mjs, which this map names, is not a screen check' });
    expect(choose(['src/alpha/tokens.css', 'src/beta/words.txt'])).toMatchObject({ all: true, reason: 'the change reaches every screen check' });
  });

  it('runs a migration on the checks whose code names its tables and functions, each once (owner decision, 7 Dec 2026)', () => {
    const migration = 'supabase/migrations/20261207120000_beta_rows.sql';
    const sql = { [migration]: 'create or replace function public.app_beta_rows() returns setof int language sql as $$ select 1 $$;\n' };
    const read = (file) => { if (!(file in sql)) throw new Error('missing'); return sql[file]; };
    expect(choose([migration], { read })).toMatchObject({ checks: ['beta.mjs'], why: [`beta.mjs: ${migration} changes app_beta_rows (only this check's code names it)`] });
    // A table both checks name runs once.
    sql[migration] = 'alter table public.app_common_rows add column x int;\n';
    expect(choose([migration], { read }).checks).toHaveLength(1);
    expect(choose([migration, 'src/beta/words.txt'], { read }).checks).toEqual(['beta.mjs']);
    // No check names it: the workspace its file name says, else the general check.
    sql[migration] = 'create table public.app_nobody (id int);\n';
    expect(choose([migration], { read })).toMatchObject({ checks: ['beta.mjs'], why: [`beta.mjs: ${migration} changes app_nobody, which no check's code names: Beta's check`] });
    const other = 'supabase/migrations/20261207130000_misc.sql';
    sql[other] = 'create table app_private.secret (id int);\n';
    expect(choose([other], { read })).toMatchObject({ checks: ['alpha.mjs'], why: [`alpha.mjs: ${other} changes no public table or function, which no check's code names: the general check`] });
    // A migration that cannot be read: its file name decides.
    expect(choose(['supabase/migrations/20261207140000_beta_gone.sql'], { read }).checks).toEqual(['beta.mjs']);
  });

  it('knows without the map when no changed file can reach a screen, and asks the map for anything else', () => {
    expect(mayReachScreens(['docs/x.md', 'README.md', 'src/alpha/preview.test.tsx', 'worker/src/x.ts', 'infra/x', 'cloudbuild/x.yaml', '.github/x.yml', 'control/app/x.ts', 'runner/x.mjs'])).toBe(false);
    // The map can hold server code, migrations and configuration: the pre-filter never answers "none" for them.
    for (const file of ['api/_lib/site/render.ts', 'api/x.ts', 'config/x.json', 'supabase/migrations/1.sql', 'scripts/fleet/x.mjs', 'src/x.md']) expect(mayReachScreens([file])).toBe(true);
    expect(mayReachScreens(['src/alpha/unused.ts'])).toBe(true);
    expect(mayReachScreens(['package.json'])).toBe(true);
    expect(mayReachScreens(null)).toBe(true);
  });

  it('fails closed when a check names no page or a page has no module script', async () => {
    write('scripts/product/rendered/gamma.mjs', 'export const nothing = 1;\n');
    const broken = await buildScreenMap(root);
    rmSync(join(root, 'scripts/product/rendered/gamma.mjs'));
    expect(broken.error).toMatch(/gamma\.mjs names no preview page/);
    expect(chooseScreenChecks(['docs/x.md'], broken).all).toBe(true);
  });
});

describe('a check that runs in groups of pages (screen-groups.mjs)', async () => {
  // Two checks; gamma opens a preview that shows page A or page B, with a fixture and files both or one of them import.
  const repo = mkdtempSync(join(tmpdir(), 'screen-groups-test-'));
  afterAll(() => rmSync(repo, { recursive: true, force: true }));
  const put = (file, text) => { mkdirSync(dirname(join(repo, file)), { recursive: true }); writeFileSync(join(repo, file), text); };
  put('scripts/product/rendered/gamma.mjs', "const PREVIEW = '/gamma-preview.html';\n");
  put('scripts/product/rendered/delta.mjs', "const PREVIEW = '/delta-preview.html';\n");
  put('gamma-preview.html', '<script type="module" src="/src/gamma/preview.tsx"></script>\n');
  put('delta-preview.html', '<script type="module" src="/src/delta/preview.tsx"></script>\n');
  put('src/delta/preview.tsx', 'export const delta = 1;\n');
  put('src/gamma/preview.tsx', "import A from './PageA';\nimport B from './PageB';\nimport { rows } from './fixture';\nexport const page = () => [A, B, rows];\n");
  put('src/gamma/fixture.ts', "import { common } from './common';\nexport const rows = common;\n");
  put('src/gamma/common.ts', 'export const common = 1;\n');
  put('src/gamma/PageA.tsx', "import { onlyA } from './onlyA';\nimport { both } from './both';\nexport default onlyA + both;\n");
  put('src/gamma/PageB.tsx', "import { both } from './both';\nimport { common } from './common';\nexport default both + common;\n");
  put('src/gamma/onlyA.ts', 'export const onlyA = 1;\n');
  put('src/gamma/both.ts', 'export const both = 1;\n');
  const registry = { 'gamma.mjs': { variable: 'GAMMA_GROUPS', preview: 'src/gamma/preview.tsx', groups: { a: { screens: ['a'], pages: ['src/gamma/PageA.tsx'] }, b: { screens: ['b'], pages: ['src/gamma/PageB.tsx'] } } } };
  const map = await buildScreenMap(repo, { registry });
  const parts = (files) => chooseScreenChecks(files, map).parts;

  it('runs only the groups whose pages a changed file reaches', () => {
    expect(map.error).toBeUndefined();
    expect(parts(['src/gamma/onlyA.ts'])).toEqual({ 'gamma.mjs': { variable: 'GAMMA_GROUPS', values: ['a'] } });
    expect(parts(['src/gamma/PageA.tsx'])).toEqual({ 'gamma.mjs': { variable: 'GAMMA_GROUPS', values: ['a'] } });
    expect(parts(['src/gamma/PageB.tsx'])).toEqual({ 'gamma.mjs': { variable: 'GAMMA_GROUPS', values: ['b'] } });
    expect(chooseScreenChecks(['src/gamma/onlyA.ts'], map).why[0]).toMatch(/^gamma\.mjs: .*; only its a pages \(GAMMA_GROUPS\), the only group these files reach$/);
  });

  it('runs every group for what both reach, what the preview imports outside the pages, and any other reason', () => {
    // both.ts: both pages; common.ts: the fixture imports it too; the preview, its fixture, the check and its page.
    for (const file of ['src/gamma/both.ts', 'src/gamma/common.ts', 'src/gamma/fixture.ts', 'src/gamma/preview.tsx', 'scripts/product/rendered/gamma.mjs', 'gamma-preview.html']) {
      expect(chooseScreenChecks([file], map).checks, file).toContain('gamma.mjs');
      expect(parts([file]), file).toEqual({});
    }
    expect(parts(['src/gamma/onlyA.ts', 'src/gamma/PageB.tsx'])).toEqual({});
    expect(parts(['src/gamma/onlyA.ts', 'src/gamma/common.ts'])).toEqual({});
    // A file no check loads runs a representative: never narrowed.
    expect(chooseScreenChecks(['src/gamma/onlyA.ts'], { ...map, groups: {} }).parts).toEqual({});
  });

  it('fails closed when the registry names a page its preview does not import', async () => {
    const broken = await buildScreenMap(repo, { registry: { 'gamma.mjs': { ...registry['gamma.mjs'], groups: { a: { screens: ['a'], pages: ['src/gamma/Gone.tsx'] } } } } });
    expect(broken.error).toMatch(/src\/gamma\/Gone\.tsx, which scripts\/product\/screen-groups\.mjs names for gamma\.mjs, is not in its preview/);
    expect(chooseScreenChecks(['src/gamma/onlyA.ts'], broken).all).toBe(true);
  });
});

describe('a migration\'s tables and functions', () => {
  it('reads what it creates, alters, drops or writes rows to, in the public schema only, leaving out comments and bodies', () => {
    const sql = `
      -- create table public.in_a_comment (id int);
      /* alter table public.in_a_block (x int); */
      create table if not exists public.app_things (id uuid primary key);
      alter table only "public"."app_more" enable row level security;
      create or replace function public.app_thing_save(p jsonb) returns void language plpgsql as $fn$
      begin insert into public.app_inside_body values (1); update app_also_inside set x = 1; end $fn$;
      create policy "readers see their things" on public.app_things for select using (true);
      create trigger app_things_touch before insert or update on public.app_triggered for each row execute function app_private.touch();
      create unique index if not exists app_things_key on public.app_indexed (id);
      insert into app_permission_catalog (key, label) values ('things.view', 'create table fake (x int)');
      update public.app_settings set value = '1' where key = 'x';
      delete from only app_old_rows where true;
      drop function if exists public.app_old_fn(uuid);
      create or replace view app_things_view as select 1;
      create table app_private.hidden (id int);
      alter function auth.something() owner to postgres;
    `;
    expect(migrationNames(sql)).toEqual(['app_things', 'app_more', 'app_thing_save', 'app_triggered', 'app_indexed', 'app_permission_catalog', 'app_settings', 'app_old_rows', 'app_old_fn', 'app_things_view']);
  });
});

describe('the real areas and workspaces', () => {
  const real = readdirSync(join(dirname(fileURLToPath(import.meta.url)), 'rendered')).filter((name) => name.endsWith('.mjs'));
  it('each name a real screen check, and SHARED is every area\'s files', () => {
    for (const { check } of [...AREAS, ...WORKSPACES]) expect(real).toContain(check);
    expect(real).toContain(GENERAL);
    expect(SHARED).toEqual(AREAS.flatMap(({ match }) => match));
    // The shared standard controls run on the check that renders them; the shell, router and access on the shell.
    expect(AREAS.find(({ match }) => match.includes('src/components/ui/standard/')).check).toBe('standard-controls.mjs');
    expect(AREAS.find(({ match }) => match.includes('src/lib/access/')).check).toBe('shell.mjs');
    expect(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'rendered/standard-controls.mjs'), 'utf8')).toMatch(/shared/);
  });
  it('checks every shared file that screen checks load on one of those checks (UI-1, the real map)', async () => {
    const repo = join(dirname(fileURLToPath(import.meta.url)), '../..');
    const map = await buildScreenMap(repo);
    expect(map.error).toBeUndefined();
    const sharedFiles = [...map.owners.keys()].filter((file) => SHARED.some((prefix) => file === prefix || file.startsWith(prefix)) && !/\.test\./.test(file));
    expect(sharedFiles.length).toBeGreaterThan(20);
    for (const file of sharedFiles) {
      const choice = chooseScreenChecks([file], map);
      expect(choice.all, file).toBe(false);
      if (!LAYOUT_FRAME.match.some((prefix) => file === prefix || file.startsWith(prefix))) {
        expect([...map.owners.get(file)], `${file} -> ${choice.checks}`).toContain(choice.checks[0]);
        continue;
      }
      // A layout frame file: its own pick, one of its loaders, still runs, with every representative (8 Dec 2026).
      const own = chooseScreenChecks([file], map, { frame: { ...LAYOUT_FRAME, match: [] } });
      expect(own.checks, file).toHaveLength(1);
      expect([...map.owners.get(file)], `${file} -> ${own.checks}`).toContain(own.checks[0]);
      expect(choice.checks, file).toEqual(expect.arrayContaining([...own.checks, ...frameChecks()]));
    }
    // Code no check loads, and GitHub's workflow, stay on the area's check.
    expect(chooseScreenChecks(['.github/workflows/ci.yml'], map).checks).toEqual(['standard-controls.mjs']);
  }, 120_000);

  it('runs the 15 representatives, home and shell for the layout frame, and buttons, chips and tokens once (owner, 8 Dec 2026)', async () => {
    const repo = join(dirname(fileURLToPath(import.meta.url)), '../..');
    const map = await buildScreenMap(repo);
    expect(map.error).toBeUndefined();
    const reps = frameChecks();
    expect(new Set(WORKSPACES.map(({ check }) => check)).size).toBe(15);
    expect(reps).toHaveLength(17);
    expect(reps).toEqual(expect.arrayContaining([GENERAL, 'shell.mjs', 'chats.mjs']));
    for (const check of reps) expect(map.checks).toContain(check);
    for (const file of ['src/components/layout/WorkspaceFrame.tsx', 'src/components/layout/shell.css', 'src/components/layout/Header.tsx', 'src/components/ui/standard/PageTop.tsx', 'src/components/ui/standard/PageTopRow.css', 'src/components/ui/standard/Frame.css', 'src/components/ui/standard/TaskPage.tsx', 'src/components/ui/standard/TaskPage.css', 'src/components/ui/standard/TaskPageHost.ts']) {
      const choice = chooseScreenChecks([file], map);
      expect(choice.all, file).toBe(false);
      expect(choice.checks, file).toEqual(expect.arrayContaining(reps));
    }
    // The 7 Dec frame change (9cad7ac6) ran only shell.mjs; it now runs chats.mjs, which it broke.
    expect(chooseScreenChecks(['src/components/layout/WorkspaceFrame.tsx', 'src/components/layout/shell.css'], map).checks).toContain('chats.mjs');
    for (const file of ['src/components/ui/standard/Button.tsx', 'src/components/ui/standard/Chips.css', 'src/components/ui/standard/tokens.css', 'src/index.css']) {
      expect(chooseScreenChecks([file], map).checks, file).toHaveLength(1);
    }
    expect(chooseScreenChecks(['src/components/layout/shell.test.tsx'], map).checks).toEqual([]);
  }, 120_000);

  it('a page runs its own check whatever else the change runs, and no page belongs to every check (13 Dec 2026)', async () => {
    const map = await buildScreenMap(join(dirname(fileURLToPath(import.meta.url)), '../..'));
    expect(map.error).toBeUndefined();
    // Sales' release 4a5e5043 changed the clients list and ran these three checks only: clientboard.mjs, the list's
    // own, broke unseen, because every check seemed to load the list.
    const release = ['src/pages/Sales/MyClientsPage.tsx', 'src/pages/Followups/FollowUpWorkspacePage.tsx', 'src/pages/Sales/salesReports/SalesReports.tsx', 'src/pages/Clients/components/PreferredProjects.tsx', 'src/dev/screens/salesreports/preview.tsx'];
    expect(chooseScreenChecks(release, map).checks).toContain('clientboard.mjs');
    const pages = [...map.owners.keys()].filter((file) => /^src\/pages\/.*Page\.tsx$/.test(file));
    expect(pages.length).toBeGreaterThan(80);
    // Two checks that load most of the app are already chosen: the page's own still runs, and it is one that loads it.
    const beside = ['scripts/product/rendered/chats.mjs', 'scripts/product/rendered/shell.mjs'];
    for (const page of pages) {
      const owners = [...map.owners.get(page)];
      expect(owners.length, `${page} is loaded by every check`).toBeLessThan(map.checks.length / 2);
      // Besides its own check, a page the P13 use-of-space gate measures (a Property management page, or one space.mjs
      // loads) also runs space.mjs, and only then (SPACE_GATE, coordinator decision of 8 Dec 2026; space gate on, 14 Dec).
      const picked = chooseScreenChecks([page], map).checks;
      const gated = SPACE_GATE.paths.some((prefix) => page.startsWith(prefix)) || owners.includes(SPACE_GATE.check);
      expect(picked.includes(SPACE_GATE.check), page).toBe(gated);
      const [own, ...more] = picked.filter((check) => check !== SPACE_GATE.check);
      expect(more, page).toEqual([]);
      expect(owners, page).toContain(own);
      expect(chooseScreenChecks([page, ...beside], map).checks, page).toContain(own);
    }
  }, 120_000);

  it('runs space.mjs for the page edits it guards, and keeps buttons, chips and tokens once (coordinator decision, 8 Dec 2026)', async () => {
    const repo = join(dirname(new URL(import.meta.url).pathname), '../..');
    const map = await buildScreenMap(repo);
    expect(map.error).toBeUndefined();
    expect(map.checks).toContain(SPACE_GATE.check);
    // The files the round-1 reviews (BW-SPC-1, RV-SPC-1) found running no space check.
    for (const file of ['src/pages/PropertyManagement/FinancePage.tsx', 'src/pages/PropertyManagement/standardPm.css', 'src/pages/PropertyManagement/pmBoardPack.ts',
      'src/components/ui/standard/PageTop.tsx', 'src/components/layout/WorkspaceFrame.tsx', 'src/pages/HR/HRWorkspace.tsx']) {
      const choice = chooseScreenChecks([file], map);
      expect(choice.all, file).toBe(false);
      expect(choice.checks, file).toContain(SPACE_GATE.check);
    }
    for (const file of ['src/components/ui/standard/Button.tsx', 'src/components/ui/standard/Chips.css', 'src/components/ui/standard/tokens.css']) {
      expect(chooseScreenChecks([file], map).checks, file).not.toContain(SPACE_GATE.check);
    }
  }, 120_000);

  it('places every screen property.mjs and its preview use in one page group, and each group has files of its own (screen-groups.mjs)', async () => {
    const repo = join(dirname(fileURLToPath(import.meta.url)), '../..');
    const map = await buildScreenMap(repo);
    expect(map.error).toBeUndefined();
    const spec = CHECK_GROUPS['property.mjs'];
    const screens = Object.values(spec.groups).flatMap((group) => group.screens);
    expect(new Set(screens).size).toBe(screens.length);
    const check = readFileSync(join(repo, 'scripts/product/rendered/property.mjs'), 'utf8');
    const gated = [...check.matchAll(/runs\('([a-z_-]+)'\)/g)].map((match) => match[1]);
    for (const screen of gated) expect(screens, screen).toContain(screen);
    for (const [name, group] of Object.entries(spec.groups)) expect(group.screens.some((screen) => gated.includes(screen)), name).toBe(true);
    const preview = readFileSync(join(repo, spec.preview), 'utf8');
    const shown = [...preview.matchAll(/params\.get\('screen'\)\s*===\s*'([a-z_-]+)'/g)].map((match) => match[1]);
    expect(shown.length).toBeGreaterThan(10);
    for (const screen of shown) expect(screens, screen).toContain(screen);
    const { byFile, names } = map.groups['property.mjs'];
    expect(names).toEqual(Object.keys(spec.groups));
    for (const name of names) expect([...byFile.values()].some((groups) => groups.length === 1 && groups[0] === name), name).toBe(true);
    // A pick narrowed to some groups names only the groups its files reach.
    for (const [file, groups] of byFile) {
      const choice = chooseScreenChecks([file], map);
      if (choice.checks.includes('property.mjs') && choice.parts['property.mjs']) expect(choice.parts['property.mjs'].values, file).toEqual(names.filter((name) => groups.includes(name)));
    }
  }, 120_000);

  it('finds a workspace by path or by a migration\'s words', () => {
    expect(workspaceOf({ path: 'src/pages/PropertyManagement/New.tsx' })?.check).toBe('property-buildings.mjs');
    expect(workspaceOf({ words: ['pm', 'collections', 'urgency'] })?.check).toBe('property-buildings.mjs');
    expect(workspaceOf({ words: ['google', 'ads', 'refusal'] })?.check).toBe('marketing.mjs');
    expect(workspaceOf({ words: ['cron', 'history', 'trim'] })).toBeNull();
  });
});
