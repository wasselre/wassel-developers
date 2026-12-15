import { isolatedHandler } from '../_lib/isolation.js';
/**
 * POST /api/whatsapp/cloud-templates
 *   { action: 'sync' }                                   re-read every official account's templates
 *   { action: 'create', waba_id, draft, header_file? }   submit a template for Meta's review; a media header brings
 *                                                        its file { type, data (base64), name? }, at most 3 MB
 *   { action: 'edit', template_id, draft, header_file? } change a template and send it back to review
 *   { action: 'keep_file', template_id, header_file }    keep the file of a template made at Meta; no review
 *   { action: 'uses', template_id }                      the unfinished broadcasts and the flows that send it
 *   create may name `copy_from` (a template id): a copy reuses that template's kept header file
 *   { action: 'delete', waba_id, name, template_id? }    delete one language, or every one
 *
 * Reading templates needs no route: the inbox and Settings read app_whatsapp_templates through
 * its row security. Creating and deleting need the Sales templates.manage permission; a
 * refresh also serves people who send templates (messages, broadcasts, flows).
 */

import { withAuth, jsonOk, jsonError } from '../_lib/auth.js';
import { holdsAny, requirePermission } from '../_lib/workspaceAccess.js';
import { scopedClient } from '../_lib/whatsappChatAccess.js';
import { HaberchatError } from '../_lib/whatsappTypes.js';
import { templateUses } from '../_lib/whatsappCloud/templateUses.js';
import { createTemplate, deleteTemplate, editTemplate, keepTemplateFile, syncTemplates } from '../_lib/whatsappCloud/templates.js';
import { appUserIdFor } from '../_lib/appUser.js';
import { headerFileFrom } from '../_lib/whatsappCloud/templateMedia.js';
import type { TemplateCategory } from '../_lib/whatsappCloud/graph.js';

export const config = {
  runtime: 'edge',
  regions: ['bom1'], // next to the Mumbai database; see docs/database-region.md
};

const CATEGORIES: TemplateCategory[] = ['MARKETING', 'UTILITY', 'AUTHENTICATION'];

async function handler(req: Request): Promise<Response> {
  if (req.method !== 'POST') return jsonError(405, `Method ${req.method} not allowed`);
  return withAuth(req, async (user) => {
    const input = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const action = input?.action;
    try {
      if (action === 'sync') {
        const allowed = await holdsAny(scopedClient(req), [['sales', 'templates.manage'], ['sales', 'conversations.send'], ['sales', 'broadcasts.send'], ['sales', 'automations.manage']]);
        if (!allowed) return jsonError(403, 'Templates are refreshed by people who send or manage them');
        return jsonOk({ count: await syncTemplates() });
      }
      await requirePermission(req, [['sales', 'templates.manage']]);
      const wabaId = typeof input?.waba_id === 'string' ? input.waba_id : '';
      if (action === 'create') {
        const draft = input?.draft as Record<string, unknown> | undefined;
        const category = draft?.category as TemplateCategory;
        if (!draft || typeof draft.name !== 'string' || typeof draft.language !== 'string' || !CATEGORIES.includes(category) || !Array.isArray(draft.components)) {
          return jsonError(400, 'A template needs a name, a language, a category and its parts');
        }
        // created_by references users(id). Looked up before Meta is asked, so a template is never sent for review and then left unrecorded.
        const createdBy = await appUserIdFor(user.userId);
        if (!createdBy) return jsonError(403, 'Active account required');
        const row = await createTemplate(wabaId, { name: draft.name, language: draft.language, category, components: draft.components }, createdBy, undefined, headerFileFrom(input?.header_file),
          typeof input?.copy_from === 'string' && /^[0-9]{1,30}$/.test(input.copy_from) ? input.copy_from : null);
        return jsonOk(row, 201);
      }
      if (action === 'edit') {
        const draft = input?.draft as Record<string, unknown> | undefined;
        const templateId = typeof input?.template_id === 'string' && /^[0-9]{5,30}$/.test(input.template_id) ? input.template_id : '';
        const category = draft?.category as TemplateCategory | undefined;
        if (!templateId || !draft || !Array.isArray(draft.components) || (category !== undefined && !CATEGORIES.includes(category))) {
          return jsonError(400, 'An edit needs the template and its parts');
        }
        return jsonOk(await editTemplate(templateId, { category, components: draft.components }, undefined, headerFileFrom(input?.header_file)));
      }
      if (action === 'uses') {
        const templateId = typeof input?.template_id === 'string' && /^[0-9]{1,30}$/.test(input.template_id) ? input.template_id : '';
        if (!templateId) return jsonError(400, 'Which template?');
        return jsonOk(await templateUses(templateId));
      }
      if (action === 'keep_file') {
        const templateId = typeof input?.template_id === 'string' && /^[0-9]{1,30}$/.test(input.template_id) ? input.template_id : '';
        const file = headerFileFrom(input?.header_file);
        if (!templateId || !file) return jsonError(400, 'Keeping a file needs the template and the file');
        return jsonOk(await keepTemplateFile(templateId, file));
      }
      if (action === 'delete') {
        const name = typeof input?.name === 'string' ? input.name : '';
        const templateId = typeof input?.template_id === 'string' ? input.template_id : null;
        await deleteTemplate(wabaId, name, templateId);
        return jsonOk({ deleted: true });
      }
      return jsonError(400, 'Unknown action');
    } catch (err) {
      if (err instanceof HaberchatError) {
        const body = err.body as { code?: string } | undefined;
        return Response.json({ error: err.message, code: body?.code ?? null }, { status: err.status });
      }
      throw err;
    }
  });
}

export default isolatedHandler(handler);
