import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Every screen's style file stays loaded once it has been opened, so two screens that use the same class name restyle
 * each other in one visit: Brochures' rows once squeezed Brand's fields. A screen's own names carry its own prefix.
 */
const SCREENS = { brand: 'src/pages/Marketing/studio/brand.css', brochures: 'src/pages/Marketing/studio/brochures/brochures.css', requests: 'src/pages/Marketing/studio/requests/requests.css', profiles: 'src/pages/Marketing/studio/profiles.css', writer: 'src/pages/Marketing/studio/writer.css', request: 'src/pages/Marketing/studio/requestPage/requestPage.css', designer: 'src/pages/Marketing/studio/designer/designer.css' };
/** The app's shared pieces, which any screen may place. */
const SHARED = /^(standard|st|app|marketing|studio|mw)-/;

const own = (path: string) => {
  const css = readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  return new Set([
    ...[...css.matchAll(/\.(-?[a-z][\w-]*)/gi)].map((m) => m[1]!).filter((name) => !SHARED.test(name)),
    ...[...css.matchAll(/container:\s*([\w-]+)/g)].map((m) => m[1]!),
  ]);
};

describe('the Studio screens’ own class names', () => {
  it('are never shared by two screens', () => {
    const seen = new Map<string, string>(), clashes: string[] = [];
    for (const [screen, path] of Object.entries(SCREENS)) {
      const names = own(path);
      expect(names.size).toBeGreaterThan(10);
      for (const name of names) { if (seen.has(name)) clashes.push(`.${name}: ${seen.get(name)} and ${screen}`); else seen.set(name, screen); }
    }
    expect(clashes).toEqual([]);
  });
});
