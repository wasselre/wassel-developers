import { request } from 'node:https';
import { instagramBinding as binding } from '../../../src/lib/isolation/instagramConfig.js';

export const INSTAGRAM = binding.accounts.instagram;
export class ProviderError extends Error {
  constructor(readonly status: number) { super(`Instagram provider request failed (${status || 'network'}).`); }
}
export interface ProviderPost {
  id: string; teamId: string; organizationId: string; referenceKey: string;
  status: string; postedDate?: string | null; postDate?: string;
  externalData?: Record<string, Record<string, unknown>> | null;
  socialAccounts: { socialAccountId: string; socialAccount?: { externalId: string } }[];
}
export interface Team {
  id: string; organizationId: string;
  socialAccounts: { id: string; type: string; externalId: string; username: string; deletedAt?: string | null; deleteOn?: string | null }[];
}
/** No browser-supplied URL, team or account. Native HTTPS is confined to this provider.
 * Legacy/global fetch remains isolated; this does not activate inherited integrations. */
export async function providerRequest<T>(method: 'GET'|'POST'|'DELETE', path: string, body?: unknown): Promise<T> {
  const key = process.env.BUNDLE_SOCIAL_API_KEY?.trim();
  if (!key || process.env.BUNDLE_SOCIAL_TEAM_ID?.trim() !== binding.teamId) throw new Error('Instagram provider settings are missing or do not match Alkhoyool.');
  const allowed = (method === 'GET' && path === `/team/${binding.teamId}`)
    || (method === 'POST' && ['/post/','/upload/from-url'].includes(path))
    || (method === 'GET' && /^\/post\/reference-key\/alkhoyool-ig-[a-f0-9-]{36}$/.test(path))
    || (['GET','DELETE'].includes(method) && /^\/post\/[a-f0-9-]{36}$/.test(path));
  if (!allowed) throw new Error('Instagram provider route is outside the reviewed capability.');
  return new Promise((resolve, reject) => {
    const bytes = body === undefined ? undefined : JSON.stringify(body);
    const req = request({ hostname: 'api.bundle.social', port: 443, path: `/api/v1${path}`, method,
      headers: { 'x-api-key': key, ...(bytes ? {'Content-Type':'application/json','Content-Length':Buffer.byteLength(bytes)} : {}) },
    }, res => {
      const chunks: Buffer[] = []; let size = 0;
      res.on('data', chunk => { size += chunk.length; if (size > 2_000_000) req.destroy(new ProviderError(0)); else chunks.push(chunk); });
      res.on('end', () => {
        if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) return reject(new ProviderError(res.statusCode ?? 0));
        try { resolve((chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : null) as T); }
        catch { reject(new ProviderError(0)); }
      });
      res.on('error', () => reject(new ProviderError(0)));
    });
    // Do not follow redirects or expose provider response bodies (may contain private URLs).
    req.setTimeout(75_000, () => req.destroy(new ProviderError(0)));
    req.on('error', () => reject(new ProviderError(0)));
    req.end(bytes);
  });
}
export function verifyTeam(team: Team): boolean {
  if (team.id !== binding.teamId || team.organizationId !== binding.organizationId) throw new Error('Instagram team does not match Alkhoyool.');
  const accounts = team.socialAccounts.filter(a => a.type === 'INSTAGRAM' && !a.deletedAt && !a.deleteOn);
  return accounts.length === 1 && accounts[0]?.id === INSTAGRAM.bundleAccountId && accounts[0]?.externalId === INSTAGRAM.externalId && accounts[0]?.username === INSTAGRAM.handle;
}
export function verifyPost(post: ProviderPost, referenceKey: string): void {
  if (post.teamId !== binding.teamId || post.organizationId !== binding.organizationId || post.referenceKey !== referenceKey
    || post.socialAccounts?.length !== 1 || post.socialAccounts[0]?.socialAccountId !== INSTAGRAM.bundleAccountId
    || (post.socialAccounts[0]?.socialAccount && post.socialAccounts[0].socialAccount.externalId !== INSTAGRAM.externalId)) {
    throw new Error('Instagram post does not match the approved Alkhoyool destination.');
  }
}
export const getTeam = () => providerRequest<Team>('GET', `/team/${binding.teamId}`);
export async function findPost(referenceKey: string): Promise<ProviderPost | null> {
  try { const post = await providerRequest<ProviderPost>('GET', `/post/reference-key/${referenceKey}`); verifyPost(post, referenceKey); return post; }
  catch (e) { if (e instanceof ProviderError && e.status === 404) return null; throw e; }
}
export async function getPost(id: string, referenceKey: string): Promise<ProviderPost> {
  const post = await providerRequest<ProviderPost>('GET', `/post/${id}`); verifyPost(post, referenceKey); return post;
}
export async function upload(url: string): Promise<string> {
  const parsed = new URL(url);
  if (parsed.origin !== `https://${binding.supabaseProjectRef}.supabase.co` || !parsed.pathname.startsWith('/storage/v1/')) throw new Error('Only approved Alkhoyool storage may be uploaded.');
  const file = await providerRequest<{ id: string; teamId: string; organizationId: string }>('POST','/upload/from-url',{teamId:binding.teamId,url});
  if (file.teamId !== binding.teamId || file.organizationId !== binding.organizationId || !file.id) throw new Error('Uploaded media is outside the Alkhoyool team.');
  return file.id;
}
export async function create(referenceKey: string, postDate: string, data: Record<string,unknown>): Promise<ProviderPost> {
  if (Object.keys(data).join() !== 'INSTAGRAM') throw new Error('Only Instagram publishing is enabled.');
  const post = await providerRequest<ProviderPost>('POST','/post/',{teamId:binding.teamId,title:'Alkhoyool approved creative',referenceKey,postDate,status:'SCHEDULED',socialAccountTypes:['INSTAGRAM'],data});
  verifyPost(post, referenceKey); return post;
}
export const remove = (id: string) => providerRequest('DELETE',`/post/${id}`);
