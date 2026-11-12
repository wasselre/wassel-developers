import Anthropic from '@anthropic-ai/sdk';
import { anthropicServedFallback, trackedAnthropic } from '../aiUsage.js';
import { whatsappAgent as config } from '../../../config/runtimeBindings.js';
import type { Generate, ModelBlock } from './brain.js';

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
        const params = { model: config.model!, max_tokens: config.maxOutputTokens, output_config: { effort: config.effort as 'low' }, system: [{ type: 'text', text: request.system, cache_control: { type: 'ephemeral' } }], tools: request.tools as Anthropic.Tool[], messages: request.messages as Anthropic.MessageParam[], fallbacks: 'default' } as Anthropic.MessageCreateParamsNonStreaming;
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
