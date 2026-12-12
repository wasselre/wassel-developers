import Anthropic from '@anthropic-ai/sdk';
import { anthropicServedFallback, trackedAnthropic } from '../aiUsage.js';
import { whatsappAgent as config } from '../../../config/runtimeBindings.js';
import type { Generate, ModelBlock } from './brain.js';
import { MemoryFailure } from './memory.js';

/**
 * The model is locked here and in config/whatsapp-agent.json: no setting chooses it.
 * Every call is metered into ai_usage, failures included, by trackedAnthropic.
 *
 * Anthropic's server-side refusal fallback is on (docs/ai/providers/anthropic.md §4): the request
 * carries `fallbacks: "default"` with the beta header, so a classifier decline is answered by the
 * model Anthropic picks for that category. The answer then names the serving model and carries a
 * `fallback` block; that is reported to the brain, which records it in the job's plan. A refusal
 * that still stands (no fallback, or the fallback model unavailable) or a cut-off reply throws:
 * the brain then hands the chat to a person.
 */
export const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

/**
 * v2: the growing conversation is cached too, not only the rules. Each round re-sends the whole turn so
 * far; with a cache mark on its last block, the repeated part is read at the cache price on the next round.
 * Only the last block carries the mark (the system prompt has the other one), well under the limit of 4.
 */
export function cacheConversation(messages: Anthropic.MessageParam[]): Anthropic.MessageParam[] {
    if (!messages.length) return messages;
    const out = messages.slice();
    const last = out[out.length - 1]!;
    const blocks = typeof last.content === 'string' ? [{ type: 'text' as const, text: last.content }] : last.content.slice();
    if (!blocks.length) return messages;
    blocks[blocks.length - 1] = { ...blocks[blocks.length - 1], cache_control: { type: 'ephemeral' } } as typeof blocks[number];
    out[out.length - 1] = { ...last, content: blocks } as Anthropic.MessageParam;
    return out;
}

function anthropicApiKey(): string | undefined {
    return process.env.APP_ANTHROPIC_API_KEY || process.env.APP_WHATSAPP_ANTHROPIC_KEY;
}

export function modelActive(): boolean {
    return !!(config.providerEnabled && config.model && anthropicApiKey());
}

export function createAgentGenerator(operation: 'whatsapp_agent_turn' | 'assistant_try' = 'whatsapp_agent_turn', entity?: { kind: string; id: string; userId?: string | null }): Generate {
    // Independent capability review supplies provider credentials for this company.
    if (!modelActive())
        throw new Error('WhatsApp model has not been activated');
    const client = trackedAnthropic(new Anthropic({ apiKey: anthropicApiKey(), baseURL: config.providerOrigin, maxRetries: 0, timeout: config.deadlineMs }), { area: 'sales', callSite: 'api/_lib/appAgent', operation, feature: 'whatsapp_assistant', entityKind: entity?.kind ?? null, entityId: entity?.id ?? null, userId: entity?.userId ?? null });
    return async (request) => {
        // `fallbacks` is not in the installed SDK's request type; the SDK sends the body as given.
        const params = { model: config.model!, max_tokens: config.maxOutputTokens, output_config: { effort: config.effort as 'low' }, system: [{ type: 'text', text: request.system, cache_control: { type: 'ephemeral' } }], tools: request.tools as Anthropic.Tool[], messages: cacheConversation(request.messages as Anthropic.MessageParam[]), fallbacks: 'default' } as Anthropic.MessageCreateParamsNonStreaming;
        const res = await client.messages.create(params, { signal: request.signal, headers: { 'anthropic-beta': FALLBACK_BETA } });
        if (res.stop_reason === 'refusal' || res.stop_reason === 'max_tokens')
            throw new Error(`Model stopped: ${res.stop_reason}`);
        const served = anthropicServedFallback(res);
        if (served)
            console.warn('[appAgent] Anthropic answered with its refusal fallback:', served.from, '->', served.to, served.category ?? '');
        // §4 "Next turn": the fallback block stays in place; thinking and client tool_use blocks
        // before the last fallback block are dropped, so the brain neither sends them back nor runs them.
        const blocks = res.content as Array<Anthropic.ContentBlock | { type: 'fallback' }>;
        const lastFallback = blocks.map(b => b.type as string).lastIndexOf('fallback');
        const kept = blocks.filter((b, i) => !(i < lastFallback && ['thinking', 'redacted_thinking', 'tool_use'].includes(b.type))) as Anthropic.ContentBlock[];
        return {
            content: kept.map((block): ModelBlock => (block.type === 'text' ? { type: 'text', text: block.text } : block.type === 'tool_use' ? { type: 'tool_use', id: block.id, name: block.name, input: block.input as Record<string, unknown> } : { type: 'other', block })),
            usage: res.usage,
            ...(served ? { fallback: served } : {}),
        };
    };
}

/**
 * v2 chat memory: a small model folds older messages into the chat's summary after a saved turn.
 * Metered like the turn (feature whatsapp_assistant). The model is fixed here. A failure never costs a
 * reply: the messages stay uncovered, so the next turn reads them word for word and folds them again.
 *
 * Thinking is off and the answer has room (12 Dec 2026): "effort: low" alone still thinks. With 1,200 tokens
 * for both, 180 to 530 hidden thinking tokens plus a long chat's Arabic JSON (800 to 1,000) were cut off, and
 * nothing was saved.
 */
export const MEMORY_MODEL = 'claude-haiku-5-5';
export const MEMORY_MAX_TOKENS = 3000;
export type TextGenerate = (system: string, user: string, signal?: AbortSignal) => Promise<string>;
export function createMemoryGenerator(entity?: { kind: string; id: string }): TextGenerate {
    if (!modelActive())
        throw new Error('WhatsApp model has not been activated');
    const client = trackedAnthropic(new Anthropic({ apiKey: anthropicApiKey(), baseURL: config.providerOrigin, maxRetries: 1, timeout: 30000 }), { area: 'sales', callSite: 'api/_lib/appAgent', operation: 'whatsapp_agent_memory', feature: 'whatsapp_assistant', entityKind: entity?.kind ?? null, entityId: entity?.id ?? null, userId: null });
    return async (system, user, signal) => {
        const res = await client.messages.create({ model: MEMORY_MODEL, max_tokens: MEMORY_MAX_TOKENS, thinking: { type: 'disabled' }, output_config: { effort: 'low' }, system, messages: [{ role: 'user', content: user }] } as Anthropic.MessageCreateParamsNonStreaming, { signal });
        if (res.stop_reason === 'refusal' || res.stop_reason === 'max_tokens')
            throw new MemoryFailure(res.stop_reason === 'refusal' ? 'refused' : 'cut_off');
        return res.content.filter(b => b.type === 'text').map(b => (b as Anthropic.TextBlock).text).join('').trim();
    };
}
