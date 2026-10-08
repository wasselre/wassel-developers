import { randomUUID } from 'node:crypto';
import { ReplyBrowser } from '../manychat-replies/browser.mjs';
import { installReplyRehearsalBarrier } from './normal-reply.mjs';
import { InboxTransport, advanceCursor, validatePage } from './transport.mjs';

export function activityChanged(previous, thread) {
  return !previous || !previous.history_complete ||
    (previous.last_source_event_id || null) !== (thread.last_lc_event?.message_id ? String(thread.last_lc_event.message_id) : null) ||
    (previous.last_activity_at ? Date.parse(previous.last_activity_at) : null) !== (thread.timestamp ? thread.timestamp * 1000 : null);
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
  barrier = installReplyRehearsalBarrier, now = Date.now, stopped = () => false } = {}) {
  const state = await store.state();
  if (!state.enabled) return { status: 'disabled' };
  const checkpoint = validateCheckpoint(state.checkpoint);
  if (await store.repliesPending()) return { status: 'reply_priority' };
  const token = randomUUID();
  if (!await store.lease(token, 'acquire')) return { status: 'browser_busy' };
  let browser, closed = true;
  const sessionStarted = now(); let collectionStarted = sessionStarted, reads = 0, items = 0, reconciled = 0;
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
    if (!checkpoint.scanActive && !checkpoint.pending.length) { checkpoint.scanActive = true; checkpoint.scanCursor = null; }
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
        checkpoint.pending = checkpoint.pending.filter(candidate => candidate !== entry);
        reconciled++; await store.save(token, checkpoint);
      }
    }
    const summary = await store.finish(token, checkpoint);
    return { status: 'synced', reads, items, reconciled, pending: checkpoint.pending.length, ...summary };
  } finally {
    try { await browser?.close(); } catch { closed = false; }
    if (closed) {
      // Browserbase needs a short persistence interval before the next session.
      if (browser) await new Promise(resolve => setTimeout(resolve, 3000));
      if (!await store.lease(token, 'release')) throw new Error('lease_lost');
    } else throw new Error('browser_release_unconfirmed');
  }
}
