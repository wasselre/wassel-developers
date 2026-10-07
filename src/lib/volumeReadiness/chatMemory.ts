import type { ChatMessage } from '@/types';

export const INACTIVE_THREAD_LIMIT = 30;
export const INACTIVE_MESSAGE_LIMIT = 50;

/** Visited-thread LRU. Unopened conversations must never enter this cache
 * merely because a global websocket received one of their messages. Active
 * history and pending sends stay intact; closing the view releases history
 * back to a recent-page cache. Older messages remain in the database. */
export function createThreadMemory() {
  const visited = new Map<string, true>();
  return {
    touch(wid: string) { visited.delete(wid); visited.set(wid, true); },
    prune(threads: Record<string, ChatMessage[]>, active: ReadonlySet<string>) {
      const pinned = new Set(active);
      for (const [wid, messages] of Object.entries(threads)) {
        if (messages.some(m => m.pending || m.id.startsWith('pending:'))) pinned.add(wid);
      }
      const recent = [...visited.keys()].filter(wid => !pinned.has(wid) && threads[wid]);
      const keep = new Set(recent.slice(-INACTIVE_THREAD_LIMIT));
      let out = threads;
      for (const [wid, messages] of Object.entries(threads)) {
        if (pinned.has(wid)) continue;
        if (!keep.has(wid)) {
          if (out === threads) out = { ...threads };
          delete out[wid];
          visited.delete(wid);
        } else if (messages.length > INACTIVE_MESSAGE_LIMIT) {
          if (out === threads) out = { ...threads };
          out[wid] = messages.slice(-INACTIVE_MESSAGE_LIMIT);
        }
      }
      return out;
    },
  };
}

/** A bounded dedup window shared by global and thread subscriptions. Equal
 * payloads are skipped, while ack changes, edits, revocations and reactions
 * to the same id still reach the renderer. No full message bodies are retained
 * for unopened conversations beyond this small recent-event window. */
export function createChatEventWindow(limit = 2048) {
  const seen = new Map<string, string>();
  let chars = 0;
  return (id: string, fingerprint: string) => {
    const known = seen.has(id);
    if (seen.get(id) === fingerprint) return { duplicate: true, known };
    chars -= seen.get(id)?.length ?? 0;
    seen.delete(id);
    seen.set(id, fingerprint);
    chars += fingerprint.length;
    while (seen.size > limit || chars > 512 * 1024) {
      const oldest = seen.keys().next().value!;
      chars -= seen.get(oldest)!.length;
      seen.delete(oldest);
    }
    return { duplicate: false, known };
  };
}
