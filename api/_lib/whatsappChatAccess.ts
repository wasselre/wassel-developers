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

/** A database client acting as the caller, under their own row security. */
export function scopedClient(req: Request): SupabaseClient {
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

/** Start a read now and use its result later; a failure surfaces only where the result is used. */
function started<T>(read: () => PromiseLike<T>): Promise<T> {
  const result = Promise.resolve().then(read);
  result.catch(() => {});
  return result;
}

/** Conversation ids of visible chat records, read as `wid:data->wid`; like visibleWhatsAppChats, only strings count. */
function chatIds(rows: Array<{ wid?: unknown }> | null): Set<string> {
  return new Set((rows ?? []).flatMap((row) => (typeof row.wid === 'string' ? [row.wid] : [])));
}

/**
 * The media access check with every database read it can need started at once. The media route
 * runs near the user and the WAHA gateway, a long hop from the database (docs/database-region.md),
 * so reading one result after another cost a hop each: up to six. The returned check applies the
 * one-at-a-time version's rules, with the same outcomes and errors.
 *
 * `chat` is the conversation the browser shows the file in. It only chooses which conversation is
 * read in the first round: access still needs a visible message carrying the file, in a visible
 * conversation. Without it, or when it is wrong, the message's conversations take a second round.
 */
export function prepareWhatsAppMediaAccess(req: Request, fileId: string, session?: string, chat?: string): () => Promise<void> {
  let scoped: SupabaseClient;
  try { scoped = scopedClient(req); }
  catch (error) { return () => Promise.reject(error); }
  // One registry read per line, shared by every message on it.
  const sessions = new Map<string, Promise<unknown>>();
  const sessionCheck = (device: string) => {
    let check = sessions.get(device);
    if (!check) sessions.set(device, check = started(() => requireChatSession(device)));
    return check;
  };
  if (session) sessionCheck(session);
  let messageQuery = scoped.from('chat_messages').select('chat_wid,device_id').eq('media_file_id', fileId);
  if (session) messageQuery = messageQuery.eq('device_id', session);
  const messages = started(() => messageQuery.limit(100));
  const chatsModel = started(() => scoped.from('models').select('id').eq('name', 'chats').maybeSingle());
  // Joined to the model by name, so it needs no earlier read of the model id.
  const hinted = chat
    ? started(() => scoped.from('records').select('wid:data->wid,models!inner(name)').eq('models.name', 'chats').eq('data->>wid', chat))
    : null;
  const templatesModel = session ? null : started(() => scoped.from('models').select('id').eq('name', 'chat_templates').maybeSingle());
  const template = session
    ? null
    : started(() => scoped.from('records').select('id,models!inner(name)').eq('models.name', 'chat_templates').eq('data->>media_file_id', fileId).limit(1));

  return async () => {
    if (session) await sessionCheck(session);
    const { data: rows, error } = await messages;
    if (error) throw new AuthError(503, 'Media access lookup failed');
    // Check the parent conversation explicitly as well as chat_messages RLS.
    const linked = ((rows ?? []) as Array<{ chat_wid: string; device_id: string | null }>).filter((row) => row.device_id);
    if (linked.length) {
      const { data: model, error: modelError } = await chatsModel;
      // The second round reads only what the first could not: other lines, other conversations.
      for (const row of linked) sessionCheck(row.device_id!);
      const others = [...new Set(linked.map((row) => row.chat_wid).filter((wid) => wid !== chat))];
      const otherChats = others.length && model && !modelError
        ? started(() => scoped.from('records').select('wid:data->wid').eq('model_id', model.id).in('data->>wid', others))
        : null;
      // Messages on one line pass the same checks, so the hinted conversation can be read first.
      const ordered = session ? [...linked.filter((row) => row.chat_wid === chat), ...linked.filter((row) => row.chat_wid !== chat)] : linked;
      for (const row of ordered) {
        await sessionCheck(row.device_id!);
        if (modelError) throw new AuthError(503, 'Conversation access lookup failed');
        if (!model) throw new AuthError(403, 'Conversation access is not permitted');
        const { data, error: chatError } = await (row.chat_wid === chat ? hinted : otherChats)!;
        if (chatError) throw new AuthError(503, 'Conversation access lookup failed');
        if (chatIds(data).has(row.chat_wid)) return;
      }
    }
    if (!session) {
      const { data: model, error: modelError } = await templatesModel!;
      if (modelError) throw new AuthError(503, 'Template access lookup failed');
      if (model) {
        const { data, error: templateError } = await template!;
        if (templateError) throw new AuthError(503, 'Template access lookup failed');
        if (data?.length) return;
      }
    }
    // A person who only holds the customer's open reply sees no message row; the database says whether the file is in it.
    const { data: held, error: heldError } = await scoped.rpc('app_open_reply_file', { p_file: fileId });
    if (heldError) throw new AuthError(503, 'Media access lookup failed');
    const device = (held as { device_id?: string } | null)?.device_id;
    if (device && (!session || session === device)) { await sessionCheck(device); return; }
    throw new AuthError(403, 'Media access is not permitted');
  };
}

/** A file is accessible only through a visible message or visible template. */
export async function assertWhatsAppMediaAccess(req: Request, fileId: string, session?: string, chat?: string): Promise<void> {
  return prepareWhatsAppMediaAccess(req, fileId, session, chat)();
}
