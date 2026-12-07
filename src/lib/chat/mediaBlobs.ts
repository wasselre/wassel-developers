/**
 * Chat bubble media, fetched through the authenticated proxy and kept as
 * blob: URLs for the rest of the page's life. Download URLs never leave the
 * server; <img src> would bypass the auth header.
 *
 * Images, video and audio download as soon as their bubble renders. A
 * document waits for a tap: a project brochure is about 5 MB and takes 4.2 s
 * in the owner's Chrome even with the media route in Mumbai (2026-10-16), and
 * a rep's line holds about 30 of them, so opening a conversation must not
 * pull every one.
 */

import { fetchFileBlob, HaberchatClientError } from '@/lib/haberchat/client';
import { isLegacyHaberchatRef } from '@/lib/chat/legacyMedia';
import { deviceIdString } from '@/lib/haberchat/normalize';

export type MediaState = {
  url: string | null;
  /** `idle`: a document nobody has tapped yet; nothing has been requested. */
  status: 'idle' | 'loading' | 'ready' | 'error' | 'unavailable';
  error: string | null;
};

/**
 * key = fileId|deviceId, value = blob: URL. Avoids re-fetching when the user
 * scrolls the same message back into view or reopens the conversation.
 * deviceId matters because the same id can resolve to different content (or
 * not resolve at all) across namespaces. Blob URLs are never revoked — other
 * bubbles may still be using them; the bytes stay alive until the page unloads.
 */
/**
 * The line a bubble's file is fetched through: the message's own line first,
 * then the chat record's. One contact can write on several lines while the
 * record keeps the first line it met, and the server serves a file only
 * through the line its message came in on (api/_lib/whatsappChatAccess.ts).
 */
export function mediaLine(messageDevice: unknown, recordDevice: unknown): string | undefined {
  return deviceIdString(messageDevice) ?? deviceIdString(recordDevice) ?? undefined;
}

const mediaCache = new Map<string, string>();
/**
 * Files the gateway answered 404 / 410 for — gone for good (WhatsApp drops old
 * media). Remembered for the session so a voice note or video that no longer
 * exists is not downloaded again on every re-render and every visit: measured
 * 2026-10-05 on a phone, five dead files in one thread were requested up to
 * 25 times each. Only 404/410 — a 5xx or a network drop is retried next time.
 */
const goneMedia = new Set<string>();
/** Downloads in flight: a second tap, or a bubble that remounts, joins the first. */
const pendingMedia = new Map<string, Promise<MediaState>>();

function mediaKey(fileId: string, deviceId: string | undefined): string {
  return `${fileId}|${deviceId ?? ''}`;
}

/**
 * What a bubble shows before any request: a cached file is `ready`, a file
 * known to be gone is `unavailable`, and anything else is `loading` — or
 * `idle` when `onDemand`, the document case that waits for a tap.
 */
export function initialMediaState(fileId: string | null, deviceId: string | undefined, onDemand: boolean): MediaState {
  if (!fileId) return { url: null, status: 'error', error: 'missing file id' };
  // A Haberchat-era attachment is gone for good (see legacyMedia.ts). Say so
  // straight away rather than spending a request per bubble to be told 403 —
  // one thread alone holds 34 of these.
  if (isLegacyHaberchatRef(fileId)) return { url: null, status: 'unavailable', error: null };
  const key = mediaKey(fileId, deviceId);
  if (goneMedia.has(key)) return { url: null, status: 'unavailable', error: null };
  const cached = mediaCache.get(key);
  if (cached) return { url: cached, status: 'ready', error: null };
  return { url: null, status: onDemand ? 'idle' : 'loading', error: null };
}

/**
 * Download a file once. A cached or gone file answers without a request, and
 * a call while the same file is downloading shares that download. Only a
 * failed download (5xx, network) is fetched again by the next call.
 *
 * chatWid (the bubble's conversation) travels as the X-Chat-Wid header so the
 * server checks access in one database round trip (see fetchFileBlob).
 */
export function loadMedia(fileId: string, deviceId: string | undefined, chatWid: string | undefined): Promise<MediaState> {
  const known = initialMediaState(fileId, deviceId, true);
  if (known.status !== 'idle') return Promise.resolve(known);
  const key = mediaKey(fileId, deviceId);
  const pending = pendingMedia.get(key);
  if (pending) return pending;
  const download = fetchIntoCache(key, fileId, deviceId, chatWid);
  pendingMedia.set(key, download);
  void download.then(() => {
    if (pendingMedia.get(key) === download) pendingMedia.delete(key);
  });
  return download;
}

async function fetchIntoCache(key: string, fileId: string, deviceId: string | undefined, chatWid: string | undefined): Promise<MediaState> {
  try {
    const blob = await fetchFileBlob(fileId, deviceId, chatWid);
    const url = URL.createObjectURL(blob);
    mediaCache.set(key, url);
    return { url, status: 'ready', error: null };
  } catch (err) {
    if (err instanceof HaberchatClientError && (err.status === 404 || err.status === 410)) {
      goneMedia.add(key);
      return { url: null, status: 'unavailable', error: null };
    }
    return { url: null, status: 'error', error: err instanceof Error ? err.message : String(err) };
  }
}
