import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { isolation, maqsam } from '../../../config/runtimeBindings.js';

describe('native runtime configuration', () => {
  it('matches the canonical reviewed configuration without activation drift', () => {
    expect(isolation).toEqual(JSON.parse(readFileSync('config/isolation.json', 'utf8')));
    expect(maqsam).toEqual(JSON.parse(readFileSync('config/maqsam.json', 'utf8')));
  });
});
