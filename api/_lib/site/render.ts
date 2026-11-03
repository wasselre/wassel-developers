/**
 * /api/site: the company's public website (docs/website.md).
 *
 * GET (rewritten by middleware.ts): a page for a host listed in the site's settings;
 * the primary domain is canonical, other listed hosts redirect to it; an unknown host
 * gets "not found". Until a release is published and the site is online, its domains
 * show a holding page. On the app's own address, /site/… is a staff preview of the
 * drafts that needs a preview link or cookie. GET ?action=slots lists open visit times.
 * POST: 'lead' (a request), 'event' (a visit count), 'preview_link' (signed-in staff),
 * and the owners' sign-in, sign-out and requests.
 *
 * Every read and write is app_site_public through env.rpc. A failed read answers 503,
 * never a page made of guesses.
 */
import { cleanLink } from '../../../src/lib/site/blocks.js';
import { hostOf, isAppHost, PREVIEW_BASE, SITE_BASE_PARAM, SITE_PATH_PARAM } from '../../../src/lib/site/host.js';
import { cleanTags, normalizePath, type SiteLang } from '../../../src/lib/site/settings.js';
import { leadError } from './i18n.js';
import { contextDraft, hrefOf, logoUrl, type PageContext } from './layout.js';
import { isTrap, leadPayload, readBody, returnPath } from './lead.js';
import {
  codeHash, codeText, newOwnerCode, newOwnerToken, OWNER_COOKIE, ownerCookie, ownersHome, ownersSignIn, tokenHash, type OwnerData,
} from './owners.js';
import {
  blockPage, bookPage, favoritesPage, holdingPage, newsPage, notFoundPage, postPage, previewGatePage, projectPage, projectsPage, unitPage,
} from './pages.js';
import { addressHash, PREVIEW_COOKIE, previewCookie, readCookie, signPreview, verifyPreview } from './preview.js';
import { parseRoute, pathFor, type Route } from './routes.js';
import { robotsTxt, sitemapXml } from './seo.js';
import type { LeadResult, PageDetail, ProjectDetail, SiteData, SitemapData, SlotsResult } from './types.js';

export interface SiteEnv {
  /** app_site_public(action, p). Throws on a database error. */
  rpc: (action: string, p?: Record<string, unknown>) => Promise<unknown>;
  /** Public addresses of the company-public bucket (the logo) and of the site's files, ending in '/'. */
  storageBase: string;
  mediaBase: string;
  appOrigin: string | null;
  /** The server's secret, for preview links, hashes and owners' codes; null leaves them off. */
  secret: string | null;
  now: () => number;
  /** Throws (AuthError with a status) unless the caller holds website.view. */
  requirePreviewPermission: (req: Request) => Promise<void>;
  /** A short signed link to a private file the owners' area has cleared. */
  signFile: (bucket: string, path: string, seconds: number) => Promise<string>;
  /** Sends an owner's sign-in code: 'sent', or 'off' when no channel is set up. Throws when sending fails. */
  sendCode: (phone: string, code: string, text: string) => Promise<'sent' | 'off'>;
}

const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Content-Security-Policy': "frame-ancestors 'self'",
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};
/** Pages are cached at the edge for 30 seconds, so a reserved unit shows within about a minute. */
const PUBLIC_CACHE = { 'Cache-Control': 'public, max-age=0, must-revalidate', 'Vercel-CDN-Cache-Control': 's-maxage=30, stale-while-revalidate=60' };
const NO_STORE = { 'Cache-Control': 'private, no-store' };
const GIF = Uint8Array.from(atob('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'), (c) => c.charCodeAt(0));

