import type Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it } from 'vitest';
import { callTool, FileAiAnswerIncomplete, takesEffort, type MessagesApi } from './modelCall.js';
import { buildEnrichmentRequest, DEFAULT_SETTINGS, normalizeAnswer, settingsFromRow, type Vocabulary } from './enrichmentRequest.js';
import { analyzeVisual } from './analyze.js';
import { parseFileAiProfile } from './profile.js';
import shipped from '../../../config/file-ai.json' with { type: 'json' };

const vocab: Vocabulary = {
  subjects: [{ value: 'exterior', label_ar: 'خارجي' }],
  primary: [{ value: 'raw_photo', label_ar: 'صورة خام' }, { value: 'design', label_ar: 'تصميم' }, { value: 'unit_plan', label_ar: 'مخطط وحدة' }, { value: 'brochure', label_ar: 'كتيب' }],
  nature: [{ value: 'real', label_ar: 'حقيقي' }, { value: 'graphic_design', label_ar: 'تصميم' }],
  acquisition: [{ value: 'internal', label_ar: 'داخلي' }], rights: [{ value: 'needs_review', label_ar: 'مراجعة' }], state: [{ value: 'raw', label_ar: 'خام' }],
  targets: [{ model: 'all_projects', label_ar: 'المشاريع', label_en: 'Projects' }],
};
const msg = (input: Record<string, unknown> | null, stop: Anthropic.Message['stop_reason'] = 'tool_use'): Anthropic.Message => ({
  id: 'm', type: 'message', role: 'assistant', model: 'served-model', stop_reason: stop, stop_sequence: null,
  usage: { input_tokens: 100, output_tokens: 20 } as Anthropic.Usage,
  content: input ? [{ type: 'tool_use', id: 't', name: 'propose_metadata', input } as Anthropic.ToolUseBlock] : [{ type: 'text', text: 'hi', citations: null } as Anthropic.TextBlock],
} as Anthropic.Message);
const scripted = (answers: Anthropic.Message[], seen: Anthropic.MessageCreateParamsNonStreaming[] = []): MessagesApi =>
  ({ async create(p) { seen.push(p); const a = answers.shift(); if (!a) throw new Error('no more answers'); return a; } });
const full = { description: 'وصف', primary_category: 'design', asset_nature: 'real', acquisition_source: 'internal', usage_rights: 'needs_review', production_state: 'raw' };
const req = buildEnrichmentRequest({ kind: 'pdf', vocab, settings: DEFAULT_SETTINGS, transcript: '', digest: 'نص' });
const call = { model: 'claude-haiku-5-5', effort: 'low' as const, maxTokens: 800, retryTokens: 2400, tool: req.tool, content: [{ type: 'text' as const, text: req.prompt }] };

describe('a cut-off answer never counts as done', () => {
  it('retries once with more room after max_tokens, then succeeds', async () => {
    const seen: Anthropic.MessageCreateParamsNonStreaming[] = [];
    const out = await callTool(scripted([msg({ description: 'و' }, 'max_tokens'), msg(full)], seen), call, 'fill');
    expect(out.attempts).toBe(2);
    expect(seen.map((s) => s.max_tokens)).toEqual([800, 2400]);
    expect(seen[0]!.tool_choice).toEqual({ type: 'tool', name: 'propose_metadata' });
    expect((seen[0] as any).output_config).toEqual({ effort: 'low' });
  });
  it('fails visibly when it is cut off twice, has no tool, or misses a required field', async () => {
    await expect(callTool(scripted([msg(full, 'max_tokens'), msg(full, 'max_tokens')]), call, 'fill')).rejects.toBeInstanceOf(FileAiAnswerIncomplete);
    await expect(callTool(scripted([msg(null, 'end_turn'), msg(null, 'end_turn')]), call, 'fill')).rejects.toMatchObject({ why: 'no_tool' });
    await expect(callTool(scripted([msg({ description: 'و' }), msg({ description: 'و' })]), call, 'fill')).rejects.toMatchObject({ why: 'missing_fields' });
    await expect(callTool(scripted([msg(null, 'refusal')]), call, 'fill')).rejects.toMatchObject({ why: 'refused' });
  });
  it('sends effort only to models that take it', () => {
    expect(takesEffort('claude-haiku-5-5')).toBe(true);
    expect(takesEffort('claude-haiku-4-5-20251001')).toBe(false);
  });
});

