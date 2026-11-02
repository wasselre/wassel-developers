/**
 * Files for people with no account: the broker portal and tracked links (docs/sales/broker-portal.md).
 *
 * A page never holds a storage address. It holds an address on our own endpoint
 * (`fileAddress`); each open asks the database again (the endpoint's own `file` action)
 * and, when the file may still leave, is sent to a storage address that lives one minute
 * (`openStoredFile`). So a withdrawn link, an ended mandate, a removed approval or an
 * archived file opens nothing more from the next tap, while the page's own addresses never
 * go stale. The redirect itself is never cached.
 */
import type { SupabaseClient } from '@supabase/supabase-js';

export type FileVariant = 'thumb' | 'cover' | 'full' | 'download';
export type PublicFileRoute = '/api/broker-portal' | '/api/tracked-link';

const OPEN_SECONDS = 60;
const TRANSFORMS = {
  thumb: { width: 640, height: 640, resize: 'contain', quality: 70 },
  cover: { width: 1200, height: 800, resize: 'cover', quality: 72 },
} as const;

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function variantOf(value: string | null | undefined): FileVariant {
  return value === 'thumb' || value === 'cover' || value === 'download' ? value : 'full';
}

/** The page's address for one file on this route. */
export function fileAddress(route: PublicFileRoute, token: string, fileId: string, variant: FileVariant): string {
  return `${route}?${new URLSearchParams({ t: token, f: fileId, v: variant })}`;
}

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

/** SHA-256 in lowercase hex, the form the database keeps portal links in. */
export async function sha256Hex(text: string): Promise<string> {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))));
}

export interface StoredFile {
  bucket: string;
  path: string;
  name?: string | null;
  kind?: string | null;
}

/** The name a download saves under: the file's own name, with the stored file's extension. */
export function downloadName(file: StoredFile): string {
  const name = (file.name ?? '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').trim() || 'file';
  const dot = file.path.lastIndexOf('.');
  const ext = dot > file.path.lastIndexOf('/') ? file.path.slice(dot + 1).toLowerCase() : '';
  return ext && !name.toLowerCase().endsWith(`.${ext}`) ? `${name}.${ext}` : name;
}

/** The answer when a file does not open: the same for every reason. */
export function fileNotAvailable(): Response {
  return new Response('Not available', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
}

/** Sends the browser to a fresh one-minute storage address for a file the database has just allowed. */
export async function openStoredFile(storage: Pick<SupabaseClient, 'storage'>['storage'], file: StoredFile, variant: FileVariant): Promise<Response> {
  const transform = file.kind === 'image' && (variant === 'thumb' || variant === 'cover') ? TRANSFORMS[variant] : null;
  const options = variant === 'download' ? { download: downloadName(file) } : transform ? { transform } : undefined;
  const { data, error } = await storage.from(file.bucket).createSignedUrl(file.path, OPEN_SECONDS, options);
  if (error || !data?.signedUrl) {
    console.error('[public-files] could not make the storage address:', error?.message ?? 'no address');
    return new Response('Temporarily unavailable', { status: 502, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
  }
  return new Response(null, { status: 302, headers: { Location: data.signedUrl, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
}
