import { randomUUID } from 'node:crypto';
import { ReplyBrowser } from '../manychat-replies/browser.mjs';
import { installReplyRehearsalBarrier } from './normal-reply.mjs';
import { InboxTransport, advanceCursor, validatePage } from './transport.mjs';

export function activityChanged(previous, thread) {
  return !previous || !previous.history_complete ||
    (previous.last_source_event_id || null) !== (thread.last_lc_event?.message_id ? String(thread.last_lc_event.message_id) : null) ||
    (previous.last_activity_at ? Date.parse(previous.last_activity_at) : null) !== (thread.timestamp ? thread.timestamp * 1000 : null);
}
// Contacts the Inbox thread list never shows (created through the API) are
// read by ID from a watch list in the database (app_manychat_watch).
export function watchedThread(id) {
  return { page_id: '1569714', user_id: String(id), channels: [{ type: 'whatsapp', enabled: true }], timestamp: null, last_lc_event: null, watched: true };
}
export function rpcWatch(store) {
  const call = async (fn, args) => {
    if (!store.client?.rpc) return null;
    const { data, error } = await store.client.rpc(fn, args);
    if (error) throw new Error('database_unavailable');
    return data;
  };
  return {
    due: async (limit) => ((await call('app_manychat_watch_due', { p_limit: limit })) ?? []).map(row => String(row.contact_id ?? row))
      .filter(id => /^[0-9]{1,20}$/.test(id)),
    checked: async (id) => { await call('app_manychat_watch_checked', { p_contact: id }); },
  };
}
// ManyChat broadcast status lists (sent / delivered / read / clicked per contact),
// read through the same account session; the database decides what is due
// (app_broadcast_status_next) and stores each page (app_broadcast_states_save).
export function rpcBroadcastStatus(store) {
  const call = async (fn, args) => {
    if (!store.client?.rpc) return null;
    const { data, error } = await store.client.rpc(fn, args);
    if (error) throw new Error('database_unavailable');
    return data;
  };
  return {
    next: () => call('app_broadcast_status_next', {}),
    found: (ids, posts) => call('app_broadcast_posts_found', { p_broadcasts: ids, p_posts: posts }),
    save: (job, rows, cursor, done, error = null) => call('app_broadcast_states_save', { p_broadcast: job.broadcast_id, p_post: job.post_id,
      p_state: job.state, p_rows: rows, p_cursor: cursor, p_done: done, p_error: error }),
  };
}
/** Tag ids a ManyChat broadcast targets positively ("Tag is …"), anywhere in its filter. */
export function targetedTags(filter) {
  const tags = new Set();
  for (const group of Array.isArray(filter?.groups) ? filter.groups : []) {
    for (const item of Array.isArray(group?.items) ? group.items : []) {
      if (item?.type === 'tag' && item.operator === 'IS' && Number.isSafeInteger(item.value)) tags.add(item.value);
    }
  }
  return [...tags];
}
export function postFromHistory(post) {
  return { post_id: post.post_id, name: post.flow?.name ?? null, timestamp: post.timestamp, content_holder: post.content_holder ?? null,
    content_id: Number.isSafeInteger(post.flow?.root_content_id) ? post.flow.root_content_id : null, tags: targetedTags(post.filter),
    stats: post.stats && typeof post.stats === 'object' ? post.stats : null };
}
const interaction = user => [user.ts_last_wa_user_interaction, user.ts_last_user_interaction].find(Number.isSafeInteger) ?? null;
/** One bounded step: find this broadcast's ManyChat broadcast, or read pages of one status list. Returns reads used. */
export async function broadcastStatusStep(read, status, budget) {
  let job = await status.next();
  if (!job || budget <= 0) return 0;
  let used = 0;
  if (job.kind === 'discover') {
    const posts = []; let limiter = null;
    do {
      const page = await read('history', limiter ? { limiter } : {}); used++;
      posts.push(...page.posts.map(postFromHistory));
      limiter = page.limiter;
      if (!page.posts.length || Math.min(...page.posts.map(post => post.timestamp)) < job.since) break;
    } while (limiter && used < budget);
    await status.found(job.broadcasts.map(b => b.id), posts.filter(post => post.tags.length));
    return used;
  }
  let cursor = job.cursor;
  try {
    while (used < budget && job.state) {
      const page = await read('search', { state: job.state, content_id: String(job.content_id), holder: job.content_holder, ...(cursor ? { limiter: cursor } : {}) });
      used++;
      const next = page.limiter == null || !page.users.length ? null : String(page.limiter);
      if (next !== null && next === cursor) throw new Error('ManyChat status cursor did not move.');
      const saved = await status.save(job, page.users.map(user => ({ contact_id: String(user.user_id), last_interaction: interaction(user) })), next, next === null);
      if (next === null) { job = { ...job, state: saved?.state ?? null }; cursor = null; } else cursor = next;
    }
  } catch (error) {
    if (error.message === 'database_unavailable') throw error;
    // A status list that cannot be read is retried later; it never stops message collection.
    await status.save(job, [], null, false, String(error.message).slice(0, 200));
  }
  return used;
}
export function validateCheckpoint(value) {
  if (value?.version !== 1 || typeof value.scanActive !== 'boolean' || !Array.isArray(value.pending) || value.pending.length > 100 ||
    (value.scanCursor !== null && (!Number.isSafeInteger(value.scanCursor) || value.scanCursor <= 0))) throw new Error('database_unavailable');
  for (const entry of value.pending) {
    validatePage('threads', { state: true, threads: [entry.thread], limiter: null });
    if (!Array.isArray(entry.thread.channels) || !entry.thread.channels.some(channel => channel.enabled)) throw new Error('source_unavailable');
  }
  return structuredClone(value);
}

