import { describe, expect, it } from 'vitest';
import { deployTargets, globToRegExp, HQ_ORIGIN, TEST_ORIGIN } from './deployTargets.mjs';

// The pattern under test, by a short name: docsOnly.test.mjs reads a line naming a glob and a .md file as a document read.
const pattern = (text) => globToRegExp(text);
const names = (files, env = {}) => deployTargets(files, env).map((target) => target.trigger);

describe('globToRegExp (Cloud Build doublestar)', () => {
  it('keeps * inside one folder and lets ** span folders', () => {
    expect(pattern('*.md').test('README.md')).toBe(true);
    expect(pattern('*.md').test('docs/hq/sales.md')).toBe(false);
    expect(pattern('**/*.md').test('docs/hq/sales.md')).toBe(true);
    expect(pattern('**/*.md').test('README.md')).toBe(true);
    expect(pattern('control/**').test('control/app/src/x.tsx')).toBe(true);
    expect(pattern('control/**').test('controller.ts')).toBe(false);
    expect(pattern('server/hq.ts').test('server/hqXts')).toBe(false);
  });
});

describe('deployTargets', () => {
  it('waits for HQ alone when only HQ screens changed (the 22 Dec 2026 HQ ship)', () => {
    expect(names(['control/app/src/pages/hq/sales/SalesListPage.tsx', 'docs/hq/sales.md'])).toEqual(['hq-main']);
  });

  it('waits for the test company app alone for app code', () => {
    expect(names(['src/pages/Sales/List.tsx', 'src/pages/Sales/List.test.tsx'])).toEqual(['test-app-main']);
  });

  it('waits for both when shared files changed', () => {
    expect(names(['package.json', 'package-lock.json'])).toEqual(['test-app-main', 'hq-main']);
    expect(names(['server/app.ts'])).toEqual(['test-app-main', 'hq-main']);
  });

  it('waits for nothing when no trigger starts (documentation, tests, control functions, CI)', () => {
    expect(names(['docs/deployment.md', 'AGENTS.md', 'scripts/ci/x.test.mjs', '.github/workflows/ci.yml'])).toEqual([]);
    expect(names(['control/supabase/functions/hq-sales/core.mjs'])).toEqual([]);
  });

  it('reads each address and its own version field', () => {
    const [app, hq] = deployTargets(['package.json'], {});
    expect(app.url).toBe(`${TEST_ORIGIN}/api/version`);
    expect(app.read({ sha: '9336509' })).toBe('9336509');
    expect(hq.url).toBe(`${HQ_ORIGIN}/version.json`);
    expect(hq.read({ commit: '9336509' })).toBe('9336509');
  });

  it('follows APP_ORIGIN and HQ_ORIGIN when the shell names them', () => {
    const [app, hq] = deployTargets(['package.json'], { APP_ORIGIN: ' https://other.app.wassel.re/ ', HQ_ORIGIN: 'https://hq.example.test/' });
    expect(app.origin).toBe('https://other.app.wassel.re');
    expect(hq.url).toBe('https://hq.example.test/version.json');
  });
});
