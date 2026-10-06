import Anthropic from '@anthropic-ai/sdk';
import { trackedAnthropic } from '../aiUsage.js';
import config from '../../../config/whatsapp-agent.json';
import type { Generate, ModelBlock } from './brain.js';
export function createAgentGenerator(): Generate {
    // Independent capability review supplies an explicitly selected model and new provider credentials.
    if (!config.providerEnabled || !config.enabled || !config.model || !process.env.ALK_WHATSAPP_ANTHROPIC_KEY)
        throw new Error('Alkhoyool WhatsApp model has not been activated');
    const client = trackedAnthropic(new Anthropic({ apiKey: process.env.ALK_WHATSAPP_ANTHROPIC_KEY, baseURL: config.providerOrigin, maxRetries: 0, timeout: config.deadlineMs }), { area: 'sales', callSite: 'api/_lib/alkhoyoolAgent', operation: 'whatsapp_agent_turn' });
    return async (request) => {
        const res = await client.messages.create({ model: config.model!, max_tokens: config.maxOutputTokens, system: [{ type: 'text', text: request.system, cache_control: { type: 'ephemeral' } }], tools: request.tools as Anthropic.Tool[], messages: request.messages as Anthropic.MessageParam[] }, { signal: request.signal });
        return { content: res.content.filter(b => b.type === 'text' || b.type === 'tool_use') as ModelBlock[], usage: res.usage };
    };
}
