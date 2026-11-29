/**
 * File names and sizes for WhatsApp documents.
 *
 * WhatsApp shows a document under the name the sender gave it, and a document
 * sent without one arrives as "Untitled" — WhatsApp's placeholder, not a name.
 * That is how clients received every project brochure and price list sent
 * from the app until 2026-10-18: the send passed WAHA a signed URL and no
 * name (activity_log, 2026-10-14: fileName "Untitled", fileLength 5205732 for
 * the 5.2 MB brochure). The bubble then had nothing to show but the storage
 * ref, `wf_<session>/<message>.pdf`.
 */
import type { WahaMessageRaw } from './whatsappGateway.js';

const PLACEHOLDER = /^untitled(\.[a-z0-9]{1,5})?$/i;

/** Extensions for the document types reps send, keyed by MIME type. */
const DOCUMENT_EXTENSION: Record<string, string> = {
  'application/pdf': 'pdf',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.ms-powerpoint': 'ppt',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'application/zip': 'zip',
  'text/plain': 'txt',
  'text/csv': 'csv',
};

/** A name worth showing: no control characters or path separators, and never the placeholder. */
function cleanName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const name = value.replace(/[\u0000-\u001f\u007f]/g, '').replace(/[\\/]/g, '_').trim().slice(0, 200);
  return name && !PLACEHOLDER.test(name) ? name : null;
}

/**
 * The name a file goes out under, so the client's WhatsApp shows it: the
 * file's own name, with its type's extension added when the name lacks it (a
 * project file's title usually does). Undefined when there is no usable name.
 */
export function outgoingFileName(name: string | null | undefined, mime: string | null | undefined): string | undefined {
  const clean = cleanName(name);
  if (!clean) return undefined;
  const ext = mime ? DOCUMENT_EXTENSION[mime] : undefined;
  return ext && !clean.toLowerCase().endsWith(`.${ext}`) ? `${clean}.${ext}` : clean;
}

export type OutgoingMediaKind = 'image' | 'video' | 'audio' | 'document';

/** The picture, video and audio types an official line sends as themselves, by extension; the same
 *  rules as `cloudMediaKind` (`whatsappCloud/send.ts`), which chooses the type Meta is sent. */
const OUTGOING_MEDIA: Record<string, { kind: Exclude<OutgoingMediaKind, 'document'>; mime: string }> = {
  jpg: { kind: 'image', mime: 'image/jpeg' },
  jpeg: { kind: 'image', mime: 'image/jpeg' },
  png: { kind: 'image', mime: 'image/png' },
  mp4: { kind: 'video', mime: 'video/mp4' },
  '3gp': { kind: 'video', mime: 'video/3gpp' },
  aac: { kind: 'audio', mime: 'audio/aac' },
  amr: { kind: 'audio', mime: 'audio/amr' },
  mp3: { kind: 'audio', mime: 'audio/mpeg' },
  m4a: { kind: 'audio', mime: 'audio/mp4' },
  ogg: { kind: 'audio', mime: 'audio/ogg' },
  opus: { kind: 'audio', mime: 'audio/ogg' },
};

const DOCUMENT_MIME: Record<string, string> = Object.fromEntries(
  Object.entries(DOCUMENT_EXTENSION).map(([mime, ext]) => [ext, mime]),
);

/** The lower-case extension of a stored file's ref or a file name, without any query or fragment. */
function extensionOf(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const last = (value.split(/[?#]/)[0] ?? '').split('/').pop() ?? '';
  const dot = last.lastIndexOf('.');
  return dot > 0 && dot < last.length - 1 ? last.slice(dot + 1).toLowerCase() : null;
}

/**
 * What an outgoing file message is, for the chat's own record: a picture, video or audio note
 * when its stored ref or its name has one of those extensions (pictures first, as Meta is sent),
 * otherwise a document. An official line gets no echo of its own sends to correct the row later,
 * so a picture recorded as a document stays a file card in the chat (TEST, 29 Nov).
 */
export function outgoingMedia(ref: string | null | undefined, name?: string | null): { kind: OutgoingMediaKind; mime: string | null } {
  const found = [extensionOf(ref), extensionOf(name)].map((ext) => (ext ? OUTGOING_MEDIA[ext] : undefined));
  for (const kind of ['image', 'video', 'audio'] as const) {
    const match = found.find((type) => type?.kind === kind);
    if (match) return { kind, mime: match.mime };
  }
  const ext = extensionOf(ref) ?? extensionOf(name);
  return { kind: 'document', mime: (ext && DOCUMENT_MIME[ext]) || null };
}

/**
 * What WhatsApp itself records about a media message's file: its name
 * (documents only) and its size in bytes.
 *
 * GOWS nests the decoded message under `_data.Message`: `documentMessage`,
 * or `documentWithCaptionMessage.message.documentMessage` once it carries a
 * caption, `imageMessage`, `videoMessage`, `audioMessage` — each with
 * `fileLength`, and documents with `fileName`. WAHA repeats the name as
 * `media.filename`.
 */
export function wahaMediaFacts(p: Pick<WahaMessageRaw, 'media' | '_data'>): { fileName: string | null; fileSize: number | null } {
  const part = mediaPart(p._data?.Message ?? null, 0);
  return {
    fileName: cleanName(part?.fileName) ?? cleanName(p.media?.filename),
    fileSize: byteCount(part?.fileLength),
  };
}

/** The `<kind>Message` part that carries the file, looking through the
 *  `message` wrappers WhatsApp adds (document with caption, ephemeral, view
 *  once). A quoted message sits under `contextInfo` and is never reached. */
function mediaPart(message: Record<string, unknown> | null, depth: number): Record<string, unknown> | null {
  if (!message || depth > 3) return null;
  for (const [key, value] of Object.entries(message)) {
    if (!key.endsWith('Message') || !value || typeof value !== 'object') continue;
    const part = value as Record<string, unknown>;
    if ('fileLength' in part || 'fileName' in part) return part;
    if (part.message && typeof part.message === 'object') {
      const inner = mediaPart(part.message as Record<string, unknown>, depth + 1);
      if (inner) return inner;
    }
  }
  return null;
}

/** `fileLength` arrives as a number, a digit string, or a protobuf Long
 *  `{ low, high }`. chat_messages.media_size is an integer column. */
function byteCount(value: unknown): number | null {
  let n: number | null = null;
  if (typeof value === 'number') n = value;
  else if (typeof value === 'string' && /^\d{1,15}$/.test(value)) n = Number(value);
  else if (value && typeof value === 'object' && typeof (value as { low?: unknown }).low === 'number') {
    const { low, high } = value as { low: number; high?: unknown };
    n = (low >>> 0) + (typeof high === 'number' ? high : 0) * 2 ** 32;
  }
  return n !== null && Number.isSafeInteger(n) && n > 0 && n <= 2_147_483_647 ? n : null;
}
