import { isolatedHandler } from '../_lib/isolation.js';
import { jsonError, withAuth } from '../_lib/auth.js';
import { requirePermission } from '../_lib/workspaceAccess.js';
import { getServiceSupabase } from '../_lib/supabaseServer.js';
import { platformDataDeletionRuntimeOn } from '../../src/lib/isolation/platformDataDeletion.js';

export const config = {
  runtime: 'edge',
  regions: ['bom1'],
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Deletes everything this company stores for one connected account: its token in Vault, the registry
 * row, the accounts found under it and the record of who connected it. A deletion log row keeps the
 * confirmation code and the count only (docs/marketing/providers/meta-data-deletion.md §6).
 */
export async function connectEraseHandler(req: Request): Promise<Response> {
  if (req.method !== 'POST') return jsonError(405, `Method ${req.method} not allowed`);
  if (!platformDataDeletionRuntimeOn()) return jsonError(503, 'Deleting stored platform data is disabled.');
  return withAuth(req, async user => {
    await requirePermission(req, [['marketing', 'marketing.connections_erase']]);
    const body = await req.json().catch(() => null) as { id?: unknown } | null;
    if (typeof body?.id !== 'string' || !UUID.test(body.id)) return jsonError(400, 'A registered connection is required.');
    const { data, error } = await getServiceSupabase().rpc('app_social_connection_erase', { p_id: body.id, p_by: user.userId });
    if (error) {
      return error.code === '22023'
        ? jsonError(404, 'The connection was not found. It may already be deleted.')
        : jsonError(503, 'The stored data could not be deleted. Try again.');
    }
    return Response.json({ erased: true, confirmation_code: data }, { headers: { 'Cache-Control': 'no-store' } });
  });
}

export default isolatedHandler(connectEraseHandler);
