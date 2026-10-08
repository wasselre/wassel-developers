import { getIndependentServiceClient } from '../_lib/serviceClient.mjs';
import { ACCOUNT_ID } from './collector.mjs';
import { itemRow } from './publish.mjs';
import { normalizeEvents } from './transport.mjs';

export class CollectorStore {
  constructor(env) {
    this.client = getIndependentServiceClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, 'scripts:manychat-collector');
  }
  async result(query) {
    const response = await query.abortSignal(AbortSignal.timeout(10000));
    if (response.error) throw new Error('database_unavailable');
    return response;
  }
  async lease(token, action) {
    return (await this.result(this.client.rpc('alkhoyool_manychat_browser_lease', { p_token: token, p_action: action }))).data;
  }
  async state() {
    return (await this.result(this.client.from('alkhoyool_manychat_collector').select('*').eq('account_id', ACCOUNT_ID).single())).data;
  }
  async guard(token) {
    if (!await this.lease(token, 'renew')) throw new Error('lease_lost');
    const { data } = await this.result(this.client.from('alkhoyool_manychat_collector')
      .select('enabled').eq('account_id', ACCOUNT_ID).single());
    if (!data.enabled) throw new Error('collector_disabled');
  }
  async repliesPending() {
    const { count } = await this.result(this.client.from('alkhoyool_manychat_reply_outbox')
      .select('request_id', { count: 'exact', head: true }).eq('account_id', ACCOUNT_ID).eq('state', 'queued'));
    return count > 0;
  }
  async save(token, checkpoint, extra = {}) {
    await this.guard(token);
    const { data } = await this.result(this.client.from('alkhoyool_manychat_collector').update({ checkpoint,
      heartbeat_at: new Date().toISOString(), updated_at: new Date().toISOString(), ...extra })
      .eq('account_id', ACCOUNT_ID).eq('enabled', true).select('account_id'));
    if (data.length !== 1) throw new Error('collector_disabled');
  }
  async contacts(ids) {
    if (!ids.length) return new Map();
    const { data } = await this.result(this.client.from('alkhoyool_manychat_contacts')
      .select('contact_id,last_activity_at,last_source_event_id,history_complete').eq('account_id', ACCOUNT_ID).in('contact_id', ids));
    return new Map(data.map(contact => [contact.contact_id, contact]));
  }
  async known(id, channel) {
    const { data } = await this.result(this.client.from('alkhoyool_manychat_items').select('source_event_id')
      .eq('account_id', ACCOUNT_ID).eq('contact_id', id).eq('channel', channel).order('sort_id', { ascending: false }).limit(100));
    return [...new Set(data.map(item => item.source_event_id))];
  }
  async profile(token, thread, profile, previous) {
    await this.guard(token);
    await this.result(this.client.from('alkhoyool_manychat_contacts').upsert({ account_id: ACCOUNT_ID,
      contact_id: String(thread.user_id), display_name: profile.name || profile.title || '', phone: profile.phone || null,
      whatsapp_id: profile.wa_id || null, profile, last_activity_at: previous?.last_activity_at || null,
      last_source_event_id: previous?.last_source_event_id || null, history_complete: previous?.history_complete || false,
      updated_at: new Date().toISOString() }, { onConflict: 'account_id,contact_id' }));
  }
  async messages(token, id, channel, events) {
    await this.guard(token);
    const normalized = normalizeEvents(events, channel), observedAt = new Date().toISOString();
    const rows = [...normalized.messages.map(item => itemRow({ ...item, observedAt }, 'message')),
      ...normalized.system.map(item => itemRow({ ...item, observedAt }, 'system'))];
    if (rows.some(row => row.contact_id !== id)) throw new Error('source_unavailable');
    // Same source identities as the original archive. Whole-page replay is safe.
    const unique = [...new Map(rows.map(row => [row.source_key, row])).values()];
    for (let i = 0; i < unique.length; i += 100) {
      await this.guard(token);
      await this.result(this.client.from('alkhoyool_manychat_items').upsert(unique.slice(i, i + 100),
        { onConflict: 'account_id,contact_id,channel,source_key' }));
    }
    return unique.length;
  }
  async acknowledge(token, thread) {
    await this.guard(token);
    await this.result(this.client.from('alkhoyool_manychat_contacts').update({
      last_activity_at: thread.timestamp ? new Date(thread.timestamp * 1000).toISOString() : null,
      last_source_event_id: thread.last_lc_event?.message_id ? String(thread.last_lc_event.message_id) : null,
      history_complete: true, updated_at: new Date().toISOString() }).eq('account_id', ACCOUNT_ID).eq('contact_id', String(thread.user_id)));
  }
  async finish(token, checkpoint) {
    await this.guard(token);
    const [contacts, completed, messages] = await Promise.all([
      this.result(this.client.from('alkhoyool_manychat_contacts').select('contact_id', { count: 'exact', head: true }).eq('account_id', ACCOUNT_ID)),
      this.result(this.client.from('alkhoyool_manychat_contacts').select('contact_id', { count: 'exact', head: true }).eq('account_id', ACCOUNT_ID).eq('history_complete', true)),
      this.result(this.client.from('alkhoyool_manychat_items').select('source_key', { count: 'exact', head: true }).eq('account_id', ACCOUNT_ID).eq('item_kind', 'message')),
    ]);
    await this.guard(token);
    const caughtUp = checkpoint.pending.length === 0 && !checkpoint.scanActive;
    await this.result(this.client.from('alkhoyool_manychat_sync').update({ state: caughtUp ? 'ready' : 'syncing',
      last_successful_at: new Date().toISOString(), conversations_discovered: contacts.count,
      conversations_completed: completed.count, unique_messages: messages.count,
      retained_history_complete: completed.count === contacts.count, updated_at: new Date().toISOString() }).eq('account_id', ACCOUNT_ID));
    await this.save(token, checkpoint, { last_cycle_at: new Date().toISOString(), error_code: null });
    return { contacts: contacts.count, completed: completed.count, messages: messages.count, caughtUp };
  }
  async failed(code) {
    await this.result(this.client.from('alkhoyool_manychat_collector').update({ heartbeat_at: null, error_code: code,
      updated_at: new Date().toISOString() }).eq('account_id', ACCOUNT_ID));
    await this.result(this.client.from('alkhoyool_manychat_sync').update({ state: 'error', updated_at: new Date().toISOString() }).eq('account_id', ACCOUNT_ID));
  }
}
