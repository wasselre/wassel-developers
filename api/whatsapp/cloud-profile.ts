import { isolatedHandler } from '../_lib/isolation.js';
/**
 * The business profile customers see on an official number (docs/whatsapp/workspace.md "Business profile").
 * GET  /api/whatsapp/cloud-profile?session=app_…   the profile as Meta holds it.
 * POST /api/whatsapp/cloud-profile { session, profile, picture?: { type, data (base64) } }   saves it, returns it again.
 * WhatsApp `whatsapp.lines.profile` for both: the profile is what customers see, so reading it for editing goes with
 * changing it. Only an open line of this company (`permitsWhatsAppCloudLine`).
 */
import { withAuth, jsonOk, jsonError } from '../_lib/auth.js';
import { requirePermission } from '../_lib/workspaceAccess.js';
import { readProfile, saveProfile, type ProfilePicture } from '../_lib/whatsappCloud/profile.js';
import { HaberchatError } from '../_lib/whatsappTypes.js';

export const config = { runtime: 'edge', regions: ['bom1'] };

const SESSION = /^app_[a-z0-9_]{1,48}$/;

function picture(value: unknown): ProfilePicture | null {
  if (value === undefined || value === null) return null;
  const v = value as { type?: unknown; data?: unknown };
  if (typeof v.type !== 'string' || typeof v.data !== 'string' || v.data.length > 4_200_000) throw new HaberchatError(400, 'The picture is not readable', { code: 'PROFILE_INVALID' });
  let raw: string;
  try { raw = atob(v.data); } catch { throw new HaberchatError(400, 'The picture is not readable', { code: 'PROFILE_INVALID' }); }
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  return { type: v.type, bytes };
}

async function handler(req: Request): Promise<Response> {
  if (req.method !== 'GET' && req.method !== 'POST') return jsonError(405, `Method ${req.method} not allowed`);
  return withAuth(req, async () => {
    await requirePermission(req, [['whatsapp', 'whatsapp.lines.profile']]);
    try {
      if (req.method === 'GET') {
        const session = new URL(req.url).searchParams.get('session') ?? '';
        if (!SESSION.test(session)) return jsonError(400, 'session is required');
        return jsonOk({ profile: await readProfile(session) });
      }
      const input = (await req.json().catch(() => ({}))) as { session?: unknown; profile?: unknown; picture?: unknown };
      const session = typeof input.session === 'string' ? input.session : '';
      if (!SESSION.test(session)) return jsonError(400, 'session is required');
      if (!input.profile || typeof input.profile !== 'object') return jsonError(400, 'profile is required');
      return jsonOk({ profile: await saveProfile(session, input.profile as Record<string, unknown>, picture(input.picture)) });
    } catch (err) {
      if (err instanceof HaberchatError) return Response.json({ error: err.message, code: (err.body as { code?: string } | undefined)?.code ?? null }, { status: err.status });
      throw err;
    }
  });
}

export default isolatedHandler(handler);