const html = (status: number, body: string, cache: Record<string, string>, extra: Record<string, string> = {}) =>
  new Response(body, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', ...SECURITY_HEADERS, ...cache, ...extra } });
const text = (status: number, body: string, type = 'text/plain; charset=utf-8', cache: Record<string, string> = NO_STORE) =>
  new Response(body, { status, headers: { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', ...cache } });
const json = (status: number, body: unknown, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...NO_STORE, ...extra } });
const redirect = (status: 301 | 302 | 303, location: string, cache: Record<string, string> = NO_STORE, extra: Record<string, string> = {}) =>
  new Response(null, { status, headers: { Location: location, ...cache, ...extra } });

// A few seconds of memory per server instance, so a burst of visitors makes one database read.
const memory = new Map<string, { at: number; value: unknown }>();
async function remembered<T>(key: string, env: SiteEnv, load: () => Promise<T>): Promise<T> {
  const hit = memory.get(key);
  if (hit && env.now() - hit.at < 10_000) return hit.value as T;
  const value = await load();
  memory.set(key, { at: env.now(), value });
  if (memory.size > 300) memory.delete(memory.keys().next().value!);
  return value;
}
export function forgetSiteMemory(): void { memory.clear(); }

function cleanSite(raw: SiteData): SiteData {
  return {
    ...raw, tags: cleanTags(raw.tags), projects: raw.projects ?? [], pages: raw.pages ?? [], posts: raw.posts ?? [], domains: raw.domains ?? [],
    stats: raw.stats ?? { projects: 0, units: 0, available: 0, sold: 0, delivered: 0 },
    features: raw.features ?? { booking: { enabled: false, slot_minutes: 60, place: { ar: '', en: '' } }, reservations: 'off', owners: false, analytics: false },
  };
}

async function loadSite(env: SiteEnv, preview: boolean): Promise<SiteData> {
  const read = async () => cleanSite((await env.rpc('site', { preview })) as SiteData);
  return preview ? read() : remembered('site', env, read);
}
async function loadPage(env: SiteEnv, key: Record<string, string>, preview: boolean): Promise<PageDetail | null> {
  const read = async () => ((await env.rpc('page', { ...key, preview })) as { page: PageDetail | null }).page;
  return preview ? read() : remembered(`page:${JSON.stringify(key)}`, env, read);
}
async function loadProject(env: SiteEnv, slug: string, preview: boolean): Promise<ProjectDetail | null> {
  const read = async () => ((await env.rpc('project', { slug, preview })) as { project: ProjectDetail | null }).project;
  return preview ? read() : remembered(`project:${slug}`, env, read);
}

const requestHost = (req: Request, url: URL) => hostOf(req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? url.host);

/**
 * Which page a request asks for. The middleware sends each page here with its path in __site
 * (and __base for a staff preview), but after a middleware rewrite Vercel can hand the function
 * the visitor's own address instead, so without those parameters the path is read from there.
 */
export function siteRequest(url: URL, host: string, appOrigin: string | null): { rawPath: string; preview: boolean; query: URLSearchParams } {
  const query = new URLSearchParams(url.searchParams);
  query.delete(SITE_PATH_PARAM);
  query.delete(SITE_BASE_PARAM);
  if (url.searchParams.has(SITE_PATH_PARAM) || url.pathname === '/api/site') {
    return { rawPath: url.searchParams.get(SITE_PATH_PARAM) || '/', preview: url.searchParams.get(SITE_BASE_PARAM) === PREVIEW_BASE, query };
  }
  const preview = isAppHost(host, appOrigin) && (url.pathname === PREVIEW_BASE || url.pathname.startsWith(`${PREVIEW_BASE}/`));
  return { rawPath: (preview ? url.pathname.slice(PREVIEW_BASE.length) : url.pathname) || '/', preview, query };
}

export async function handleSite(req: Request, env: SiteEnv): Promise<Response> {
  const url = new URL(req.url);
  const host = requestHost(req, url);
  try {
    if (req.method === 'POST') return await handlePost(req, host, env);
    if (req.method !== 'GET' && req.method !== 'HEAD') return text(405, 'Method not allowed');
    if (url.pathname === '/api/site' && !url.searchParams.has(SITE_PATH_PARAM) && url.searchParams.get('action') === 'slots') return await slots(host, env);
    return await handlePage(req, url, host, env);
  } catch (error) {
    console.error('[site] request failed', error);
    return text(503, 'The site is temporarily unavailable. Please try again shortly.', 'text/plain; charset=utf-8', { ...NO_STORE, 'Retry-After': '30' });
  }
}

async function slots(host: string, env: SiteEnv): Promise<Response> {
  const site = await loadSite(env, false);
  if (!site.domains.includes(host) && !isAppHost(host, env.appOrigin)) return json(404, { ok: false });
  const result = (await env.rpc('slots')) as SlotsResult;
  return json(200, result, { 'Cache-Control': 'private, max-age=15' });
}

/** Media paths are appended to the base, so it must end in a slash. */
const folder = (base: string) => (base.endsWith('/') ? base : `${base}/`);

function context(env: SiteEnv, site: SiteData, o: { lang: SiteLang; base: string; origin: string; preview: boolean; route: Route; query: URLSearchParams }): PageContext {
  return {
    ...o, site, draft: contextDraft(site), editor: false, storageBase: env.storageBase, mediaBase: folder(env.mediaBase), now: new Date(env.now()), ld: [], h1: false,
  };
}

async function handlePage(req: Request, url: URL, host: string, env: SiteEnv): Promise<Response> {
  const appHost = isAppHost(host, env.appOrigin);
  const { rawPath, preview, query } = siteRequest(url, host, env.appOrigin);
  const route = parseRoute(rawPath);
  const routeLang: SiteLang | null = 'lang' in route ? route.lang : null;

  if (preview !== appHost) return text(404, 'Not found');
  if (preview) {
    const token = query.get('preview');
    if (token) {
      if (!env.secret || !(await verifyPreview(env.secret, token, env.now()))) return gate(env, routeLang);
      query.delete('preview');
      const qs = query.toString();
      return redirect(302, `${PREVIEW_BASE}${rawPath === '/' ? '' : rawPath}${qs ? `?${qs}` : ''}`, NO_STORE, { 'Set-Cookie': previewCookie(token) });
    }
    if (!env.secret || !(await verifyPreview(env.secret, readCookie(req, PREVIEW_COOKIE), env.now()))) return gate(env, routeLang);
  }

  const site = await loadSite(env, preview);
  if (!preview) {
    if (!site.domains.includes(host)) return text(404, 'Not found');
    // The workspace checks a domain by loading this image from it.
    if (route.kind === 'check') return new Response(GIF, { status: 200, headers: { 'Content-Type': 'image/gif', ...NO_STORE } });
    if (site.primary_domain && host !== site.primary_domain) {
      const qs = query.toString();
      return redirect(301, `https://${site.primary_domain}${rawPath}${qs ? `?${qs}` : ''}`, { 'Cache-Control': 'public, max-age=3600' });
    }
  }
  const base = preview ? PREVIEW_BASE : '';
  const origin = preview ? `https://${host}${PREVIEW_BASE}` : `https://${site.primary_domain || host}`;
  const draft = contextDraft(site);
  const lang: SiteLang = routeLang ?? (draft.default_lang === 'en' && draft.english ? 'en' : 'ar');
  const ctx = context(env, site, { lang, base, origin, preview, route, query });
  const personal = preview || query.has('sent') || query.has('error');
  const cache = personal ? NO_STORE : PUBLIC_CACHE;

  if (!preview && (!site.published || site.release == null)) {
    if (route.kind === 'robots') return text(200, robotsTxt(null));
    return html(503, holdingPage(ctx), NO_STORE, { 'Retry-After': '3600' });
  }
  if (routeLang === 'en' && !draft.english) return redirect(302, `${base}/ar${rawPath.replace(/^\/en/, '')}`);

  switch (route.kind) {
    case 'root': {
      const qs = query.toString();
      return redirect(302, `${base}/${lang}${qs ? `?${qs}` : ''}`);
    }
    case 'robots': return text(200, robotsTxt(preview ? null : origin), 'text/plain; charset=utf-8', preview ? NO_STORE : PUBLIC_CACHE);
    case 'sitemap': {
      if (preview) return text(404, 'Not found');
      const map = (await remembered('sitemap', env, () => env.rpc('sitemap'))) as SitemapData;
      return text(200, sitemapXml(site, map, origin), 'application/xml; charset=utf-8', PUBLIC_CACHE);
    }
    case 'favicon': {
      const logo = logoUrl(ctx);
      return logo ? redirect(302, logo, { 'Cache-Control': 'public, max-age=3600' }) : text(404, 'Not found', 'text/plain; charset=utf-8', PUBLIC_CACHE);
    }
    case 'check': return text(404, 'Not found');
    case 'link': {
      if (preview) return text(404, 'Not found');
      const { link } = (await env.rpc('link', { code: route.code })) as { link: { target: unknown; utm: Record<string, string> } | null };
      const href = link ? hrefOf(ctx, cleanLink(link.target)) : '';
      if (!href) return html(404, notFoundPage(ctx), NO_STORE);
      const target = new URL(href, origin);
      if (target.origin === new URL(origin).origin) for (const [k, v] of Object.entries(link!.utm ?? {})) target.searchParams.set(k, v);
      return redirect(302, target.origin === new URL(origin).origin ? `${target.pathname}${target.search}` : target.toString());
    }
    case 'home': return html(200, blockPage(ctx, await loadPage(env, { kind: 'home' }, preview), 'home'), cache);
    case 'page': return html(200, blockPage(ctx, await loadPage(env, { kind: route.page }, preview), route.page), cache);
    case 'custom': {
      const page = await loadPage(env, { kind: 'own', slug: route.slug }, preview);
      if (!page) return oldAddress(ctx, env, rawPath, query);
      return html(200, blockPage(ctx, page, page.kind === 'landing' ? 'landing' : 'custom'), cache);
    }
    case 'projects': return html(200, projectsPage(ctx), cache);
    case 'news': return html(200, newsPage(ctx), cache);
    case 'post': {
      const post = await loadPage(env, { kind: 'post', slug: route.slug }, preview);
      return post ? html(200, postPage(ctx, post), cache) : oldAddress(ctx, env, rawPath, query);
    }
    case 'favorites': return html(200, favoritesPage(ctx), cache);
    case 'book': return html(200, bookPage(ctx), cache);
    case 'owners': return owners(req, ctx, env, route.section, query);
    case 'project':
    case 'unit': {
      const project = await loadProject(env, route.slug, preview);
      if (!project) {
        // A renamed project keeps its unit addresses too.
        if (route.kind === 'unit' && !preview) {
          const { to } = (await env.rpc('redirect', { path: pathFor(route.lang, { kind: 'project', slug: route.slug }) })) as { to: string | null };
          if (to) return redirect(301, `${to}/${route.ref}`, { 'Cache-Control': 'public, max-age=3600' });
        }
        return oldAddress(ctx, env, rawPath, query);
      }
      if (route.kind === 'project') return html(200, projectPage(ctx, project), cache);
      const unit = (project.units ?? []).find((u) => u.ref === route.ref);
      // A unit that left the site (blocked, removed) sends its visitors to its project.
      if (!unit) return redirect(301, pathFor(lang, { kind: 'project', slug: project.slug }, base), preview ? NO_STORE : { 'Cache-Control': 'public, max-age=300' });
      return html(200, unitPage(ctx, project, unit), cache);
    }
    case 'other': return oldAddress(ctx, env, rawPath, query);
  }
}

/** A previous site's address or a renamed page: follow its redirect, else "not found". */
async function oldAddress(ctx: PageContext, env: SiteEnv, rawPath: string, query: URLSearchParams): Promise<Response> {
  if (!ctx.preview) {
    const { to } = (await env.rpc('redirect', { path: normalizePath(rawPath) ?? rawPath })) as { to: string | null };
    if (to) {
      const qs = query.toString();
      return redirect(301, qs && !to.includes('?') ? `${to}?${qs}` : to, { 'Cache-Control': 'public, max-age=3600' });
    }
  }
  return html(404, notFoundPage(ctx), ctx.preview ? NO_STORE : PUBLIC_CACHE);
}

function gate(env: SiteEnv, lang: SiteLang | null): Response {
  const site = cleanSite({
    published: false, release: null, domains: [], primary_domain: '', tags: {}, draft: {} as SiteData['draft'], projects: [], pages: [], posts: [],
    features: { booking: { enabled: false, slot_minutes: 60, place: { ar: '', en: '' } }, reservations: 'off', owners: false, analytics: false },
    stats: { projects: 0, units: 0, available: 0, sold: 0, delivered: 0 },
    company: { name_ar: '', name_en: '', legal_name_ar: '', legal_name_en: '', logo_path: null, primary_color: '', phone: '', email: '', address_ar: '', address_en: '', registration: '' },
  });
  const ctx = context(env, site, { lang: lang ?? 'ar', base: PREVIEW_BASE, origin: '', preview: true, route: { kind: 'root' }, query: new URLSearchParams() });
  return html(401, previewGatePage(ctx), NO_STORE);
}

// ---------------------------------------------------------------- the owners' area
async function ownerToken(req: Request, env: SiteEnv): Promise<string | null> {
  const token = readCookie(req, OWNER_COOKIE);
  return token && /^[0-9a-f]{64}$/.test(token) && env.secret ? tokenHash(env.secret, token) : null;
}

async function owners(req: Request, ctx: PageContext, env: SiteEnv, section: 'home' | 'unit' | 'requests' | 'documents', query: URLSearchParams): Promise<Response> {
  if (!ctx.site.features.owners || ctx.preview) return html(404, notFoundPage(ctx), NO_STORE);
  const hash = await ownerToken(req, env);
  if (hash && section === 'documents' && query.get('file')) {
    const f = (await env.rpc('owner_file', { token_hash: hash, file_id: query.get('file') })) as { ok: boolean; bucket?: string; path?: string };
    if (f.ok && f.bucket && f.path) return redirect(302, await env.signFile(f.bucket, f.path, 120));
    return html(404, notFoundPage(ctx), NO_STORE);
  }
  if (hash) {
    const r = (await env.rpc('owner_home', { token_hash: hash })) as { ok: boolean; owner?: OwnerData; error?: string };
    if (r.ok && r.owner) return html(200, ownersHome(ctx, r.owner, section, query.get('sent') === '1' ? 'sent' : undefined), NO_STORE);
    return html(200, ownersSignIn(ctx, r.error === 'signed_out' ? undefined : r.error), NO_STORE, { 'Set-Cookie': ownerCookie(null) });
  }
  return html(200, ownersSignIn(ctx, query.get('error') ?? undefined), NO_STORE);
}

async function ownerPost(req: Request, action: string, fields: Record<string, unknown>, asJson: boolean, lang: SiteLang, env: SiteEnv, ipHash: string | null, company: string): Promise<Response> {
  const back = `/${lang}/owners`;
  const answer = (body: { ok: boolean; error?: string; step?: string }, cookie?: string, path = back) => {
    const extra: Record<string, string> = cookie ? { 'Set-Cookie': cookie } : {};
    if (asJson) return json(body.ok ? 200 : 422, { ...body, message: body.ok ? undefined : leadError(lang, body.error) }, extra);
    return redirect(303, body.ok ? path : `${back}?error=${encodeURIComponent(body.error ?? 'failed')}`, NO_STORE, extra);
  };
  if (!env.secret) return answer({ ok: false, error: 'owners_off' });
  const phone = typeof fields.phone === 'string' ? fields.phone.slice(0, 40) : '';
  switch (action) {
    case 'owner_start': {
      const code = newOwnerCode();
      const r = (await env.rpc('owner_code_issue', { phone, code_hash: await codeHash(env.secret, code), ip_hash: ipHash })) as { ok: boolean; send?: boolean; phone?: string; error?: string };
      if (!r.ok) return answer(r);
      if (r.send && r.phone) {
        try {
          if ((await env.sendCode(r.phone, code, codeText(company, code))) === 'off') return answer({ ok: false, error: 'send_off' });
        } catch (error) {
          console.error('[site] owner code not sent', error);
          return answer({ ok: false, error: 'failed' });
        }
      }
      // The same answer whether or not the number is an owner's.
      return answer({ ok: true, step: 'code' });
    }
    case 'owner_verify': {
      const code = typeof fields.code === 'string' ? fields.code.replace(/\D/g, '').slice(0, 6) : '';
      if (code.length !== 6) return answer({ ok: false, error: 'code_wrong' });
      const token = newOwnerToken();
      const r = (await env.rpc('owner_code_verify', {
        phone, code_hash: await codeHash(env.secret, code), token_hash: await tokenHash(env.secret, token), ip_hash: ipHash,
        user_agent: (req.headers.get('user-agent') ?? '').slice(0, 300),
      })) as { ok: boolean; error?: string };
      return r.ok ? answer({ ok: true }, ownerCookie(token)) : answer(r);
    }
    case 'owner_signout': {
      const hash = await ownerToken(req, env);
      if (hash) await env.rpc('owner_end', { token_hash: hash });
      return answer({ ok: true }, ownerCookie(null));
    }
    case 'owner_request': {
      const hash = await ownerToken(req, env);
      if (!hash) return answer({ ok: false, error: 'signed_out' });
      const r = (await env.rpc('owner_request', {
        token_hash: hash, category: fields.category, message: typeof fields.message === 'string' ? fields.message.slice(0, 2000) : '', reservation_id: fields.reservation_id,
      })) as { ok: boolean; error?: string };
      return answer(r, undefined, `/${lang}/owners/requests?sent=1`);
    }
    default: return json(400, { ok: false, error: 'unknown_action' });
  }
}

// ---------------------------------------------------------------- forms and counts
const BOT = /bot|crawl|spider|slurp|facebookexternalhit|whatsapp|telegram|preview|headless|lighthouse|pingdom|monitor/i;
function device(ua: string): 'phone' | 'tablet' | 'desktop' {
  if (/ipad|tablet|(android(?!.*mobile))/i.test(ua)) return 'tablet';
  if (/mobi|iphone|android/i.test(ua)) return 'phone';
  return 'desktop';
}

async function visitorHash(secret: string, address: string, ua: string, now: number): Promise<string> {
  const day = new Date(now + 3 * 3600_000).toISOString().slice(0, 10);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`site-visitor:v1:${secret}:${day}:${address}:${ua}`));
  return Array.from(new Uint8Array(digest).slice(0, 8), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function handlePost(req: Request, host: string, env: SiteEnv): Promise<Response> {
  const body = await readBody(req);
  if (!body) return json(400, { ok: false, error: 'invalid_body' });
  const action = typeof body.fields.action === 'string' ? body.fields.action : '';

  if (action === 'preview_link') {
    if (!isAppHost(host, env.appOrigin)) return json(404, { error: 'Not found' });
    try {
      await env.requirePreviewPermission(req);
    } catch (error) {
      const status = typeof (error as { status?: unknown }).status === 'number' ? (error as { status: number }).status : 500;
      if (status >= 500) console.error('[site] preview permission check failed', error);
      return json(status, { error: (error as Error).message });
    }
    if (!env.secret) return json(503, { error: 'Preview links are not configured.' });
    const lang = body.fields.lang === 'en' ? 'en' : 'ar';
    const path = typeof body.fields.path === 'string' && /^\/(ar|en)(\/[a-z0-9\-/]*)?$/.test(body.fields.path) ? body.fields.path : `/${lang}`;
    return json(200, { url: `${PREVIEW_BASE}${path}?preview=${await signPreview(env.secret, env.now())}` });
  }

  // Everything else comes only from the company's own site, never from the app's address or another site.
  const lang: SiteLang = body.fields.lang === 'en' ? 'en' : 'ar';
  if (isAppHost(host, env.appOrigin)) return json(403, { ok: false, error: 'offline', message: leadError(lang, 'offline') });
  const site = await loadSite(env, false);
  if (!site.domains.includes(host)) return json(404, { ok: false, error: 'not_found' });
  const origin = req.headers.get('origin');
  if (origin && origin !== 'null') {
    let from = '';
    try { from = hostOf(new URL(origin).host); } catch { from = ''; /* An unreadable Origin is not this site. */ }
    if (!site.domains.includes(from)) return json(403, { ok: false, error: 'cross_site' });
  }
  const address = (req.headers.get('x-real-ip') ?? req.headers.get('x-forwarded-for')?.split(',')[0] ?? '').trim().slice(0, 100);
  const ua = req.headers.get('user-agent') ?? '';
  const ipHash = env.secret ? await addressHash(env.secret, address) : null;

  if (action === 'event') {
    if (!env.secret || BOT.test(ua)) return new Response(null, { status: 204 });
    const f = body.fields;
    const str = (v: unknown, n: number) => (typeof v === 'string' ? v.slice(0, n) : '');
    await env.rpc('event', {
      kind: str(f.kind, 20), visitor: await visitorHash(env.secret, address, ua, env.now()), entry: f.entry === true,
      path: str(f.path, 300), page: str(f.page, 20), project_id: str(f.project_id, 40), unit_id: str(f.unit_id, 40),
      source: str(f.source, 60), medium: str(f.medium, 60), campaign: str(f.campaign, 120), device: device(ua),
      country: (req.headers.get('x-vercel-ip-country') ?? '').toUpperCase().slice(0, 2), lang,
    });
    return new Response(null, { status: 204 });
  }

  if (action.startsWith('owner_')) return ownerPost(req, action, body.fields, body.json, lang, env, ipHash, (lang === 'en' ? site.company.name_en : site.company.name_ar) || site.company.name_ar || site.company.name_en);

  if (action !== 'lead') return json(400, { ok: false, error: 'unknown_action' });
  const back = returnPath(body.fields.page_path);
  const answer = (result: LeadResult): Response => {
    if (body.json) return json(result.ok ? 200 : 422, { ok: result.ok, error: result.error, document: result.document, message: result.ok ? undefined : leadError(lang, result.error) });
    return redirect(303, `${back}?${result.ok ? 'sent=1' : `error=${encodeURIComponent(result.error ?? 'failed')}`}#lead`);
  };
  if (isTrap(body.fields)) return answer({ ok: true });
  const result = (await env.rpc('lead', leadPayload(body.fields, { ipHash, userAgent: ua }))) as LeadResult;
  return answer(result);
}
