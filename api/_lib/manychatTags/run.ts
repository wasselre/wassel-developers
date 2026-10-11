import { ManyChatTagError, type ManyChatTagsClient } from './client.js';

/** The database calls the tagging run needs (service role). */
export interface TagRunStore {
  setTag(id: string, tagId: number): Promise<void>;
  claim(id: string, limit: number): Promise<string[]>;
  finish(id: string, results: TagResult[], error: string | null): Promise<Progress>;
}
export interface TagResult { contact_id: string; ok: boolean; retry?: boolean; error?: string }
export interface Progress { status: string; total: number; tagged: number; failed: number; remaining: number; last_error?: string | null }
export interface Broadcast { id: string; tag_name: string; manychat_tag_id: number | null }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The ManyChat tag for this broadcast: the stored ID, else an existing tag with the exact name, else a new one. */
export async function ensureTag(client: ManyChatTagsClient, store: TagRunStore, b: Broadcast): Promise<number> {
  if (b.manychat_tag_id) return b.manychat_tag_id;
  const find = async () => (await client.tags()).find((t) => t.name === b.tag_name)?.id ?? null;
  let id = await find();
  if (id === null) {
    try { id = (await client.createTag(b.tag_name)).id; }
    catch (error) {
      // Created by a parallel run between the two calls.
      id = await find();
      if (id === null) throw error;
    }
  }
  await store.setTag(b.id, id);
  return id;
}

/**
 * Adds the broadcast's tag to its recipients until none are left or the time
 * budget runs out, at most `perSecond` calls a second and two in flight.
 * ManyChat's rate limit is not a failure: on a 429 the run waits (Retry-After,
 * else `backoffMs`), halves its pace and tries the same contact again. Only an
 * unauthorized key stops the run; contacts not reached stay pending.
 */
export async function runTagging(client: ManyChatTagsClient, store: TagRunStore, b: Broadcast,
  opts: { perSecond: number; budgetMs: number; backoffMs?: number; now?: () => number }): Promise<Progress> {
  const now = opts.now ?? Date.now;
  const deadline = now() + opts.budgetMs;
  const tagId = await ensureTag(client, store, b);
  let rate = Math.max(1, Math.min(opts.perSecond, 10));
  const batchSize = Math.max(1, Math.min(200, Math.floor(opts.perSecond * 10)));
  let progress: Progress | null = null;
  let stop: string | null = null;
  let notBefore = 0;
  while (!stop && now() < deadline - 3000) {
    const queue = await store.claim(b.id, batchSize);
    if (!queue.length) break;
    const results: TagResult[] = [];
    const inFlight = new Set<Promise<void>>();
    while (queue.length && !stop && now() < deadline - 1500) {
      if (inFlight.size >= 2) { await Promise.race(inFlight); continue; }
      const wait = notBefore - now();
      if (wait > 0) { await sleep(Math.min(wait, 1000)); continue; }
      const contact = queue.shift()!;
      notBefore = now() + Math.ceil(1000 / rate);
      const call: Promise<void> = client.addTag(contact, tagId).then(
        () => { results.push({ contact_id: contact, ok: true }); },
        (error: unknown) => {
          const e = error instanceof ManyChatTagError ? error : new ManyChatTagError(0, 'unknown', 'Unexpected error.', true);
          if (e.code === 'rate_limited') {
            queue.unshift(contact); // not this contact's fault: try it again after the pause
            rate = Math.max(1, Math.floor(rate / 2));
            notBefore = Math.max(notBefore, now() + (e.retryAfterMs ?? opts.backoffMs ?? 5000));
            return;
          }
          if (e.code === 'unauthorized') stop = e.message;
          results.push({ contact_id: contact, ok: false, retry: e.retry, error: e.message });
        }).finally(() => { inFlight.delete(call); });
      inFlight.add(call);
    }
    await Promise.all(inFlight);
    for (const contact of queue) results.push({ contact_id: contact, ok: false, retry: true, error: 'Not attempted yet (time budget).' });
    progress = await store.finish(b.id, results, stop);
    if (progress.remaining === 0) break;
  }
  return progress ?? await store.finish(b.id, [], stop);
}
