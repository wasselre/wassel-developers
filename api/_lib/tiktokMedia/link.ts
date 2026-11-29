// Signed TikTok media links (TT-D2; src/lib/isolation/tiktokMedia.ts, docs/app-review/tiktok.md "Video address").
//
//   address    <APP_ORIGIN>/api/tiktok-media/<file id>.<expiry>.<signature>
//   key        HMAC-SHA256(APP_CONNECT_STATE_SECRET, "wassel/tiktok-media/v1")
//   signature  base64url HMAC-SHA256(key, JSON [project ref, file id, expiry, bucket, path, type, size, etag])
//   lifetime   90 minutes: TikTok gives a download one hour (docs/marketing/platforms/tiktok.md §2.6), plus a margin
//
// The signature covers the exact approved file: if the file's row changes (another object, type, size or
// version) or the link reaches another company's deployment, it no longer matches and opens nothing.
// The derived key keeps these links apart from the Connect state tokens signed with the same secret, and
// every deployment that can post to TikTok already has that secret (TikTok Connect needs it).

import { isProjectRef } from '../../../src/lib/isolation/deployment.js';
import { TIKTOK_MEDIA_ROUTE } from '../../../src/lib/isolation/tiktokMedia.js';

export const TIKTOK_MEDIA_KEY_LABEL = 'wassel/tiktok-media/v1';
export const TIKTOK_MEDIA_LIFETIME_SECONDS = 5400;
/** The video types TikTok's Direct Post takes; the route serves nothing else. */
export const TIKTOK_VIDEO_TYPES: readonly string[] = ['video/mp4', 'video/quicktime', 'video/webm'];

/** The approved file a link opens: the publishing snapshot, checked against its files row. */
export interface TikTokMediaFile {
  fileId: string;
  bucket: string;
  path: string;
  mimeType: string;
  sizeBytes: number | string;
  etag: string | null;
}

export interface TikTokMediaToken {
  fileId: string;
  expiresAt: number;
  signature: string;
}

type Environment = Record<string, string | undefined>;

/** Why a link could not be made, for the server log; the publisher reads one plain sentence. */
export class TikTokMediaLinkError extends Error {
  constructor(readonly reason: 'no_origin' | 'no_project' | 'no_secret' | 'not_video' | 'bad_file') {
    super(`TikTok media link not made: ${reason}`);
    this.name = 'TikTokMediaLinkError';
  }
}

const encoder = new TextEncoder();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TOKEN = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.([0-9]{10})\.([A-Za-z0-9_-]{43})$/;

function base64url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function hmac(key: Uint8Array, message: string): Promise<Uint8Array> {
  const imported = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', imported, encoder.encode(message)));
}

function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let index = 0; index < a.length; index += 1) difference |= a.charCodeAt(index) ^ b.charCodeAt(index);
  return difference === 0;
}

/** The key for these links only, derived from the Connect secret. */
export function tiktokMediaKey(secret: string): Promise<Uint8Array> {
  if (!secret) throw new TikTokMediaLinkError('no_secret');
  return hmac(encoder.encode(secret), TIKTOK_MEDIA_KEY_LABEL);
}

/** What the signature covers, in one unambiguous string. */
function signedText(projectRef: string, expiresAt: number, file: TikTokMediaFile): string {
  return JSON.stringify([projectRef, file.fileId, expiresAt, file.bucket, file.path, file.mimeType, String(Number(file.sizeBytes)), file.etag ?? '']);
}

export async function signTikTokMedia(secret: string, projectRef: string, expiresAt: number, file: TikTokMediaFile): Promise<string> {
  return base64url(await hmac(await tiktokMediaKey(secret), signedText(projectRef, expiresAt, file)));
}

/**
 * The address TikTok downloads one approved video from, under this deployment's own origin.
 * Throws TikTokMediaLinkError when the deployment cannot make one; nothing is sent to TikTok then.
 */
export async function tiktokMediaUrl(
  file: TikTokMediaFile,
  options: { env?: Environment; nowSeconds?: number } = {},
): Promise<string> {
  const env = options.env ?? process.env;
  const origin = httpsOrigin(env.APP_ORIGIN);
  if (!origin) throw new TikTokMediaLinkError('no_origin');
  const projectRef = tiktokMediaProject(env);
  if (!projectRef) throw new TikTokMediaLinkError('no_project');
  const secret = env.APP_CONNECT_STATE_SECRET ?? '';
  if (!secret) throw new TikTokMediaLinkError('no_secret');
  if (!TIKTOK_VIDEO_TYPES.includes(file.mimeType)) throw new TikTokMediaLinkError('not_video');
  if (!UUID.test(file.fileId) || !file.bucket || !file.path || !Number.isFinite(Number(file.sizeBytes))) throw new TikTokMediaLinkError('bad_file');
  const expiresAt = (options.nowSeconds ?? Math.floor(Date.now() / 1000)) + TIKTOK_MEDIA_LIFETIME_SECONDS;
  const signature = await signTikTokMedia(secret, projectRef, expiresAt, file);
  return `${origin}${TIKTOK_MEDIA_ROUTE}/${file.fileId}.${expiresAt}.${signature}`;
}

/** APP_ORIGIN as an https origin with nothing after it (TikTok downloads over HTTPS only); null otherwise. */
export function httpsOrigin(value: string | undefined): string | null {
  try {
    const url = new URL(value?.trim() ?? '');
    return url.protocol === 'https:' && !url.port && !url.username && !url.password && ['', '/'].includes(url.pathname) && !url.search && !url.hash ? url.origin : null;
  } catch {
    return null; // Unset or malformed: no origin.
  }
}

/** The project ref a link is bound to: APP_PROJECT_REF, as deploymentProjectRef reads it on the server. */
export function tiktokMediaProject(env: Environment): string | null {
  const ref = env.APP_PROJECT_REF?.trim();
  return isProjectRef(ref) ? ref : null;
}

/** The three parts of a link's last path segment, or null for anything else. */
export function parseTikTokMediaToken(name: string): TikTokMediaToken | null {
  const match = TOKEN.exec(name);
  if (!match) return null;
  const expiresAt = Number(match[2]);
  return Number.isSafeInteger(expiresAt) ? { fileId: match[1]!, expiresAt, signature: match[3]! } : null;
}

/** True when the link's signature matches this file, on this deployment, at its stated expiry. */
export async function tiktokMediaSignatureMatches(secret: string, projectRef: string, token: TikTokMediaToken, file: TikTokMediaFile): Promise<boolean> {
  if (!secret || !projectRef || token.fileId !== file.fileId) return false;
  return sameText(await signTikTokMedia(secret, projectRef, token.expiresAt, file), token.signature);
}
