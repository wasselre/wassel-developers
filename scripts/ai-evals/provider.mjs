import Anthropic from '@anthropic-ai/sdk';
import { anthropicUsage, openAiUsage } from './core.mjs';

const FEATURES = { agent: 'whatsapp_assistant', summary: 'client_summary', files: 'file_tagging' };

function textContent(response) {
  return response.content.filter((block) => block.type === 'text').map((block) => block.text).join('').trim();
}

function assertUsableResponse(response) {
  if (response.stop_reason === 'refusal' || response.stop_reason === 'max_tokens') throw new Error(`Model stopped: ${response.stop_reason}`);
}

export function createLiveProvider({ set, model, runtime, env, canCall }) {
  const events = [];
  const feature = FEATURES[set];
  const area = set === 'files' ? 'marketing' : 'sales';
  const anthropicKey = env.APP_ANTHROPIC_API_KEY || env.APP_WHATSAPP_ANTHROPIC_KEY;
  const kimiKey = env.KIMI_API_KEY;
  const { trackedAnthropic, trackOpenAiCompat } = runtime;

  async function anthropicCall(caseRow, params, operation = `ai_eval_${set}`, servedModel = model) {
    if (!anthropicKey) throw new Error('Live evaluation refused: the Anthropic credential is not configured');
    canCall();
    const client = trackedAnthropic(new Anthropic({ apiKey: anthropicKey, maxRetries: 0, timeout: 85_000 }), {
      area,
      callSite: 'scripts/ai-evals',
      operation,
      feature,
      meta: { run_kind: 'operator_script', wassel_own: 'true', ai_eval_set: set, ai_eval_case: caseRow.id },
    });
    const response = await client.messages.create(params);
    events.push({ ...anthropicUsage(response.usage), model: servedModel });
    return response;
  }

  async function kimiCall(caseRow, request, operation = `ai_eval_${set}`, servedModel = model) {
    if (!kimiKey) throw new Error('Live evaluation refused: the Kimi credential is not configured');
    canCall();
    const capability = runtime.clientSummaryCapability;
    const body = await trackOpenAiCompat({
      area,
      callSite: 'scripts/ai-evals',
      operation,
      feature,
      provider: 'moonshot',
      model: servedModel,
      meta: { run_kind: 'operator_script', wassel_own: 'true', ai_eval_set: set, ai_eval_case: caseRow.id },
    }, async () => {
      const response = await fetch(capability.apiOrigin + capability.chatPath, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${kimiKey}` },
        body: JSON.stringify({
          model: servedModel,
          max_tokens: 1_500,
          thinking: { type: 'disabled' },
          messages: [{ role: 'system', content: request.system }, { role: 'user', content: request.user }],
        }),
        signal: AbortSignal.timeout(120_000),
      });
      const json = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(`Kimi HTTP ${response.status}: ${json.error?.message ?? 'no message'}`);
      return json;
    });
    events.push({ ...openAiUsage(body.usage), model: servedModel });
    const output = body.choices?.[0]?.message?.content?.trim() ?? '';
    if (!output) throw new Error('empty response from model');
    return output;
  }

  async function completeText(caseRow, request, servedModel = model) {
    if (servedModel === 'kimi-k3') return kimiCall(caseRow, request, `ai_eval_${set}`, servedModel);
    const response = await anthropicCall(caseRow, {
      model: servedModel,
      max_tokens: 1_500,
      // NOT VERIFIED against docs: effort/output_config mirrors the existing appAgent provider;
      // docs/ai/providers/anthropic.md names the field but has no basic request fixture.
      output_config: { effort: 'low' },
      system: request.system,
      messages: [{ role: 'user', content: request.user }],
    }, `ai_eval_${set}`, servedModel);
    assertUsableResponse(response);
    const output = textContent(response);
    if (!output) throw new Error('empty response from model');
    return output;
  }

  return {
    events,
    async agent(caseRow, request) {
      const response = await anthropicCall(caseRow, {
        model,
        max_tokens: 4_000,
        // NOT VERIFIED against docs: tool-use and effort request fields mirror
        // api/_lib/appAgent/provider.ts; the recorded reference has no basic tool fixture.
        output_config: { effort: 'low' },
        system: [{ type: 'text', text: request.system, cache_control: { type: 'ephemeral' } }],
        tools: request.tools,
        messages: request.messages,
      });
      assertUsableResponse(response);
      return {
        content: response.content.map((block) => block.type === 'text'
          ? { type: 'text', text: block.text }
          : block.type === 'tool_use'
            ? { type: 'tool_use', id: block.id, name: block.name, input: block.input }
            : { type: 'other', block }),
        usage: response.usage,
      };
    },
    summary: completeText,
    async files(caseRow, request) {
      const params = {
        model,
        max_tokens: 800,
        tools: [request.tool],
        tool_choice: { type: 'tool', name: 'propose_metadata' },
        messages: [{ role: 'user', content: request.user }],
      };
      if (model === 'claude-haiku-5-5') {
        // NOT VERIFIED against docs: effort is required by the AI-06 comparison and
        // mirrors the existing 5.5 provider configuration; no basic fixture is recorded.
        params.output_config = { effort: 'low' };
      }
      const response = await anthropicCall(caseRow, params);
      assertUsableResponse(response);
      const toolUse = response.content.find((block) => block.type === 'tool_use');
      if (!toolUse || !toolUse.input || typeof toolUse.input !== 'object') throw new Error('File model returned no propose_metadata tool call');
      return toolUse.input;
    },
    async judge(judgeModel, caseRow, request) {
      const output = await completeText(caseRow, request, judgeModel);
      try {
        const parsed = JSON.parse(output.replace(/^```(?:json)?\s*|\s*```$/g, ''));
        if (typeof parsed.pass !== 'boolean') throw new Error('pass is not boolean');
        return { pass: parsed.pass, reason: String(parsed.reason ?? '').slice(0, 500) };
      } catch (error) {
        throw new Error(`Judge returned invalid JSON: ${error instanceof Error ? error.message : String(error)}`);
      }
    },
  };
}
