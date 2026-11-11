import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { standardTokens } from './tokens';

describe('standard tokens', () => {
  it('exports every CSS custom property with the same string value', () => {
    const css = readFileSync(fileURLToPath(new URL('./tokens.css', import.meta.url)), 'utf8');
    const declarations = Object.fromEntries(
      [...css.matchAll(/(--standard-[\w-]+)\s*:\s*([^;]+);/g)].map((match) => [match[1], match[2].trim()]),
    );

    expect(declarations).toEqual(standardTokens);
    expect(Object.values(standardTokens).every((value) => typeof value === 'string')).toBe(true);
  });
});
