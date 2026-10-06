import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { assertProjectUrl } from '../../src/lib/isolation/policy.js';
import { AuthError } from './auth.js';
import { requireRegisteredSession, WhatsAppSetupError } from './whatsappConnection.js';

export async function requireChatSession(session: string) {
  try { return await requireRegisteredSession(session, true, true); }
  catch (error) {
    if (error instanceof WhatsAppSetupError) throw new AuthError(error.status, error.message);
    throw error;
  }
}

function scopedClient(req: Request): SupabaseClient {
  const auth = req.headers.get('Authorization');
  if (!auth?.toLowerCase().startsWith('bearer ') || !auth.slice(7).trim()) throw new AuthError(401, 'missing bearer token');
  const url = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL;
  const anon = process.env.SUPABASE_ANON_KEY ?? process.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !anon) throw new AuthError(503, 'WhatsApp database access is not configured');
  return createClient(assertProjectUrl(url), anon, {
    auth: { persistSession: false }, global: { headers: { Authorization: auth } },
  });
}

export async function visibleWhatsAppChats(req: Request, session: string): Promise<Set<string>> {
  // The provider key must never grant access to arbitrary or unverified lines.
  const scoped = scopedClient(req);
  await requireChatSession(session);
  const { data: model, error: modelError } = await scoped.from('models').select('id').eq('name', 'chats').maybeSingle();
  if (modelError) throw new AuthError(503, 'Conversation access lookup failed');
  if (!model) throw new AuthError(403, 'Conversation access is not permitted');
  // Paginate rather than silently stopping at Supabase's 1,000-row default.
  const visible = new Set<string>();
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await scoped.from('records').select('id,data').eq('model_id', model.id).order('id').range(offset, offset + 499);
    if (error) throw new AuthError(503, 'Conversation access lookup failed');
    for (const row of data ?? []) {
      if (typeof row.data?.wid === 'string') visible.add(row.data.wid);
    }
    if (!data || data.length < 500) break;
  }
  return visible;
}

export async function assertWhatsAppChatAccess(req: Request, session: string, chat: string): Promise<void> {
  if (!(await visibleWhatsAppChats(req, session)).has(chat)) throw new AuthError(403, 'Conversation access is not permitted');
}

/** A file is accessible only through a visible message or visible template. */
export async function assertWhatsAppMediaAccess(req: Request, fileId: string, session?: string): Promise<void> {
  const scoped = scopedClient(req);
  if (session) await requireChatSession(session);
  let messages = scoped.from('chat_messages').select('chat_wid,device_id').eq('media_file_id', fileId);
  if (session) messages = messages.eq('device_id', session);
  const { data: rows, error } = await messages.limit(100);
  if (error) throw new AuthError(503, 'Media access lookup failed');
  // Check the parent conversation explicitly as well as chat_messages RLS.
  for (const row of rows ?? []) {
    if (!row.device_id) continue;
    if ((await visibleWhatsAppChats(req, row.device_id)).has(row.chat_wid)) return;
  }
  if (!session) {
    const { data: model, error: modelError } = await scoped.from('models').select('id').eq('name', 'chat_templates').maybeSingle();
    if (modelError) throw new AuthError(503, 'Template access lookup failed');
    if (model) {
      const { data, error: templateError } = await scoped.from('records').select('id').eq('model_id', model.id).eq('data->>media_file_id', fileId).limit(1);
      if (templateError) throw new AuthError(503, 'Template access lookup failed');
      if (data?.length) return;
    }
  }
  throw new AuthError(403, 'Media access is not permitted');
}
