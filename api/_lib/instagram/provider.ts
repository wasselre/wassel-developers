import { request } from 'node:https';
import { instagramAccount as account } from '../../../src/lib/isolation/deployment.js';
import { assertProjectUrl } from '../../../src/lib/isolation/policy.js';

export class ProviderError extends Error {
  constructor(readonly status: number) { super(`Publishing provider request failed (${status || 'network'}).`); }
}
/**
 * The platforms one bundle.social team can publish to (the bridge). Each is used only when
 * config/social-adapters.json selects "bundle" for it. YouTube and websites stay manual.
 * Type names: docs/marketing/providers/bundle-social.md (bundle calls X "TWITTER").
 */
export const SOCIAL_PLATFORMS = ['instagram', 'facebook', 'tiktok', 'snapchat', 'linkedin', 'x'] as const;
export type SocialPlatform = (typeof SOCIAL_PLATFORMS)[number];
export const TYPE: Record<SocialPlatform, string> = { instagram: 'INSTAGRAM', facebook: 'FACEBOOK', tiktok: 'TIKTOK', snapchat: 'SNAPCHAT', linkedin: 'LINKEDIN', x: 'TWITTER' };
export const isSocialPlatform = (v: unknown): v is SocialPlatform => typeof v === 'string' && (SOCIAL_PLATFORMS as readonly string[]).includes(v);
/** One platform's account in this company's team. */
export interface Channel { platform: SocialPlatform; type: string; accountId: string; externalId: string; handle: string }
export interface ProviderPost {
  id: string; teamId: string; organizationId: string; referenceKey: string;
  status: string; postedDate?: string | null; postDate?: string;
  /** Per-platform error text, keyed by type (bundle's get-post reference). */
  errors?: Record<string, string | null> | null;
  errorsVerbose?: Record<string, { userFacingMessage?: string | null; errorMessage?: string | null } | null> | null;
  externalData?: Record<string, Record<string, unknown>> | null;
  socialAccounts: { socialAccountId: string; socialAccount?: { externalId: string } }[];
}
export interface Team {
  id: string; organizationId: string; deletedAt?: string | null;
  socialAccounts: { id: string; type: string; externalId: string | null; username: string | null; displayName?: string | null; deletedAt?: string | null; deleteOn?: string | null }[];
}
/** No browser-supplied URL, team or account. Native HTTPS is confined to this provider.
 * Legacy/global fetch remains isolated; this does not activate inherited integrations. */
