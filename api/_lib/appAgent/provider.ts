import Anthropic from '@anthropic-ai/sdk';
import { trackedAnthropic } from '../aiUsage.js';
import { whatsappAgent as config } from '../../../config/runtimeBindings.js';
import type { Generate, ModelBlock } from './brain.js';

/**
 * The model is locked here and in config/whatsapp-agent.json: no setting chooses it.
 * Every call is metered into ai_usage, failures included, by trackedAnthropic.
 *
 * A refusal or a cut-off reply throws: the brain then hands the chat to a person, which
 * is this product's fallback, so no second model is configured.
 */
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
        const res = await client.messages.create({ model: config.model!, max_tokens: config.maxOutputTokens, output_config: { effort: config.effort as 'low' }, system: [{ type: 'text', text: request.system, cache_control: { type: 'ephemeral' } }], tools: request.tools as Anthropic.Tool[], messages: request.messages as Anthropic.MessageParam[] }, { signal: request.signal });
        if (res.stop_reason === 'refusal' || res.stop_reason === 'max_tokens')
            throw new Error(`Model stopped: ${res.stop_reason}`);
        return { content: res.content.map((block): ModelBlock => (block.type === 'text' ? { type: 'text', text: block.text } : block.type === 'tool_use' ? { type: 'tool_use', id: block.id, name: block.name, input: block.input as Record<string, unknown> } : { type: 'other', block })), usage: res.usage };
    };
}
