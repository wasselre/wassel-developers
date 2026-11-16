import type Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it } from 'vitest';
import { haikuSummary, SYSTEM_PROMPT } from '../clientSummaryAi.js';

const reply = (content: unknown[], stop: string = 'end_turn') => ({ stop_reason: stop, content, usage: { input_tokens: 1, output_tokens: 1 } }) as unknown as Anthropic.Message;
const fake = (answer: Anthropic.Message, seen: unknown[] = []) => ({ messages: { create: async (p: unknown) => { seen.push(p); return answer; } } }) as unknown as Pick<Anthropic, 'messages'>;
const call = { system: SYSTEM_PROMPT, user: 'facts', thinking: false, callSite: 'api/client-summary' };

describe('client summary on Claude Haiku 5.5 (S5 option, off by default)', () => {
  it('asks Haiku 5.5 at low effort and reads only text blocks', async () => {
    const seen: any[] = [];
    const out = await haikuSummary(call, fake(reply([{ type: 'thinking', thinking: '' }, { type: 'text', text: '**الوضع:** يبحث عن فيلا' }]), seen));
    expect(out).toBe('**الوضع:** يبحث عن فيلا');
    expect(seen[0]).toMatchObject({ model: 'claude-haiku-5-5', output_config: { effort: 'low' }, system: SYSTEM_PROMPT });
    expect(seen[0]).not.toHaveProperty('temperature');
  });
  it('a full summary thinks more; a cut-off or empty reply is an error', async () => {
    const seen: any[] = [];
    await haikuSummary({ ...call, thinking: true }, fake(reply([{ type: 'text', text: 'x' }]), seen));
    expect(seen[0].output_config.effort).toBe('medium');
    await expect(haikuSummary(call, fake(reply([{ type: 'text', text: 'half' }], 'max_tokens')))).rejects.toThrow(/cut off/);
    await expect(haikuSummary(call, fake(reply([])))).rejects.toThrow(/empty/);
  });
});
