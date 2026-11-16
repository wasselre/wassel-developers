import type Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it } from 'vitest';
import { haiku55Call, readTranslationConfig } from './translateProvider.js';

const fake = (text: string, stop = 'end_turn', seen: any[] = []) => ({ messages: { create: async (p: unknown) => { seen.push(p); return { stop_reason: stop,
  content: [{ type: 'thinking', thinking: '' }, { type: 'text', text }], usage: { input_tokens: 1, output_tokens: 1 } }; } } }) as unknown as Pick<Anthropic, 'messages'>;

describe('translation on Claude Haiku 5.5 (S5 option)', () => {
  it('is off by default: DeepSeek stays primary', () => {
    expect(readTranslationConfig().primary).toBe('deepseek');
  });
  it('asks Haiku 5.5 at low effort and parses the JSON results from the text block', async () => {
    const seen: any[] = [];
    const out = await haiku55Call('k', [{ i: 0, kind: 'name', target: 'en', src: 'مساكن الأصيل' }], readTranslationConfig().haiku55,
      fake('{"results":[{"i":0,"t":"Masaken Al Aseel"}]}', 'end_turn', seen));
    expect(out.get(0)).toBe('Masaken Al Aseel');
    expect(seen[0]).toMatchObject({ model: 'claude-haiku-5-5', output_config: { effort: 'low' } });
  });
  it('throws on a cut-off reply instead of returning half a batch', async () => {
    await expect(haiku55Call('k', [], readTranslationConfig().haiku55, fake('{"results":[', 'max_tokens'))).rejects.toThrow(/truncated/);
  });
});
