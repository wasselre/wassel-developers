/**
 * What api/files/* share. The caller's own JWT answers whether they may touch a file or folder
 * (wassell_can_access_file and wassell_can_access_folder, the rules row security uses); the service
 * role then does the work, because removing a storage object needs it.
 *
 * Never expose the service-role client to the browser.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { assertProjectUrl } from '../../src/lib/isolation/policy.js';
import { AuthError } from './auth.js';
import { makeServiceClient } from './serviceClient.js';

export function getJwtClient(req: Request): SupabaseClient {
  const supabaseUrl = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY ?? process.env.VITE_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !anonKey) {
    throw new AuthError(500, 'Supabase env vars missing (URL or anon key)');
  }
  const jwt = (req.headers.get('Authorization') ?? '').slice(7).trim();
  return createClient(assertProjectUrl(supabaseUrl), anonKey, {
    auth: { persistSession: false },
    global: { headers: { Authorization: `Bearer ${jwt}` } },
  });
}

let serviceClientSingleton: SupabaseClient | null = null;

export function getServiceClient(): SupabaseClient {
  if (serviceClientSingleton) return serviceClientSingleton;
  const client = makeServiceClient('api:files');
  if (!client) {
    throw new AuthError(500, 'Supabase env vars missing (URL or service key)');
  }
  serviceClientSingleton = client;
  return serviceClientSingleton;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Calls the SQL rule under the caller's JWT. Throws AuthError(403) on false. */
export async function assertCanAccessFile(jwtClient: SupabaseClient, fileId: string, kind: 'view' | 'edit' | 'delete'): Promise<void> {
  if (!UUID_RE.test(fileId)) throw new AuthError(400, 'invalid file id');
  const { data, error } = await jwtClient.rpc('wassell_can_access_file', { p_file_id: fileId, p_kind: kind });
  if (error) throw new AuthError(500, `permission check failed: ${error.message}`);
  if (!data) throw new AuthError(403, 'not allowed');
}

/** Folder twin of assertCanAccessFile. */
export async function assertCanAccessFolder(jwtClient: SupabaseClient, folderId: string, kind: 'view' | 'edit' | 'delete'): Promise<void> {
  if (!UUID_RE.test(folderId)) throw new AuthError(400, 'invalid folder id');
  const { data, error } = await jwtClient.rpc('wassell_can_access_folder', { p_folder_id: folderId, p_kind: kind });
  if (error) throw new AuthError(500, `permission check failed: ${error.message}`);
  if (!data) throw new AuthError(403, 'not allowed');
}

/** The guards refuse issued documents (P0001) and other tables may still point at a file (23503). */
export const PROTECTED_FILE_CODES = new Set(['P0001', '23503']);
export const PROTECTED_FILE_MESSAGE = 'هذا الملف محمي أو مستخدم في سجل آخر، فلا يمكن حذفه. · This file is protected or used elsewhere, so it cannot be deleted.';

/** The objects a files row owns. A `doc:` path is an in-app document with no object. */
export function storagePathsOf(file: { storage_path: string; preview_storage_path: string | null }): string[] {
  return [
    ...(file.storage_path.startsWith('doc:') ? [] : [file.storage_path]),
    ...(file.preview_storage_path ? [file.preview_storage_path] : []),
  ];
}

/** Server-side activity_log writer (bypasses RLS via service-role). */
export async function logFileActivityServer(input: {
  event_type: string;
  summary_ar: string;
  summary_en: string;
  details: Record<string, unknown>;
  actor_email?: string | null;
}): Promise<void> {
  const { error } = await getServiceClient().from('activity_log').insert({
    category: 'file',
    event_type: input.event_type,
    summary_ar: input.summary_ar,
    summary_en: input.summary_en,
    details: input.details,
    actor_user_id: null,
    actor_email: input.actor_email ?? null,
    status: 'info',
  });
  if (error) {
    console.error('[files] activity log insert failed:', error.message);
  }
}
