/**
 * The cheap image-reading step: only pages the text did not cover, several per call, each returned as
 * a short structured note (what the page is, the text and numbers it shows, names on it). Default
 * model Claude Haiku 5.5 on api.anthropic.com, already on the lane's allowlist; another model is a
 * VisionReader of its own (and, for a new host, an allowlist entry in fileAi/capability.ts).
 */
import type Anthropic from '@anthropic-ai/sdk';
import { callTool, FileAiAnswerIncomplete, type MessagesApi } from '../modelCall.js';
import type { PageNote, VisionReader, VisionReason } from './types.js';

const REASON_AR: Record<VisionReason, string> = {
  no_text: 'لا نص فيها', little_text: 'نص قليل', drawing: 'رسم أو مخطط', table: 'جدول تفككت أعمدته', picture: 'صورة',
};

const TOOL: Anthropic.Tool = {
  name: 'page_notes',
  description: 'One note per page image, in the order given.',
  input_schema: {
    type: 'object',
    properties: {
      pages: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            page: { type: 'integer' },
            kind: { type: 'string', enum: ['floor_plan', 'site_plan', 'map', 'table', 'photo', 'render', 'design', 'cover', 'text', 'other'] },
            visible_text: { type: 'string', description: 'Text, numbers, areas and prices visible on the page that are missing from the given text. At most 600 characters.' },
            names: { type: 'array', items: { type: 'string' }, description: 'Project, building, unit, company or person names written on the page, exactly as written.' },
            summary: { type: 'string', description: 'One sentence on what the page shows.' },
          },
          required: ['page', 'kind', 'summary'],
        },
      },
    },
    required: ['pages'],
  },
};

export function anthropicVision(api: MessagesApi, model: string, effort: 'low' | 'medium' | 'high' | null, maxTokens: number): VisionReader {
  return {
    name: 'anthropic', model,
    async read(pages, language) {
      const content: Anthropic.ContentBlockParam[] = [];
      for (const p of pages) {
        content.push({ type: 'text', text: `الصفحة ${p.page} (${REASON_AR[p.reason]}). نصها المستخرج: ${p.text.slice(0, 400) || '—'}` });
        content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: p.image.toString('base64') } });
      }
      content.push({ type: 'text', text: `اكتب ملاحظة لكل صفحة أعلاه عبر الأداة page_notes، بأرقام الصفحات نفسها. اكتب summary و visible_text ب${language === 'en' ? 'الإنجليزية' : 'العربية'}، والأسماء كما هي مكتوبة. لا تخمّن ما لا يظهر.` });
      const per = Math.max(300, Math.floor(maxTokens / Math.max(1, pages.length)));
      const answer = await callTool<{ pages?: PageNote[] }>(api, {
        model, effort, maxTokens: Math.min(16000, per * pages.length), retryTokens: Math.min(16000, per * pages.length * 2), tool: TOOL, content,
      }, 'vision');
      const notes = (answer.input.pages ?? []).filter((n) => pages.some((p) => p.page === n.page));
      if (notes.length === 0) throw new FileAiAnswerIncomplete('missing_fields', 'vision');
      return notes.map((n) => ({ page: n.page, kind: String(n.kind ?? 'other'), visible_text: String(n.visible_text ?? '').slice(0, 800),
        names: Array.isArray(n.names) ? n.names.filter((x): x is string => typeof x === 'string').slice(0, 20) : [], summary: String(n.summary ?? '').slice(0, 400) }));
    },
  };
}
