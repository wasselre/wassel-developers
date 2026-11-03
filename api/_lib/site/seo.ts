/**
 * What search engines read: structured data on each page, the sitemap (every page in
 * both languages, linked to each other) and robots.txt. Addresses are always the
 * primary domain's, so a second domain never competes with the first.
 */
import { cleanSiteDraft } from '../../../src/lib/site/blocks.js';
import { phoneDigits, type SiteLang } from '../../../src/lib/site/settings.js';
import { esc } from './html.js';
import { companyName, legalName, logoUrl, pageTarget, type PageContext } from './layout.js';
import { pathFor, type LinkTarget } from './routes.js';
import type { ProjectDetail, SiteData, SitemapData, Unit } from './types.js';

const abs = (ctx: PageContext, target: LinkTarget) => `${ctx.origin}${pathFor(ctx.lang, target)}`;

export function organizationLd(ctx: PageContext): Record<string, unknown> {
  const c = ctx.site.company;
  const phone = phoneDigits(c.phone);
  const address = ctx.lang === 'en' ? c.address_en || c.address_ar : c.address_ar || c.address_en;
  return strip({
    '@context': 'https://schema.org', '@type': 'Organization', name: companyName(ctx), legalName: legalName(ctx), url: ctx.origin,
    logo: logoUrl(ctx) || undefined, telephone: phone ? `+${phone}` : undefined, email: c.email || undefined,
    address: address ? { '@type': 'PostalAddress', streetAddress: address } : undefined,
    sameAs: Object.values(ctx.draft.social).filter((v): v is string => typeof v === 'string' && v.startsWith('https://')),
  });
}

export function websiteLd(ctx: PageContext): Record<string, unknown> {
  return { '@context': 'https://schema.org', '@type': 'WebSite', name: companyName(ctx), url: ctx.origin, inLanguage: ctx.lang };
}

export function breadcrumbLd(ctx: PageContext, items: Array<[string, LinkTarget]>): Record<string, unknown> {
  return {
    '@context': 'https://schema.org', '@type': 'BreadcrumbList',
    itemListElement: items.map(([name, target], i) => ({ '@type': 'ListItem', position: i + 1, name, item: abs(ctx, target) })),
  };
}

export function unitLd(ctx: PageContext, p: ProjectDetail, u: Unit, title: string): Record<string, unknown> {
  const kind = `${u.type?.en ?? ''} ${u.type?.value ?? ''}`.toLowerCase();
  const type = /apartment|studio|penthouse|duplex|شقة|بنتهاوس|دبلكس|استوديو/.test(kind) ? 'Apartment'
    : /villa|townhouse|house|فيلا|تاون/.test(kind) ? 'SingleFamilyResidence' : 'Accommodation';
  const url = abs(ctx, { kind: 'unit', slug: p.slug, ref: u.ref });
  return strip({
    '@context': 'https://schema.org', '@type': type, name: title, url,
    floorSize: u.area ? { '@type': 'QuantitativeValue', value: u.area, unitCode: 'MTK' } : undefined,
    numberOfRooms: u.bedrooms ?? undefined, numberOfBathroomsTotal: u.bathrooms ?? undefined,
    containedInPlace: { '@type': 'Residence', name: ctx.lang === 'en' ? p.name.en || p.name.ar : p.name.ar || p.name.en, url: abs(ctx, { kind: 'project', slug: p.slug }) },
    offers: u.price ? { '@type': 'Offer', price: u.price, priceCurrency: 'SAR', availability: 'https://schema.org/InStock', url } : undefined,
  });
}

function strip<T extends Record<string, unknown>>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined && v !== '' && !(Array.isArray(v) && !v.length))) as T;
}

/** Every page in both languages, each pointing at the other. Landing pages stay out. */
export function sitemapXml(site: SiteData, map: SitemapData, origin: string): string {
  const english = cleanSiteDraft(site.draft).english;
  const langs: SiteLang[] = english ? ['ar', 'en'] : ['ar'];
  const pages = map.pages ?? [];
  const fixed = new Set(pages.map((p) => p.kind));
  const entries: Array<{ target: LinkTarget; lastmod?: string }> = [
    { target: { kind: 'home' }, lastmod: pages.find((p) => p.kind === 'home')?.updated_at ?? site.updated_at },
    { target: { kind: 'projects' }, lastmod: site.updated_at },
    ...(pages.some((p) => p.kind === 'post') ? [{ target: { kind: 'news' } as LinkTarget, lastmod: site.updated_at }] : []),
    ...pages.filter((p) => p.kind !== 'home' && p.kind !== 'landing').map((p) => ({ target: pageTarget(p), lastmod: p.updated_at })),
    ...(['about', 'contact', 'privacy'] as const).filter((k) => !fixed.has(k)).map((k) => ({ target: { kind: 'page', page: k } as LinkTarget })),
    ...map.projects.flatMap((p) => [
      { target: { kind: 'project', slug: p.slug } as LinkTarget, lastmod: p.updated_at },
      ...p.units.map((u) => ({ target: { kind: 'unit', slug: p.slug, ref: u.ref } as LinkTarget, lastmod: u.updated_at })),
    ]),
  ];
  const urls = entries.flatMap(({ target, lastmod }) => langs.map((lang) => {
    const alternates = langs.length > 1
      ? langs.map((other) => `<xhtml:link rel="alternate" hreflang="${other}" href="${esc(`${origin}${pathFor(other, target)}`)}"/>`).join('') : '';
    const date = lastmod && !Number.isNaN(Date.parse(lastmod)) ? `<lastmod>${new Date(lastmod).toISOString().slice(0, 10)}</lastmod>` : '';
    return `<url><loc>${esc(`${origin}${pathFor(lang, target)}`)}</loc>${date}${alternates}</url>`;
  }));
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">${urls.join('')}</urlset>`;
}

export function robotsTxt(origin: string | null): string {
  return origin ? `User-agent: *\nAllow: /\nDisallow: /ar/owners\nDisallow: /en/owners\nDisallow: /ar/favorites\nDisallow: /en/favorites\n\nSitemap: ${origin}/sitemap.xml\n` : 'User-agent: *\nDisallow: /\n';
}
