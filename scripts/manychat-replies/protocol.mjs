export const ACCOUNT = '1569714';
export const ORIGIN = 'https://app.manychat.com';
export const SEND_PATH = '/fb1569714/im/sendWhatsAppMessage';
export const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
export function jobIntent(job) {
  if (job.account_id !== ACCOUNT || typeof job.request_id !== 'string' || !UUID.test(job.request_id) || typeof job.contact_id !== 'string' || !/^\d{1,24}$/.test(job.contact_id)
    || typeof job.recipient_wa_id !== 'string' || !/^\d+$/.test(job.recipient_wa_id) || typeof job.text_content !== 'string'
    || !job.text_content.trim() || job.text_content.length > 4096 || job.text_content.includes('\0')) throw new Error('invalid_reply');
  return Object.freeze({ accountId: ACCOUNT, requestId: job.request_id, contactId: job.contact_id, phone: job.recipient_wa_id, text: job.text_content });
}
export function pageScope(url, intent) {
  if (url !== `${ORIGIN}/fb${ACCOUNT}/chat/${intent.contactId}`) throw new Error('source_unavailable');
}
export function validateDetails(data, intent, now = Date.now()) {
  if (data?.state !== true || String(data.user?.user_id) !== intent.contactId) throw new Error('source_unavailable');
  if (data.user.wa_id !== intent.phone) throw new Error('recipient_changed');
  if (!Number.isFinite(data.user.ts_wa_customer_service_window_until) || data.user.ts_wa_customer_service_window_until * 1000 <= now) throw new Error('window_closed');
}
export function validateHistory(data, intent) {
  if (data?.state !== true || !Array.isArray(data.messages) || !Object.hasOwn(data, 'limiter')) throw new Error('source_unavailable');
  for (const row of data.messages) if (String(row.page_id) !== ACCOUNT || String(row.user_id) !== intent.contactId
    || !row.message_id || !Number.isFinite(row.timestamp) || typeof row.type !== 'string') throw new Error('source_unavailable');
  return data.messages;
}
export function validateSend(request, intent, details, now = Date.now()) {
  validateDetails(details, intent, now);
  const url = new URL(request.url), body = request.body;
  if (request.method !== 'POST' || url.origin !== ORIGIN || url.pathname !== SEND_PATH || url.username || url.password || url.port || url.hash
    || [...url.searchParams.keys()].some(key => key !== 'clear_question_context')
    || url.searchParams.getAll('clear_question_context').length !== 1 || url.searchParams.get('clear_question_context') !== 'true'
    || !body || Array.isArray(body) || Object.keys(body).length !== 5
    || !['type','user_id','timestamp','pause_automation','text'].every(key => Object.hasOwn(body,key))
    || body.type !== 'text' || body.user_id !== intent.contactId || body.text !== intent.text || body.pause_automation !== true
    || !Number.isFinite(body.timestamp) || Math.abs(now-body.timestamp*1000)>60000) throw new Error('preparation_failed');
}
export function findRecordedReply(data, intent, baseline, attemptedAt, acknowledgedEvents = []) {
  if (!Array.isArray(baseline) || !Number.isFinite(attemptedAt)) throw new Error('source_unavailable');
  const previous = new Set(baseline.map(String)), acknowledged = new Set(acknowledgedEvents.map(String)), found = [];
  for (const row of validateHistory(data, intent)) {
    if (previous.has(String(row.message_id)) || (acknowledged.size && !acknowledged.has(String(row.message_id))) || row.type !== 'msgout_lc_whatsapp'
      || row.timestamp*1000 < attemptedAt-5000 || row.timestamp*1000 > attemptedAt+90000) continue;
    for (const part of row.model?.messages || []) {
      const text = typeof part.text === 'string' ? part.text : part.content?.text;
      if (part.type === 'text' && text === intent.text && typeof part._mid === 'string' && part._mid.startsWith('wamid.')) {
        found.push({ eventId: String(row.message_id), messageId: part._mid });
      }
    }
  }
  return found.length === 1 ? found[0] : null;
}