export async function providerRequest<T>(method: 'GET'|'POST'|'DELETE', path: string, body?: unknown): Promise<T> {
  const key = process.env.BUNDLE_SOCIAL_API_KEY?.trim();
  if (!key || !account.teamId) throw new Error('Publishing provider settings are missing for this deployment.');
  const query = new URLSearchParams(path.split('?')[1]);
  const commentsPath = path.split('?')[0];
  const commentsPostId = query.get('postId') ?? '';
  const commentsRead = method === 'GET' && query.get('teamId') === account.teamId && /^[a-f0-9-]{36}$/.test(commentsPostId)
    && (path === commentPath(commentsPostId, '/comment/import') || path === commentPath(commentsPostId, '/comment/import/comments'));
  const allowed = commentsRead || (method === 'POST' && commentsPath === '/comment/import' && path === commentsPath)
    || (method === 'GET' && path === `/team/${account.teamId}`)
    || (method === 'POST' && ['/post/','/upload/from-url','/social-account/connect','/social-account/set-channel'].includes(path))
    || (method === 'DELETE' && path === '/social-account/disconnect')
    || (method === 'GET' && Object.values(TYPE).some(type => path === '/social-account/by-type?' + new URLSearchParams({type,teamId:account.teamId})))
    || (method === 'GET' && /^\/post\/reference-key\/app-ig-[a-f0-9-]{36}$/.test(path))
    || (['GET','DELETE'].includes(method) && /^\/post\/[a-f0-9-]{36}$/.test(path))
    || (method === 'GET' && /^\/analytics\/post\?postId=[a-f0-9-]{36}&platformType=(?:INSTAGRAM|FACEBOOK|TIKTOK|SNAPCHAT|LINKEDIN|TWITTER)$/.test(path));
  if (!allowed) throw new Error('Publishing provider route is outside the reviewed capability.');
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
/**
 * A team keeps one account per platform, so a platform's account is the team's one
 * account of that type. When the deployment names its Instagram account, it must match.
 */
export function channelOf(team: Team, platform: SocialPlatform): Channel | null {
  const accounts = team.socialAccounts.filter(a => a.type === TYPE[platform] && !a.deletedAt && !a.deleteOn);
  const found = accounts[0];
  if (accounts.length !== 1 || !found?.id || !found.externalId) return null;
  if (platform === 'instagram' && account.bundleAccountId
    && (found.id !== account.bundleAccountId || found.externalId !== account.externalId || found.username !== account.handle)) return null;
  return { platform, type: TYPE[platform], accountId: found.id, externalId: found.externalId, handle: found.username || found.displayName || found.externalId };
}
const boundInstagram = (): Pick<Channel, 'accountId' | 'externalId'> => ({ accountId: account.bundleAccountId, externalId: account.externalId });
export function verifyTeam(team: Team, platform: SocialPlatform = 'instagram'): boolean {
  if (!account.teamId || !account.organizationId || team.deletedAt || team.id !== account.teamId || team.organizationId !== account.organizationId) throw new Error('Publishing team does not match this deployment.');
  return channelOf(team, platform) !== null;
}
export function verifyPost(post: ProviderPost, referenceKey: string, channel: Pick<Channel, 'accountId' | 'externalId'> = boundInstagram()): void {
  if (post.teamId !== account.teamId || post.organizationId !== account.organizationId || post.referenceKey !== referenceKey
    || post.socialAccounts?.length !== 1 || post.socialAccounts[0]?.socialAccountId !== channel.accountId
    || (post.socialAccounts[0]?.socialAccount && post.socialAccounts[0].socialAccount.externalId !== channel.externalId)) {
    throw new Error('The post does not match this deployment\'s approved destination.');
  }
}
export const getTeam = () => providerRequest<Team>('GET', `/team/${account.teamId}`);
export async function findPost(referenceKey: string, channel: Channel): Promise<ProviderPost | null> {
  try { const post = await providerRequest<ProviderPost>('GET', `/post/reference-key/${referenceKey}`); verifyPost(post, referenceKey, channel); return post; }
  catch (e) { if (e instanceof ProviderError && e.status === 404) return null; throw e; }
}
export async function getPost(id: string, referenceKey: string, channel: Channel): Promise<ProviderPost> {
  const post = await providerRequest<ProviderPost>('GET', `/post/${id}`); verifyPost(post, referenceKey, channel); return post;
}
export async function upload(url: string): Promise<string> {
  const parsed = new URL(url);
  assertProjectUrl(parsed.origin);
  if (parsed.username || parsed.password || !/^\/storage\/v1\/(?:object|render\/image)\/sign\//.test(parsed.pathname)) throw new Error('Only this deployment\'s own storage may be uploaded.');
  const file = await providerRequest<{ id: string; teamId: string; organizationId: string }>('POST','/upload/from-url',{teamId:account.teamId,url});
  if (file.teamId !== account.teamId || file.organizationId !== account.organizationId || !file.id) throw new Error('Uploaded media is outside this deployment\'s team.');
  return file.id;
}
export async function create(referenceKey: string, postDate: string, data: Record<string,unknown>, channel: Channel): Promise<ProviderPost> {
  if (channel.platform === 'x' && process.env.APP_BUNDLE_X_ENABLED !== 'true') throw new Error('Publishing to X is unavailable.');
  if (Object.keys(data).join() !== channel.type) throw new Error('A post goes to exactly one connected platform.');
  const post = await providerRequest<ProviderPost>('POST','/post/',{teamId:account.teamId,title:'Approved creative',referenceKey,postDate,status:'SCHEDULED',socialAccountTypes:[channel.type],data});
  verifyPost(post, referenceKey, channel); return post;
}
function commentPath(postId: string, path: '/comment/import' | '/comment/import/comments'): string {
  const query = new URLSearchParams({ teamId: account.teamId, postId, limit: path.endsWith('/comments') ? '25' : '5' });
  if (path.endsWith('/comments')) query.set('platform', 'LINKEDIN');
  return `${path}?${query}`;
}

interface CommentImport {
  teamId: string;
  postId: string;
  platform: string;
  status: string;
}
interface ImportedComment extends Omit<CommentImport, 'status'> {
  id: string;
  text: string | null;
  publishedAt: string | null;
  repliesCount: number;
}

export async function linkedinComments(postId: string, referenceKey: string, channel: Channel, start: boolean) {
  const post = await getPost(postId, referenceKey, channel);
  if (post.id !== postId || post.status !== 'POSTED') throw new Error('The LinkedIn post could not be verified.');
  const scoped = (item: Omit<CommentImport, 'status'>) =>
    item.teamId === account.teamId && item.postId === postId && item.platform === 'LINKEDIN';
  const history = await providerRequest<{ imports: CommentImport[] }>('GET', commentPath(postId, '/comment/import'));
  const statuses = history.imports.filter(scoped).map(item => item.status);
  const pending = statuses.some(status => ['PENDING', 'FETCHING', 'RETRYING', 'RATE_LIMITED'].includes(status));
  if (start && !pending) {
    try {
      await providerRequest('POST', '/comment/import', { teamId: account.teamId, postId, socialAccountType: 'LINKEDIN' });
    } catch (e) {
      if (!(e instanceof ProviderError) || e.status !== 409) throw e;
    }
  }
  const view = statuses.includes('COMPLETED')
    ? await providerRequest<{ items: ImportedComment[]; total: number }>('GET', commentPath(postId, '/comment/import/comments'))
    : { items: [], total: null };
  const imports = start || pending ? 'pending'
    : statuses[0] === 'FAILED' || statuses[0] === 'SKIPPED' ? 'failed'
      : statuses.includes('COMPLETED') ? 'ready' : 'none';
  // Preserve the existing LinkedIn privacy boundary. Provider author and profile data stay server-side.
  return { imports, total: view.total, ownPageName: null, comments: view.items.filter(scoped).map(item => ({
    id: item.id, text: item.text ?? '', createdAt: item.publishedAt,
    from: 'other', hasImage: false, replies: item.repliesCount,
  })) };
}

export const remove = (id: string) => providerRequest('DELETE',`/post/${id}`);
/** The last numbers bundle.social holds for a post. Not the force-refresh route, which is rate limited. */
export async function postAnalytics<T>(id: string, type: string): Promise<T> {
  const post = await providerRequest<ProviderPost>('GET', `/post/${id}`);
  if (post.id !== id || post.teamId !== account.teamId || post.organizationId !== account.organizationId) {
    throw new Error('These post results do not belong to this deployment.');
  }
  return providerRequest<T>('GET', `/analytics/post?postId=${id}&platformType=${type}`);
}
