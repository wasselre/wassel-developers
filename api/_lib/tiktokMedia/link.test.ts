import { describe, expect, it } from 'vitest';
import { isTikTokMediaUrl } from '../../../src/lib/isolation/tiktokMedia';
import {
  parseTikTokMediaToken, signTikTokMedia, tiktokMediaSignatureMatches, tiktokMediaUrl,
  TIKTOK_MEDIA_LIFETIME_SECONDS, TikTokMediaLinkError, type TikTokMediaFile,
} from './link';

const NOW = 1_795_000_000;
const env = { APP_ORIGIN: 'https://app.invalid', APP_PROJECT_REF: 'faketestproject00000', APP_CONNECT_STATE_SECRET: 'synthetic-connect-secret' };
const file: TikTokMediaFile = {
  fileId: '00000000-0000-4000-8000-000000000008', bucket: 'test', path: 'approved/video.mp4',
  mimeType: 'video/mp4', sizeBytes: 1_048_576, etag: '"etag-1"',
};

async function link(overrides: Partial<TikTokMediaFile> = {}, environment: Record<string, string | undefined> = env) {
  return tiktokMediaUrl({ ...file, ...overrides }, { env: environment, nowSeconds: NOW });
}

function tokenOf(url: string) {
  return parseTikTokMediaToken(new URL(url).pathname.split('/').pop()!)!;
}

describe('TikTok media links (TT-D2)', () => {
  it('puts one approved video under the deployment\'s own /api/tiktok-media/ for TikTok\'s hour plus a margin', async () => {
    const url = await link();
    expect(url).toMatch(/^https:\/\/app\.invalid\/api\/tiktok-media\/00000000-0000-4000-8000-000000000008\.\d{10}\.[A-Za-z0-9_-]{43}$/);
    expect(isTikTokMediaUrl(url, env.APP_ORIGIN)).toBe(true);
    expect(tokenOf(url)).toMatchObject({ fileId: file.fileId, expiresAt: NOW + TIKTOK_MEDIA_LIFETIME_SECONDS });
    // TikTok gives a pull one hour (docs/marketing/platforms/tiktok.md §2.6); the link outlives it.
    expect(TIKTOK_MEDIA_LIFETIME_SECONDS).toBe(5400);
    // The address names no bucket, path or storage host.
    expect(url).not.toContain('approved');
    expect(url).not.toContain('supabase');
    expect(await link()).toBe(url);
  });

  it('matches only the exact file, deployment and expiry it was made for', async () => {
    const token = tokenOf(await link());
    const secret = env.APP_CONNECT_STATE_SECRET;
    expect(await tiktokMediaSignatureMatches(secret, env.APP_PROJECT_REF, token, file)).toBe(true);
    for (const changed of [
      { bucket: 'other' }, { path: 'approved/other.mp4' }, { mimeType: 'video/webm' },
      { sizeBytes: 1_048_577 }, { etag: '"etag-2"' }, { etag: null },
    ] satisfies Partial<TikTokMediaFile>[]) {
      expect(await tiktokMediaSignatureMatches(secret, env.APP_PROJECT_REF, token, { ...file, ...changed })).toBe(false);
    }
    expect(await tiktokMediaSignatureMatches(secret, 'otherprojectref00001', token, file)).toBe(false);
    expect(await tiktokMediaSignatureMatches('another-secret', env.APP_PROJECT_REF, token, file)).toBe(false);
    expect(await tiktokMediaSignatureMatches(secret, env.APP_PROJECT_REF, { ...token, expiresAt: token.expiresAt + 1 }, file)).toBe(false);
    expect(await tiktokMediaSignatureMatches(secret, env.APP_PROJECT_REF, { ...token, fileId: '00000000-0000-4000-8000-000000000009' }, file)).toBe(false);
    expect(await tiktokMediaSignatureMatches('', env.APP_PROJECT_REF, token, file)).toBe(false);
  });

  it('reads a size given as text, as the files row returns a bigint', async () => {
    const token = tokenOf(await link());
    expect(await tiktokMediaSignatureMatches(env.APP_CONNECT_STATE_SECRET, env.APP_PROJECT_REF, token, { ...file, sizeBytes: '1048576' })).toBe(true);
  });

  it('signs with a key of its own, not the Connect secret itself', async () => {
    const signature = await signTikTokMedia(env.APP_CONNECT_STATE_SECRET, env.APP_PROJECT_REF, NOW, file);
    const raw = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.APP_CONNECT_STATE_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const text = JSON.stringify([env.APP_PROJECT_REF, file.fileId, NOW, file.bucket, file.path, file.mimeType, String(file.sizeBytes), file.etag]);
    const direct = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign('HMAC', raw, new TextEncoder().encode(text))))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    expect(signature).toHaveLength(43);
    expect(signature).not.toBe(direct);
  });

  it.each([
    ['no_origin', { ...env, APP_ORIGIN: undefined }],
    ['no_origin', { ...env, APP_ORIGIN: 'http://app.invalid' }],
    ['no_origin', { ...env, APP_ORIGIN: 'https://app.invalid/path' }],
    ['no_project', { ...env, APP_PROJECT_REF: undefined }],
    ['no_project', { ...env, APP_PROJECT_REF: 'not-a-ref' }],
    ['no_secret', { ...env, APP_CONNECT_STATE_SECRET: '' }],
  ])('makes no link without what it needs (%s)', async (reason, environment) => {
    await expect(link({}, environment)).rejects.toMatchObject({ name: 'TikTokMediaLinkError', reason });
  });

  it('makes links for TikTok\'s video types only, and for a real file id', async () => {
    for (const mimeType of ['video/mp4', 'video/quicktime', 'video/webm']) await expect(link({ mimeType })).resolves.toContain('/api/tiktok-media/');
    for (const mimeType of ['image/jpeg', 'text/html', 'application/pdf', '']) await expect(link({ mimeType })).rejects.toMatchObject({ reason: 'not_video' });
    await expect(link({ fileId: 'approved.mp4' })).rejects.toBeInstanceOf(TikTokMediaLinkError);
    await expect(link({ path: '' })).rejects.toMatchObject({ reason: 'bad_file' });
  });

  it('reads only its own name shape', () => {
    const signature = 'A'.repeat(43);
    expect(parseTikTokMediaToken(`00000000-0000-4000-8000-000000000008.1795003600.${signature}`)).toEqual({ fileId: '00000000-0000-4000-8000-000000000008', expiresAt: 1795003600, signature });
    for (const name of [
      'tiktokAbc123.txt', `00000000-0000-4000-8000-000000000008.1795003600.${signature}.mp4`,
      `00000000-0000-4000-8000-000000000008.179500360.${signature}`, `00000000-0000-4000-8000-000000000008.1795003600.${'A'.repeat(42)}`,
      `00000000-0000-4000-8000-00000000000Z.1795003600.${signature}`, `../00000000-0000-4000-8000-000000000008.1795003600.${signature}`, '',
    ]) expect(parseTikTokMediaToken(name)).toBeNull();
  });
});