/** One short session; source writes are sealed, durable reads resume after restart. */
export async function runCollectorOnce(store, env, config, { browserFactory = () => new ReplyBrowser(env),
  transportFactory = page => new InboxTransport(page, { intervalMs: 100, timeoutMs: 5000, maxAttempts: 1 }),
  barrier = installReplyRehearsalBarrier, now = Date.now, stopped = () => false, watch = rpcWatch(store), status = rpcBroadcastStatus(store) } = {}) {
  const state = await store.state();
  if (!state.enabled) return { status: 'disabled' };
  const checkpoint = validateCheckpoint(state.checkpoint);
  if (await store.repliesPending()) return { status: 'reply_priority' };
  const token = randomUUID();
  // A failed lease call may still have committed: the caller releases this token later.
  const leaseFailure = error => { if (error instanceof Error) error.leaseToken = token; return error; };
  if (!await store.lease(token, 'acquire').catch(error => { throw leaseFailure(error); })) return { status: 'browser_busy' };
  let browser, closed = true;
  const sessionStarted = now(); let collectionStarted = sessionStarted, reads = 0, items = 0, reconciled = 0, watched = 0, statusReads = 0;
  const yieldNow = async () => stopped() || now() - collectionStarted >= config.cycleBudgetMs ||
    now() - sessionStarted >= (config.sessionBudgetMs || 45000) || reads >= config.maxReadsPerCycle || await store.repliesPending();
  try {
    await store.guard(token);
    browser = browserFactory(); const page = await browser.open();
    await barrier(page); // Blocks customer sends, acknowledgement writes and sockets.
    const transport = transportFactory(page); await transport.initialize();
    collectionStarted = now();
    const read = async (kind, params) => {
      await store.guard(token); reads++;
      const response = await transport.read(kind, params);
      validatePage(kind, response, params?.user_id);
      return response;
    };
    // The Inbox scan restarts whenever the previous one finished.
    if (!checkpoint.scanActive && !checkpoint.pending.length) { checkpoint.scanActive = true; checkpoint.scanCursor = null; }
    // Each run gives a small, fixed share to work the Inbox scan cannot see, so
    // a long Inbox backlog never starves it: ManyChat's broadcast status lists,
    // then contacts read by ID (active in ManyChat since our last read first).
    if (!await store.repliesPending()) statusReads = await broadcastStatusStep(read, status, Math.min(config.broadcastReadsPerCycle ?? 6, Math.max(0, config.maxReadsPerCycle - reads)));
    const queued = new Set(checkpoint.pending.map(entry => String(entry.thread.user_id)));
    const ids = (await watch.due(config.watchPerCycle ?? 5)).filter(id => !queued.has(id)).slice(0, Math.max(0, 100 - checkpoint.pending.length));
    if (ids.length) {
      checkpoint.pending = [...ids.map(id => ({ thread: watchedThread(id), prepared: false })), ...checkpoint.pending];
      await store.save(token, checkpoint);
    }
    while (!await yieldNow()) {
      if (!checkpoint.pending.length) {
        if (!checkpoint.scanActive) break;
        const response = await read('threads', checkpoint.scanCursor ? { limiter: String(checkpoint.scanCursor), limiter_type: 'early' } : {});
        const next = advanceCursor(checkpoint.scanCursor, response.limiter);
        const previous = await store.contacts(response.threads.map(thread => String(thread.user_id)));
        const changed = response.threads.filter(thread => activityChanged(previous.get(String(thread.user_id)), thread));
        checkpoint.pending = changed.map(thread => ({ thread, prepared: false }));
        checkpoint.scanCursor = next.cursor;
        checkpoint.scanActive = !next.complete && changed.length > 0;
        await store.save(token, checkpoint, { last_source_read_at: new Date().toISOString() });
        continue;
      }
      const entry = checkpoint.pending[0], thread = entry.thread, id = String(thread.user_id);
      if (!entry.prepared) {
        const previous = (await store.contacts([id])).get(id);
        const profile = (await read('details', { user_id: id })).user;
        entry.channels = [];
        for (const channel of thread.channels.filter(channel => channel.enabled)) {
          entry.channels.push({ type: channel.type, cursor: null, complete: false,
            known: previous?.history_complete ? await store.known(id, channel.type) : [] });
        }
        await store.profile(token, thread, profile, previous);
        entry.prepared = true; await store.save(token, checkpoint);
        continue;
      }
      const channel = entry.channels.find(channel => !channel.complete);
      if (channel) {
        const response = await read('messages', { user_id: id, limit: '50', type: channel.type,
          ...(channel.cursor ? { limiter: String(channel.cursor), limiter_type: 'early' } : {}) });
        const next = advanceCursor(channel.cursor, response.limiter);
        items += await store.messages(token, id, channel.type, response.messages);
        // Advance only after every source item is committed; failed writes replay.
        channel.cursor = next.cursor;
        channel.complete = next.complete || response.messages.some(event => channel.known.includes(String(event.message_id)));
        if (!entry.channels.every(channel => channel.complete)) checkpoint.pending.push(checkpoint.pending.shift());
        await store.save(token, checkpoint, { last_source_read_at: new Date().toISOString() });
      }
      if (entry.channels.every(channel => channel.complete)) {
        // The contact's discovery watermark advances only after ALL its channels.
        await store.acknowledge(token, thread);
        if (thread.watched) { await watch.checked(id); watched++; }
        checkpoint.pending = checkpoint.pending.filter(candidate => candidate !== entry);
        reconciled++; await store.save(token, checkpoint);
      }
    }
    const summary = await store.finish(token, checkpoint);
    return { status: 'synced', reads, items, reconciled, watched, statusReads, pending: checkpoint.pending.length, ...summary };
  } finally {
    try { await browser?.close(); } catch { closed = false; }
    if (closed) {
      // Browserbase needs a short persistence interval before the next session.
      if (browser) await new Promise(resolve => setTimeout(resolve, 3000));
      if (!await store.lease(token, 'release').catch(error => { throw leaseFailure(error); })) throw new Error('lease_lost');
    } else throw new Error('browser_release_unconfirmed');
  }
}
