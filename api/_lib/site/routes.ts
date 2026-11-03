/**
 * The public site's addresses. Every page lives under /ar or /en: home, projects, a
 * project, a unit, news and an article, the fixed pages (about, contact, privacy,
 * terms), favourites, visit booking, the owners' area, and the company's own pages at
 * /ar/<address>. /go/<code> is a tracked link; robots, sitemap and the icon sit at the root.
 */
import { pageSlugValid } from '../../../src/lib/site/blocks.js';
import { normalizePath, SLUG, type SiteLang } from '../../../src/lib/site/settings.js';

export type FixedPage = 'about' | 'contact' | 'privacy' | 'terms';
const FIXED: readonly FixedPage[] = ['about', 'contact', 'privacy', 'terms'];

export type Route =
  | { kind: 'root' }
  | { kind: 'home'; lang: SiteLang }
  | { kind: 'projects'; lang: SiteLang }
  | { kind: 'project'; lang: SiteLang; slug: string }
  | { kind: 'unit'; lang: SiteLang; slug: string; ref: string }
  | { kind: 'news'; lang: SiteLang }
  | { kind: 'post'; lang: SiteLang; slug: string }
  | { kind: 'page'; lang: SiteLang; page: FixedPage }
  | { kind: 'custom'; lang: SiteLang; slug: string }
  | { kind: 'favorites'; lang: SiteLang }
  | { kind: 'book'; lang: SiteLang }
  | { kind: 'owners'; lang: SiteLang; section: OwnerSection }
  | { kind: 'link'; code: string }
  | { kind: 'check' }
  | { kind: 'robots' }
  | { kind: 'sitemap' }
  | { kind: 'favicon' }
  | { kind: 'other'; path: string };

export type OwnerSection = 'home' | 'unit' | 'requests' | 'documents';
const OWNER_SECTIONS: readonly OwnerSection[] = ['unit', 'requests', 'documents'];

const UNIT_REF = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const LINK_CODE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
/** A tiny image the Website workspace loads to see whether a domain reaches this site. */
export const CHECK_PATH = '/.well-known/site-check.gif';

export function parseRoute(rawPath: string): Route {
  const path = normalizePath(rawPath || '/') ?? '/';
  if (path === '/') return { kind: 'root' };
  if (path === '/robots.txt') return { kind: 'robots' };
  if (path === '/sitemap.xml') return { kind: 'sitemap' };
  if (path === '/favicon.ico') return { kind: 'favicon' };
  if (path === CHECK_PATH) return { kind: 'check' };
  const go = /^\/go\/([^/]+)$/.exec(path);
  if (go) {
    const code = go[1]!.toLowerCase();
    return code.length <= 40 && LINK_CODE.test(code) ? { kind: 'link', code } : { kind: 'other', path };
  }
  const m = /^\/(ar|en)(?:\/(.*))?$/.exec(path);
  if (!m) return { kind: 'other', path };
  const lang = m[1] as SiteLang;
  const parts = m[2] ? m[2].split('/') : [];
  if (parts.length === 0) return { kind: 'home', lang };
  const [first, second, third] = [parts[0]!.toLowerCase(), (parts[1] ?? '').toLowerCase(), (parts[2] ?? '').toLowerCase()];
  if (first === 'projects') {
    if (parts.length === 1) return { kind: 'projects', lang };
    if (parts.length === 2 && SLUG.test(second)) return { kind: 'project', lang, slug: second };
    if (parts.length === 3 && SLUG.test(second) && third.length <= 60 && UNIT_REF.test(third)) return { kind: 'unit', lang, slug: second, ref: third };
    return { kind: 'other', path };
  }
  if (first === 'news') {
    if (parts.length === 1) return { kind: 'news', lang };
    if (parts.length === 2 && SLUG.test(second)) return { kind: 'post', lang, slug: second };
    return { kind: 'other', path };
  }
  if (first === 'owners') {
    if (parts.length === 1) return { kind: 'owners', lang, section: 'home' };
    if (parts.length === 2 && (OWNER_SECTIONS as readonly string[]).includes(second)) return { kind: 'owners', lang, section: second as OwnerSection };
    return { kind: 'other', path };
  }
  if (parts.length === 1) {
    if ((FIXED as readonly string[]).includes(first)) return { kind: 'page', lang, page: first as FixedPage };
    if (first === 'favorites') return { kind: 'favorites', lang };
    if (first === 'book') return { kind: 'book', lang };
    if (pageSlugValid(first)) return { kind: 'custom', lang, slug: first };
  }
  return { kind: 'other', path };
}

export type LinkTarget =
  | { kind: 'home' }
  | { kind: 'projects' }
  | { kind: 'project'; slug: string }
  | { kind: 'unit'; slug: string; ref: string }
  | { kind: 'news' }
  | { kind: 'post'; slug: string }
  | { kind: 'page'; page: FixedPage }
  | { kind: 'custom'; slug: string }
  | { kind: 'favorites' }
  | { kind: 'book' }
  | { kind: 'owners'; section?: OwnerSection };

/** The path of a page in one language; base is '/site' in a staff preview. */
export function pathFor(lang: SiteLang, target: LinkTarget, base = ''): string {
  switch (target.kind) {
    case 'home': return `${base}/${lang}`;
    case 'projects': return `${base}/${lang}/projects`;
    case 'project': return `${base}/${lang}/projects/${target.slug}`;
    case 'unit': return `${base}/${lang}/projects/${target.slug}/${target.ref}`;
    case 'news': return `${base}/${lang}/news`;
    case 'post': return `${base}/${lang}/news/${target.slug}`;
    case 'page': return `${base}/${lang}/${target.page}`;
    case 'custom': return `${base}/${lang}/${target.slug}`;
    case 'favorites': return `${base}/${lang}/favorites`;
    case 'book': return `${base}/${lang}/book`;
    case 'owners': return `${base}/${lang}/owners${target.section && target.section !== 'home' ? `/${target.section}` : ''}`;
  }
}

/** The page a route shows, as a link target (null for routes that are not pages). */
export function targetOf(route: Route): LinkTarget | null {
  switch (route.kind) {
    case 'home': return { kind: 'home' };
    case 'projects': return { kind: 'projects' };
    case 'project': return { kind: 'project', slug: route.slug };
    case 'unit': return { kind: 'unit', slug: route.slug, ref: route.ref };
    case 'news': return { kind: 'news' };
    case 'post': return { kind: 'post', slug: route.slug };
    case 'page': return { kind: 'page', page: route.page };
    case 'custom': return { kind: 'custom', slug: route.slug };
    case 'favorites': return { kind: 'favorites' };
    case 'book': return { kind: 'book' };
    case 'owners': return { kind: 'owners', section: route.section };
    default: return null;
  }
}
