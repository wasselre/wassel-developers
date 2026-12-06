import { afterAll, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { buildScreenMap, chooseScreenChecks, mayReachScreens } from './screen-map.mjs';

// A made-up repository: two checks, each opening its own preview page, with one module both pages share.
const root = mkdtempSync(join(tmpdir(), 'screen-map-test-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const write = (file, text) => { mkdirSync(dirname(join(root, file)), { recursive: true }); writeFileSync(join(root, file), text); };
write('scripts/product/rendered/alpha.mjs', "import { fixture } from '../../../src/dev/alphaFixture.mjs';\nconst PREVIEW = '/alpha-preview.html';\nexport { fixture, PREVIEW };\n");
write('src/dev/alphaFixture.mjs', 'export const fixture = 1;\n');
write('scripts/product/rendered/beta.mjs', "const PREVIEW = '/beta-preview.html';\n// The page loads a module through Vite while it runs.\nexport const load = () => import('/src/beta/late.ts');\nexport { PREVIEW };\n");
write('alpha-preview.html', '<script type="module" src="/src/alpha/preview.tsx"></script>\n');
write('beta-preview.html', '<script type="module" src="/src/beta/preview.tsx"></script>\n');
write('src/alpha/preview.tsx', "import { shared } from '@/common/shared';\nimport './alpha.css';\nexport const page = () => <p>{shared}</p>;\n");
write('src/alpha/alpha.css', "@import './tokens.css';\n@import 'tailwindcss';\n.a { background: url('/brand/a.png'); }\n");
write('src/alpha/tokens.css', ':root { --a: 1px; }\n');
write('src/beta/preview.tsx', "import { shared } from '../common/shared';\nimport text from './words.txt?raw';\nconst pages = import.meta.glob('./pages/*.tsx');\nexport { shared, text, pages };\n");
write('src/beta/words.txt', 'words\n');
write('src/beta/pages/One.tsx', 'export default 1;\n');
write('src/beta/late.ts', 'export const late = 1;\n');
write('src/common/shared.ts', "export const shared = 'shared';\n");
write('src/alpha/preview.test.tsx', 'export {};\n');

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
  });

  it('runs only the checks whose map holds a changed file', () => {
    expect(chooseScreenChecks(['src/alpha/tokens.css'], map)).toEqual({ all: false, checks: ['alpha.mjs'], reason: 'the screen map' });
    expect(chooseScreenChecks(['scripts/product/rendered/beta.mjs'], map).checks).toEqual(['beta.mjs']);
  });

  it('runs none for files no screen loads: docs, tests, the server', () => {
    expect(chooseScreenChecks(['docs/x.md', 'src/alpha/preview.test.tsx', 'api/x.ts', 'supabase/migrations/1.sql'], map))
      .toEqual({ all: false, checks: [], reason: 'no screen check loads these files' });
  });

  it('runs all when a change is shared, outside the map, reaches every check, or nothing can be read', () => {
    expect(chooseScreenChecks(['src/components/ui/standard/Field.tsx'], map)).toMatchObject({ all: true, checks: ['alpha.mjs', 'beta.mjs'] });
    expect(chooseScreenChecks(['src/index.css'], map).all).toBe(true);
    expect(chooseScreenChecks(['src/alpha/unused.ts'], map)).toMatchObject({ all: true, reason: 'src/alpha/unused.ts is outside the screen map' });
    expect(chooseScreenChecks(['public/brand/a.png'], map).all).toBe(true);
    expect(chooseScreenChecks(['src/common/shared.ts'], map).all).toBe(true);
    expect(chooseScreenChecks(null, map)).toMatchObject({ all: true, reason: 'there is no diff to read' });
    expect(chooseScreenChecks(['docs/x.md'], { checks: ['alpha.mjs', 'beta.mjs'], error: 'broken' })).toMatchObject({ all: true, reason: 'broken' });
  });

  it('knows without the map when no changed file can reach a screen', () => {
    expect(mayReachScreens(['docs/x.md', 'api/x.ts', 'src/alpha/preview.test.tsx'])).toBe(false);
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
