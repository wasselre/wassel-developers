import { isolatedHandler } from '../_lib/isolation.js';
/**
 * POST /api/tracked-links/create — a tracked link for a message a person is about to send
 * (templates, the units window, bulk sends; src/lib/trackedLinks/client.ts).
 *
 * Body: { projectId, chatWid, unitId?, lang?, sentVia? ('rep' | 'bulk'), focus? ('units'), unitIds? }
 * → { token, sections, urls, unitUrl, block, coverFileId }
 *
 * Gate: the person holds Sales «conversations.send», and can see the conversation (their own
 * token reads its record under row security). A conversation that does not exist yet (the
 * first message to a new number) is allowed: nothing of anyone's is in it, and the link holds
 * only what a customer may see. The link is written by app_tracked_link_public, which checks
 * that the project and every unit are real and belong together.
 */
import { createClient } from '@supabase/supabase-js';
import { AuthError, jsonError, withAuth } from '../_lib/auth.js';
import { requirePermission } from '../_lib/workspaceAccess.js';
import { makeServiceClient } from '../_lib/serviceClient.js';
import { uuidV5FromWidSync } from '../_lib/chatIngest.js';
import { mintLink } from '../_lib/trackedLinks/page.js';
import { UUID_RE } from '../_lib/publicFiles.js';
import { assertProjectUrl } from '../../src/lib/isolation/policy.js';
import { deploymentOrigin } from '../../src/lib/isolation/deployment.js';
import { newTrackedToken } from '../../src/lib/isolation/trackedLink.js';

export const config = {
  runtime: 'edge',
  regions: ['bom1'], // next to the Mumbai database; see docs/database-region.md
};

const WID_RE = /^[^\s@]+@(c\.us|s\.whatsapp\.net|lid)$/;

/** A database client acting as the caller, under their own row security. */
function asCaller(req: Request) {
  const url = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL;
  const anon = process.env.SUPABASE_ANON_KEY ?? process.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !anon) throw new AuthError(503, 'Authentication is not configured.');
  return createClient(assertProjectUrl(url), anon, { auth: { persistSession: false }, global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } });
}

async function handler(req: Request): Promise<Response> {
  if (req.method !== 'POST') return jsonError(405, `Method ${req.method} not allowed`);
  return withAuth(req, async (user) => {
    await requirePermission(req, [['sales', 'conversations.send']]);
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch (e) {
      console.error('[tracked-links/create] unreadable body:', (e as Error).message);
      return jsonError(400, 'invalid JSON body');
    }
    const projectId = typeof body.projectId === 'string' ? body.projectId : '';
    const unitId = typeof body.unitId === 'string' && body.unitId ? body.unitId : null;
    const chatWid = typeof body.chatWid === 'string' ? body.chatWid.trim() : '';
    if (!UUID_RE.test(projectId)) return jsonError(400, 'projectId is required');
    if (unitId && !UUID_RE.test(unitId)) return jsonError(400, 'unitId is invalid');
    if (!WID_RE.test(chatWid)) return jsonError(400, 'chatWid is required');
    const unitIds = Array.isArray(body.unitIds) ? [...new Set(body.unitIds.filter((x): x is string => typeof x === 'string' && UUID_RE.test(x)))] : [];
    if (Array.isArray(body.unitIds) && unitIds.length !== new Set(body.unitIds).size) return jsonError(400, 'unitIds is invalid');
    if (unitIds.length > 2000) return jsonError(400, 'too many units');

    const svc = makeServiceClient('api:tracked-links-create');
    if (!svc) return jsonError(500, 'Server database settings are missing.');
    const caller = asCaller(req);
    const conversationRecordId = uuidV5FromWidSync(chatWid);
    const { data: chat, error: chatError } = await caller.from('records').select('id').eq('id', conversationRecordId).maybeSingle();
    if (chatError) return jsonError(503, 'The conversation check failed.');
    if (!chat) {
      // Not visible to the caller: someone else's conversation (refused), or one that does not exist yet.
      const { data: exists, error: existsError } = await svc.from('records').select('id').eq('id', conversationRecordId).maybeSingle();
      if (existsError) return jsonError(503, 'The conversation check failed.');
      if (exists) return jsonError(403, 'You cannot open this conversation.');
    }
    const { data: me, error: meError } = await caller.from('users').select('id').eq('auth_uid', user.userId).maybeSingle();
    if (meError) return jsonError(503, 'Your account could not be read.');
    return mintLink(svc, {
      token: newTrackedToken(),
      projectId,
      unitId,
      unitIds,
      focus: body.focus === 'units' ? 'units' : 'project',
      chatWid,
      conversationRecordId,
      sentVia: body.sentVia === 'bulk' ? 'bulk' : 'rep',
      userId: (me as { id?: string } | null)?.id ?? null,
      lang: body.lang === 'en' ? 'en' : 'ar',
    }, deploymentOrigin() ?? new URL(req.url).origin);
  });
}

export default isolatedHandler(handler);
