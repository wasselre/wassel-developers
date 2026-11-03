import { isolatedHandler } from '../_lib/isolation.js';
/**
 * POST /api/files/delete
 *
 * Body: { fileId: string }
 *
 * Order matters: delete the DB row FIRST (CASCADE wipes file_permissions and
 * shared_links), so the guards on files can refuse an issued document before
 * anything is lost. Then best-effort remove the storage objects. A storage
 * failure logs a warning and leaves an orphan, which is better than an object
 * gone and a row dangling.
 */
import { withAuth, jsonError, jsonOk } from '../_lib/auth.js';
import {
  assertCanAccessFile,
  getJwtClient,
  getServiceClient,
  logFileActivityServer,
  PROTECTED_FILE_CODES,
  PROTECTED_FILE_MESSAGE,
  storagePathsOf,
} from '../_lib/files.js';

export const config = { runtime: 'edge', regions: ['bom1'] };

async function handler(req: Request): Promise<Response> {
  if (req.method !== 'POST') return jsonError(405, `Method ${req.method} not allowed`);
  return withAuth(req, async (user) => {
    let body: { fileId?: string };
    try {
      body = (await req.json()) as { fileId?: string };
    } catch {
      return jsonError(400, 'invalid JSON body');
    }
    if (!body.fileId) return jsonError(400, 'fileId is required');

    await assertCanAccessFile(getJwtClient(req), body.fileId, 'delete');

    const svc = getServiceClient();
    const { data: file, error: readErr } = await svc
      .from('files')
      .select('id, storage_bucket, storage_path, preview_storage_path, original_name')
      .eq('id', body.fileId)
      .maybeSingle();
    if (readErr) return jsonError(500, `file lookup failed: ${readErr.message}`);
    if (!file) return jsonError(404, 'file not found');

    const { error: rowErr } = await svc.from('files').delete().eq('id', file.id);
    if (rowErr) {
      if (PROTECTED_FILE_CODES.has(rowErr.code)) return jsonError(409, PROTECTED_FILE_MESSAGE);
      return jsonError(500, `file delete failed: ${rowErr.message}`);
    }

    const paths = storagePathsOf(file);
    const { error: storageErr } = paths.length
      ? await svc.storage.from(file.storage_bucket as string).remove(paths)
      : { error: null };
    if (storageErr) {
      console.warn('[files] storage object removal failed (row deleted, orphan left):', storageErr.message);
    }

    void logFileActivityServer({
      event_type: 'delete',
      summary_ar: `حذف ملف: ${file.original_name as string}`,
      summary_en: `Deleted file: ${file.original_name as string}`,
      details: { file_id: file.id, storage_path: file.storage_path, orphaned: !!storageErr },
      actor_email: user.email,
    });

    return jsonOk({ ok: true });
  });
}

export default isolatedHandler(handler);
