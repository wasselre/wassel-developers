import { supabase } from '@/lib/supabase';
export const MANYCHAT_REPLY_ACCOUNT = '1569714';
export type ReplyState = 'queued' | 'preparing' | 'attempting' | 'confirmed' | 'blocked' | 'uncertain';
export interface ReplyContext { accountId: string; contactId: string; phone: string; windowUntil: number | null; windowOpen: boolean; enabled: boolean; workerReady: boolean }
export interface ReplyIntent { requestId: string; contactId: string; text: string }
export interface ReplyReceipt { request_id: string; contact_id: string; text_content: string; state: ReplyState; error_code: string | null; source_event_id: string | null; source_message_id: string | null; created_at: string }
export const activeReply = (state: ReplyState) => ['queued','preparing','attempting','uncertain'].includes(state);
export function validateReplyIntent(intent: ReplyIntent): ReplyIntent {
  if (Object.keys(intent).some(key => !['requestId','contactId','text'].includes(key))
    || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(intent.requestId)
    || !/^\d{1,24}$/.test(intent.contactId) || typeof intent.text !== 'string'
    || !intent.text.trim() || intent.text.length>4096 || intent.text.includes('\0')) throw new Error('invalid_reply');
  return Object.freeze({ ...intent });
}
const database = () => { if (!supabase) throw new Error('queue_unavailable'); return supabase; };
const safeCode = (message: string) => ['capability_disabled','worker_offline','window_closed','contact_unavailable','request_conflict','not_authorized','invalid_reply'].find(code => message.includes(code)) || (message.includes('manychat_reply_one_pending') ? 'pending_reply' : 'queue_unavailable');
export async function replyContext(contactId: string): Promise<ReplyContext> {
  if (!/^\d{1,24}$/.test(contactId)) throw new Error('invalid_reply');
  const { data, error } = await database().rpc('alkhoyool_manychat_reply_context', { p_contact: contactId });
  if (error) throw new Error(safeCode(error.message));
  if (data?.accountId !== MANYCHAT_REPLY_ACCOUNT || data?.contactId !== contactId) throw new Error('queue_unavailable');
  return data as ReplyContext;
}
export async function enqueueReply(value: ReplyIntent): Promise<{ requestId: string; state: ReplyState }> {
  const intent = validateReplyIntent(value);
  const { data, error } = await database().rpc('alkhoyool_manychat_reply_enqueue', { p_request: intent.requestId, p_contact: intent.contactId, p_text: intent.text });
  if (error) throw new Error(safeCode(error.message));
  if (data?.requestId !== intent.requestId) throw new Error('queue_unavailable');
  return data;
}
export async function recentReplies(contactId: string): Promise<ReplyReceipt[]> {
  if (!/^\d{1,24}$/.test(contactId)) throw new Error('invalid_reply');
  const {data,error} = await database().from('alkhoyool_manychat_reply_outbox')
    .select('request_id,contact_id,text_content,state,error_code,source_event_id,source_message_id,created_at')
    .eq('account_id',MANYCHAT_REPLY_ACCOUNT).eq('contact_id',contactId).order('created_at',{ascending:false}).limit(20);
  if(error)throw new Error('queue_unavailable');
  if(data.some(row=>row.contact_id!==contactId))throw new Error('queue_unavailable');return data as ReplyReceipt[];
}
export const replyApi = { replyContext, enqueueReply, recentReplies };