describe('the fill request follows the settings', () => {
  it('asks only for the fields the company fills, in its language, with no "new subjects"', () => {
    const r = buildEnrichmentRequest({ kind: 'image', vocab, settings: { ...DEFAULT_SETTINGS, fillFields: ['description', 'tags'], language: 'en', tagList: ['pool'], tagsFromListOnly: true }, transcript: '', digest: '' });
    expect(Object.keys(r.tool.input_schema.properties as object).sort()).toEqual(['description', 'detected_names', 'tags']);
    expect(JSON.stringify(r.tool)).not.toContain('new_subjects');
    expect((r.tool.input_schema.properties as any).tags.items.enum).toEqual(['pool']);
    expect(r.prompt).toContain('بالإنجليزية');
  });
  it('looks for names only of the record types it may link', () => {
    expect(Object.keys(req.tool.input_schema.properties as object)).toContain('detected_names');
    expect(buildEnrichmentRequest({ kind: 'pdf', vocab: { ...vocab, targets: [] }, settings: DEFAULT_SETTINGS, transcript: '', digest: '' }).tool.input_schema.properties).not.toHaveProperty('detected_names');
  });
  it('marks a category code chose as guessed, and keeps tags to the list', () => {
    const r = normalizeAnswer({ description: 'x', primary_category: 'invented', asset_nature: 'graphic_design', tags: ['pool', 'other'] }, 'pdf', vocab,
      { ...DEFAULT_SETTINGS, tagList: ['pool'], tagsFromListOnly: true }, 'm');
    expect(r.primary_category).toBe('design');
    expect(r.guessed).toEqual(['primary_category']);
    expect(r.tags).toEqual(['pool']);
    expect(normalizeAnswer(full, 'pdf', vocab, DEFAULT_SETTINGS, 'm').guessed).toBeUndefined();
  });
  it('reads an old settings row with defaults', () => {
    expect(settingsFromRow({ id: true, is_enabled: true, auto_link_enabled: true, max_queue_depth: 500 })).toMatchObject({ readKinds: ['image', 'pdf', 'document', 'video', 'audio'], autoLink: true, language: 'ar' });
  });
});

describe('which pipeline reads a file', () => {
  const profile = parseFileAiProfile(shipped as any);
  it('classic reads a small PDF whole with the configured model', async () => {
    const seen: Anthropic.MessageCreateParamsNonStreaming[] = [];
    const out = await analyzeVisual({ bytes: Buffer.from('%PDF-1.4'), kind: 'pdf', pipeline: 'classic', profile, settings: DEFAULT_SETTINGS, vocab,
      fill: scripted([msg(full)], seen), tools: {} as never, toJpeg: async (b) => b });
    expect(out.pipeline).toBe('classic');
    expect(seen[0]!.model).toBe(profile.model);
    expect((seen[0]!.messages[0]!.content as any[])[0].type).toBe('document');
  });
  it('a Word file is never marked «brochure» unread: it takes the pages pipeline', async () => {
    await expect(analyzeVisual({ bytes: Buffer.from('nope'), kind: 'document', pipeline: 'classic', profile, settings: DEFAULT_SETTINGS, vocab,
      fill: scripted([]), tools: { shrink: async () => null } as never, toJpeg: async (b) => b })).rejects.toThrow(/not a Word/);
  });
  it('a PDF over the classic limit takes the pages pipeline instead of a default', async () => {
    const big = Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(profile.limits.pdfBytes + 1)]);
    const seen: Anthropic.MessageCreateParamsNonStreaming[] = [];
    const out = await analyzeVisual({ bytes: big, kind: 'pdf', pipeline: 'classic', profile, settings: DEFAULT_SETTINGS, vocab, fill: scripted([msg(full)], seen),
      tools: { pdf: { name: 'f', pageCount: async () => 1, pageTexts: async () => ['نص الصفحة '.repeat(40)], renderPages: async () => [] },
        ocr: { name: 'none', recognize: async () => '' }, shrink: async () => null } as never, toJpeg: async (b) => b });
    expect(out.pipeline).toBe('pages');
    expect(seen[0]!.model).toBe(profile.pages.fillModel);
  });
});
