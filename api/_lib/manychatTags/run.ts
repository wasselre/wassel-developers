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
 * budget runs out. At most `perSecond` calls start each second, a few in
 * flight. A 429 or an unauthorized key stops the run; the rest stays pending
 * for the next press.
 */
export async function runTagging(client: ManyChatTagsClient, store: TagRunStore, b: Broadcast,
  opts: { perSecond: number; budgetMs: number; now?: () => number }): Promise<Progress> {
  const now = opts.now ?? Date.now;
  const deadline = now() + opts.budgetMs;
  const tagId = await ensureTag(client, store, b);
  const gap = Math.ceil(1000 / Math.max(1, Math.min(opts.perSecond, 10)));
  const batchSize = Math.max(1, Math.min(200, Math.floor(opts.perSecond * 10)));
  let progress: Progress | null = null;
  let stop: string | null = null;
  while (!stop && now() < deadline - 3000) {
    const contacts = await store.claim(b.id, batchSize);
    if (!contacts.length) break;
    const results: TagResult[] = [];
    const inFlight: Promise<void>[] = [];
    for (const contact of contacts) {
      if (stop || now() > deadline - 1500) { results.push({ contact_id: contact, ok: false, retry: true, error: 'Not attempted (time budget).' }); continue; }
      inFlight.push(client.addTag(contact, tagId).then(
        () => { results.push({ contact_id: contact, ok: true }); },
        (error: unknown) => {
          const e = error instanceof ManyChatTagError ? error : new ManyChatTagError(0, 'unknown', 'Unexpected error.', true);
          if (e.code === 'rate_limited' || e.code === 'unauthorized') stop = e.message;
          results.push({ contact_id: contact, ok: false, retry: e.retry, error: e.message });
        }));
      await sleep(gap);
    }
    await Promise.all(inFlight);
    progress = await store.finish(b.id, results, stop);
    if (progress.remaining === 0) break;
  }
  return progress ?? await store.finish(b.id, [], stop);
}
