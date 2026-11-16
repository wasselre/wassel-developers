/**
 * Every File AI model call: one forced tool, metered first (trackedAnthropic takes the AI budget hold
 * before the request and fails closed), and never "done" on a cut-off answer. A reply that stopped at
 * max_tokens, or came back without the tool, or with the tool missing a required field, is retried
 * once with more room; if it is still incomplete the job fails with a plain message (S5 fault 5).
 */
import Anthropic from '@anthropic-ai/sdk';
import { trackedAnthropic } from '../lib/aiUsage.js';
import { anthropicApiKey } from '../lib/providerKeys.js';

export interface MessagesApi {
  create(params: Anthropic.MessageCreateParamsNonStreaming): Promise<Anthropic.Message>;
}

export type FileAiOperation = 'fill' | 'vision' | 'notes';

/** The metered client for one kind of File AI call (feature file_tagging). */
export function fileAiMessages(operation: FileAiOperation): MessagesApi {
  const client = trackedAnthropic(new Anthropic({ apiKey: anthropicApiKey() }), {
    area: 'marketing',
    callSite: `worker/fileAi/${operation}`,
    operation,
    feature: 'file_tagging',
  });
  return client.messages as unknown as MessagesApi;
}

/** A model answer that stayed incomplete after the retry: the job fails, visibly. */
export class FileAiAnswerIncomplete extends Error {
  constructor(readonly why: 'cut_off' | 'no_tool' | 'missing_fields' | 'refused', readonly operation: string) {
    super(why === 'refused'
      ? 'The AI declined to read this file. / رفض الذكاء الاصطناعي قراءة هذا الملف.'
      : 'The AI answer was cut off twice, so nothing was applied. Read it again from Settings → File AI. / انقطع رد الذكاء الاصطناعي مرتين فلم يُطبَّق شيء. أعد القراءة من الإعدادات ← قراءة الملفات.');
  }
}

export interface ToolCall {
  model: string;
  effort: 'low' | 'medium' | 'high' | null;
  maxTokens: number;
  retryTokens: number;
  system?: string;
  tool: Anthropic.Tool;
  content: Anthropic.ContentBlockParam[];
}

export interface ToolAnswer<T> { input: T; usage: Anthropic.Usage; attempts: number; model: string }

/** Haiku 4.5 and older take no effort; Haiku 5.5 and later do. */
export function takesEffort(model: string): boolean {
  return !/haiku-4|sonnet-4-5|opus-4-[015]|claude-3/.test(model);
}

export async function callTool<T extends Record<string, unknown>>(api: MessagesApi, call: ToolCall, operation: FileAiOperation): Promise<ToolAnswer<T>> {
  const required = (call.tool.input_schema.required as string[] | undefined) ?? [];
  let why: FileAiAnswerIncomplete['why'] = 'cut_off';
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const maxTokens = attempt === 1 ? call.maxTokens : call.retryTokens;
    if (attempt === 2 && call.retryTokens <= call.maxTokens) break;
    const msg = await api.create({
      model: call.model,
      max_tokens: maxTokens,
      ...(call.system ? { system: call.system } : {}),
      ...(call.effort && takesEffort(call.model) ? { output_config: { effort: call.effort } } : {}),
      tools: [call.tool],
      tool_choice: { type: 'tool', name: call.tool.name },
      messages: [{ role: 'user', content: call.content }],
    } as Anthropic.MessageCreateParamsNonStreaming);
    if (msg.stop_reason === 'refusal') throw new FileAiAnswerIncomplete('refused', operation);
    const use = msg.content.find((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use' && b.name === call.tool.name);
    const input = (use?.input ?? null) as T | null;
    if (msg.stop_reason === 'max_tokens') { why = 'cut_off'; continue; }
    if (!input) { why = 'no_tool'; continue; }
    if (required.some((k) => input[k] === undefined || input[k] === null || input[k] === '')) { why = 'missing_fields'; continue; }
    return { input, usage: msg.usage, attempts: attempt, model: msg.model ?? call.model };
  }
  throw new FileAiAnswerIncomplete(why, operation);
}
