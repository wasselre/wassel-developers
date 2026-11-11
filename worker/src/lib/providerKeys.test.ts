import { describe, expect, it } from 'vitest';
import { anthropicApiKey } from './providerKeys.js';

describe('the shared Anthropic key name', () => {
  it('prefers APP_ANTHROPIC_API_KEY and keeps the worker secret as fallback', () => {
    expect(anthropicApiKey({ APP_ANTHROPIC_API_KEY: 'shared', ANTHROPIC_API_KEY: 'legacy' })).toBe('shared');
    expect(anthropicApiKey({ ANTHROPIC_API_KEY: 'legacy' })).toBe('legacy');
    expect(anthropicApiKey({ APP_ANTHROPIC_API_KEY: ' ', ANTHROPIC_API_KEY: 'legacy' })).toBe('legacy');
    expect(anthropicApiKey({})).toBeUndefined();
  });
});
