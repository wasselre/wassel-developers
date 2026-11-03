/**
 * The frame of every public page: head (title, description, canonical and language
 * links, previews for shared links, structured data, the design, the company's tags),
 * the header and footer made from the company's menus, the phone action bar, the
 * consent notice, and the request form every block uses. Everything a customer sees
 * carries the company's own name, logo and colour; Wassel's name appears only in the
 * optional credit line.
 */
import {
  cleanSiteDraft, IMAGE_PATH, mediaKind, smallImage, SOCIAL_NAMES, type Bi, type Button, type FormField, type LeadKind, type LinkRef, type MenuItem, type SiteDraft,
} from '../../../src/lib/site/blocks.js';
import { phoneDigits, type SiteLang } from '../../../src/lib/site/settings.js';
import { esc, jsonScript } from './html.js';
import { leadError, t, type StringKey } from './i18n.js';
import { icon } from './icons.js';
import { richText } from './markdown.js';
import { pathFor, targetOf, type LinkTarget, type Route } from './routes.js';
import { SITE_SCRIPT } from './script.js';
import { SITE_CSS } from './styles.js';
import { tagMarkup } from './tags.js';
import { LOCAL_FONTS_CSS, themeCss } from './theme.js';
import type { PageDetail, PageRef, ProjectCard, ProjectDetail, SiteData } from './types.js';

export interface PageContext {
  lang: SiteLang;
  site: SiteData;
  /** The site-wide draft of the release on show, cleaned. */
  draft: SiteDraft;
  /** '' on the company's domain, '/site' in a staff preview. */
  base: string;
  /** The origin pages name as their own: the primary domain, or the address in use. */
  origin: string;
  preview: boolean;
  /** Inside the builder: blocks are outlined and chosen by a click; links lead nowhere. */
  editor: boolean;
  /** Public addresses of the company-public bucket (the logo) and the site's own files, ending in '/'. */
  storageBase: string;
  mediaBase: string;
  route: Route;
  query: URLSearchParams;
  now: Date;
  page?: PageDetail;
  project?: ProjectDetail;
  /** Structured data blocks add while they render (questions and answers). */
  ld: unknown[];
  /** The page's one main heading has been printed. */
  h1: boolean;
}

export const contextDraft = (site: SiteData): SiteDraft => cleanSiteDraft(site.draft);

// ---------------------------------------------------------------- words
/** A company text in the page's language. English pages never show Arabic in its place. */
export const pick = (ctx: Pick<PageContext, 'lang'>, b: Bi | undefined | null): string =>
  !b ? '' : ctx.lang === 'en' ? (b.en ?? '').trim() : ((b.ar ?? '').trim() || (b.en ?? '').trim());
/** A name in either language, preferring the page's. */
export const pickAny = (ctx: Pick<PageContext, 'lang'>, b: Bi | undefined | null): string =>
  !b ? '' : ctx.lang === 'en' ? (b.en || b.ar || '').trim() : (b.ar || b.en || '').trim();

export const companyName = (ctx: PageContext): string => {
  const c = ctx.site.company;
  return (ctx.lang === 'en' ? c.name_en || c.name_ar || c.legal_name_en || c.legal_name_ar : c.name_ar || c.name_en || c.legal_name_ar || c.legal_name_en) || '';
};
export const legalName = (ctx: PageContext): string => {
  const c = ctx.site.company;
  return (ctx.lang === 'en' ? c.legal_name_en || c.legal_name_ar : c.legal_name_ar || c.legal_name_en) || companyName(ctx);
};
export const projectName = (ctx: PageContext, p: Pick<ProjectCard, 'name'>): string => pickAny(ctx, p.name);
export const englishOn = (ctx: PageContext): boolean => ctx.draft.english !== false;

// ---------------------------------------------------------------- files
export const logoUrl = (ctx: PageContext): string => {
  const path = ctx.site.company.logo_path;
  return path && /^logo\/[0-9a-f-]{36}\.(png|jpg|webp)$/.test(path) ? `${ctx.storageBase}${path}` : '';
};
/** A file of the site (photo, PDF, video), or '' when the stored name is not one. */
export const mediaUrl = (ctx: PageContext, path: string | null | undefined): string => (path && mediaKind(path) ? `${ctx.mediaBase}${path}` : '');

export interface ImgOptions { alt?: string; cls?: string; eager?: boolean; sizes?: string; small?: boolean }
/** A photo with its small copy for phones and cards. */
export function img(ctx: PageContext, path: string | null | undefined, o: ImgOptions = {}): string {
  if (!path || !IMAGE_PATH.test(path)) return '';
  const full = `${ctx.mediaBase}${path}`;
  const sm = smallImage(path);
  const src = o.small && sm ? `${ctx.mediaBase}${sm}` : full;
  const srcset = sm ? ` srcset="${esc(`${ctx.mediaBase}${sm} 800w, ${full} 2000w`)}" sizes="${esc(o.sizes ?? '(max-width: 800px) 100vw, 1200px')}"` : '';
  return `<img src="${esc(src)}"${srcset} alt="${esc(o.alt ?? '')}"${o.cls ? ` class="${o.cls}"` : ''}${o.eager ? ' fetchpriority="high"' : ' loading="lazy"'} decoding="async">`;
}

// ---------------------------------------------------------------- links
export const link = (ctx: PageContext, target: LinkTarget, lang: SiteLang = ctx.lang): string => pathFor(lang, target, ctx.base);

export function pageTarget(p: Pick<PageRef, 'kind' | 'slug'>): LinkTarget {
  switch (p.kind) {
    case 'home': return { kind: 'home' };
    case 'about': case 'contact': case 'privacy': case 'terms': return { kind: 'page', page: p.kind };
    case 'post': return { kind: 'post', slug: p.slug };
    default: return { kind: 'custom', slug: p.slug };
  }
}

export const whatsappDigits = (ctx: PageContext): string => phoneDigits(ctx.draft.whatsapp || ctx.site.company.phone);
export function whatsappLink(ctx: PageContext, subject: string): string {
  const digits = whatsappDigits(ctx);
  return digits ? `https://wa.me/${digits}?text=${encodeURIComponent(t(ctx.lang, 'whatsappText', { subject }))}` : '';
}
export function phoneLink(ctx: PageContext): string {
  const digits = phoneDigits(ctx.site.company.phone);
  return digits ? `tel:+${digits}` : '';
}

/** Where a builder link leads on this page; '' when it leads nowhere (a page that is not published). */
export function hrefOf(ctx: PageContext, ref: LinkRef | null | undefined, subject = ''): string {
  if (!ref) return '';
  switch (ref.type) {
    case 'system':
      switch (ref.page) {
        case 'home': return link(ctx, { kind: 'home' });
        case 'projects': return link(ctx, { kind: 'projects' });
        case 'news': return link(ctx, { kind: 'news' });
        case 'favorites': return link(ctx, { kind: 'favorites' });
        case 'owners': return ctx.site.features.owners ? link(ctx, { kind: 'owners' }) : '';
        case 'book': return link(ctx, { kind: 'book' });
        default: return link(ctx, { kind: 'page', page: ref.page });
      }
    case 'page': {
      const p = ctx.site.pages.find((x) => x.id === ref.id);
      return p ? link(ctx, pageTarget(p)) : '';
    }
    case 'post': {
      const p = ctx.site.posts.find((x) => x.id === ref.id);
      return p ? link(ctx, { kind: 'post', slug: p.slug }) : '';
    }
    case 'project': {
      const p = ctx.site.projects.find((x) => x.id === ref.id);
      return p ? link(ctx, { kind: 'project', slug: p.slug }) : '';
    }
    case 'url': return ref.url;
    case 'section': return ref.id === 'lead' || ref.id === 'form' ? '#lead' : ['units', 'booking', 'plan'].includes(ref.id) ? `#${ref.id}` : `#b-${ref.id}`;
    case 'whatsapp': return whatsappLink(ctx, subject || companyName(ctx));
    case 'phone': return phoneLink(ctx);
    case 'email': return ctx.site.company.email ? `mailto:${ctx.site.company.email}` : '';
  }
}

const external = (href: string) => /^https:\/\//.test(href);
export function anchor(href: string, inner: string, attrs = ''): string {
  return `<a href="${esc(href)}"${external(href) ? ' rel="noopener" target="_blank"' : ''}${attrs ? ` ${attrs}` : ''}>${inner}</a>`;
}

/** A builder button; one that leads nowhere is left out. */
export function buttonHtml(ctx: PageContext, b: Button, subject = ''): string {
  const href = hrefOf(ctx, b.link, subject);
  const label = pick(ctx, b.label) || (b.link.type === 'whatsapp' ? t(ctx.lang, 'whatsapp') : b.link.type === 'phone' ? t(ctx.lang, 'call') : '');
  if (!href || !label) return '';
  const ic = b.link.type === 'whatsapp' ? icon('whatsapp', 20) : b.link.type === 'phone' ? icon('phone', 20) : '';
  const track = b.link.type === 'whatsapp' ? ' data-track="whatsapp"' : b.link.type === 'phone' ? ' data-track="call"' : '';
  return anchor(href, `${ic}<span>${esc(label)}</span>`, `class="btn btn-${b.style}"${track}`);
}
export const buttons = (ctx: PageContext, list: Button[] | undefined, subject = ''): string => {
  const html = (list ?? []).map((b) => buttonHtml(ctx, b, subject)).join('');
  return html ? `<div class="btns">${html}</div>` : '';
};

/** Rich text with links that stay on this site or go to https addresses. */
export function rich(ctx: PageContext, b: Bi | undefined): string {
  const source = pick(ctx, b);
  if (!source) return '';
  return richText(source, {
    resolve: (href) => {
      if (/^https:\/\/[^\s"'<>]+$/.test(href) || /^mailto:[^\s"'<>]+$/.test(href) || /^tel:\+?[0-9]{6,15}$/.test(href)) return href;
      if (/^\/(ar|en)(\/[a-z0-9\-/]*)?$/.test(href)) return `${ctx.base}${href}`;
      if (/^#[a-z0-9-]{1,40}$/.test(href)) return href;
      return null;
    },
  });
}

// ---------------------------------------------------------------- header and footer
function defaultMenu(ctx: PageContext): string {
  const r = ctx.route;
  const items: Array<[string, LinkTarget, boolean]> = [
    [t(ctx.lang, 'home'), { kind: 'home' }, r.kind === 'home'],
    [t(ctx.lang, 'projects'), { kind: 'projects' }, r.kind === 'projects' || r.kind === 'project' || r.kind === 'unit'],
    ...(ctx.site.posts.length ? [[t(ctx.lang, 'news'), { kind: 'news' }, r.kind === 'news' || r.kind === 'post'] as [string, LinkTarget, boolean]] : []),
    [t(ctx.lang, 'about'), { kind: 'page', page: 'about' }, r.kind === 'page' && r.page === 'about'],
    [t(ctx.lang, 'contact'), { kind: 'page', page: 'contact' }, r.kind === 'page' && r.page === 'contact'],
  ];
  return items.map(([label, target, active]) => `<a href="${esc(link(ctx, target))}"${active ? ' aria-current="page"' : ''}>${esc(label)}</a>`).join('');
}

function menuItems(ctx: PageContext, items: MenuItem[]): string {
  const here = `${ctx.base}${currentPath(ctx)}`;
  return items.map((m) => {
    const href = hrefOf(ctx, m.link);
    const label = pick(ctx, m.label);
    if (!label) return '';
    const kids = (m.children ?? []).map((c) => {
      const h = hrefOf(ctx, c.link), l = pick(ctx, c.label);
      return h && l ? anchor(h, esc(l)) : '';
    }).join('');
    if (kids) return `<div class="dd"><button type="button" class="dd-t" aria-expanded="false">${esc(label)}</button><div class="dd-m">${href ? anchor(href, esc(label)) : ''}${kids}</div></div>`;
    return href ? anchor(href, esc(label), href === here ? 'aria-current="page"' : '') : '';
  }).join('');
}

function logoMark(ctx: PageContext, href: string): string {
  const name = companyName(ctx);
  const logo = logoUrl(ctx);
  return `<a class="logo" href="${esc(href)}">${logo ? `<img src="${esc(logo)}" alt="${esc(name)}" width="160" height="40">` : `<span>${esc(name)}</span>`}</a>`;
}

function header(ctx: PageContext, bare: boolean): string {
  const { lang, draft } = ctx;
  const nav = draft.menus.header.length ? menuItems(ctx, draft.menus.header) : defaultMenu(ctx);
  const other: SiteLang = lang === 'ar' ? 'en' : 'ar';
  const here = targetOf(ctx.route);
  const langLink = englishOn(ctx) && here
    ? `<a class="lang" href="${esc(link(ctx, here, other))}" lang="${other}" hreflang="${other}" aria-label="${esc(t(lang, 'otherLang'))}"><span class="ll" aria-hidden="true">${esc(t(lang, 'otherLang'))}</span><span class="ls" aria-hidden="true">${esc(t(lang, 'otherLangShort'))}</span></a>` : '';
  const cta = (draft.menus.cta ? buttonHtml(ctx, { ...draft.menus.cta, style: 'primary' }) : '')
    || anchor(ctaHref(ctx), `<span>${esc(t(lang, 'registerInterest'))}</span>`, 'class="btn btn-primary"');
  const fav = `<a class="fav-link" href="${esc(link(ctx, { kind: 'favorites' }))}" aria-label="${esc(t(lang, 'favorites'))}">${icon('heart', 22)}<span class="fav-n" data-fav-count hidden></span></a>`;
  const a = draft.menus.announcement;
  const announcement = a && pick(ctx, a.text)
    ? `<div class="ann">${hrefOf(ctx, a.link) ? anchor(hrefOf(ctx, a.link), esc(pick(ctx, a.text))) : esc(pick(ctx, a.text))}</div>` : '';
  if (bare) return `${announcement}<header class="hdr hdr-bare"><div class="wrap">${logoMark(ctx, link(ctx, { kind: 'home' }))}<div class="hdr-end">${langLink}</div></div></header>`;
  return `${announcement}<header class="hdr" data-hdr><div class="wrap">${logoMark(ctx, link(ctx, { kind: 'home' }))}
<nav class="nav" aria-label="${esc(t(lang, 'menu'))}">${nav}</nav><div class="hdr-end">${fav}${langLink}<span class="hdr-cta">${cta}</span>
<button type="button" class="burger" aria-expanded="false" aria-controls="mnav" aria-label="${esc(t(lang, 'menu'))}"><span></span><span></span><span></span></button></div>
</div><nav class="mnav" id="mnav" aria-label="${esc(t(lang, 'menu'))}" hidden>${nav}${cta}</nav></header>`;
}

/** Where "register your interest" goes: the form on this page when it has one, else the contact page. */
function ctaHref(ctx: PageContext): string {
  if (ctx.route.kind === 'unit' || ctx.route.kind === 'book') return '#lead';
  if (ctx.route.kind === 'project') return !ctx.project?.blocks || ctx.project.blocks.some((b) => b.type === 'p_form' && !b.hidden) ? '#lead' : link(ctx, { kind: 'page', page: 'contact' });
  return (ctx.page?.blocks ?? []).some((b) => (b.type === 'form' || b.type === 'booking' || (b.type === 'contact' && b.props.form === true)) && !b.hidden)
    ? '#lead' : link(ctx, { kind: 'page', page: 'contact' });
}

function footer(ctx: PageContext, bare: boolean): string {
  const { site, lang, draft } = ctx;
  const c = site.company;
  const year = ctx.now.getUTCFullYear();
  const legal = `<div class="legal"><div class="wrap"><span>© ${year} ${esc(legalName(ctx))}. ${esc(t(lang, 'allRights'))}.</span>
${c.registration ? `<span>${esc(t(lang, 'registration'))}: <span dir="ltr">${esc(c.registration)}</span></span>` : ''}
<a href="${esc(link(ctx, { kind: 'page', page: 'privacy' }))}">${esc(t(lang, 'privacy'))}</a>${site.pages.some((p) => p.kind === 'terms') ? `<a href="${esc(link(ctx, { kind: 'page', page: 'terms' }))}">${esc(t(lang, 'terms'))}</a>` : ''}
${draft.credit_line ? `<span>${esc(t(lang, 'madeWith'))}</span>` : ''}</div></div>`;
  if (bare) return `<footer class="ftr ftr-bare">${legal}</footer>`;
  const about = pick(ctx, draft.footer_text) || pick(ctx, draft.tagline);
  const address = lang === 'en' ? c.address_en || c.address_ar : c.address_ar || c.address_en;
  const hours = pick(ctx, draft.hours);
  const tel = phoneLink(ctx);
  const wa = whatsappLink(ctx, companyName(ctx));
  const social = Object.entries(draft.social).map(([key, url]) => (url ? anchor(url, esc(SOCIAL_NAMES[key as keyof typeof SOCIAL_NAMES] ?? key)) : '')).join('');
  const contact = [
    tel ? `<li><a href="${esc(tel)}" dir="ltr" data-track="call">${esc(c.phone)}</a></li>` : '',
    wa ? `<li>${anchor(wa, esc(t(lang, 'whatsapp')), 'data-track="whatsapp"')}</li>` : '',
    c.email ? `<li><a href="mailto:${esc(c.email)}">${esc(c.email)}</a></li>` : '',
    address ? `<li>${esc(address)}</li>` : '',
    hours ? `<li>${esc(t(lang, 'hours'))}: ${esc(hours)}</li>` : '',
  ].join('');
  const columns = draft.menus.footer.length
    ? draft.menus.footer.map((col) => `<div><h3>${esc(pick(ctx, col.title))}</h3><ul>${col.items.map((m) => {
      const h = hrefOf(ctx, m.link), l = pick(ctx, m.label);
      return h && l ? `<li>${anchor(h, esc(l))}</li>` : '';
    }).join('')}</ul></div>`).join('')
    : `<div><h3>${esc(t(lang, 'projects'))}</h3><ul>${site.projects.slice(0, 6).map((p) => `<li><a href="${esc(link(ctx, { kind: 'project', slug: p.slug }))}">${esc(projectName(ctx, p))}</a></li>`).join('')}<li><a href="${esc(link(ctx, { kind: 'projects' }))}">${esc(t(lang, 'allProjects'))}</a></li></ul></div>
<div><h3>${esc(companyName(ctx))}</h3><ul><li><a href="${esc(link(ctx, { kind: 'page', page: 'about' }))}">${esc(t(lang, 'about'))}</a></li>${site.posts.length ? `<li><a href="${esc(link(ctx, { kind: 'news' }))}">${esc(t(lang, 'news'))}</a></li>` : ''}${site.features.booking.enabled ? `<li><a href="${esc(link(ctx, { kind: 'book' }))}">${esc(t(lang, 'book'))}</a></li>` : ''}${site.features.owners ? `<li><a href="${esc(link(ctx, { kind: 'owners' }))}">${esc(t(lang, 'owners'))}</a></li>` : ''}</ul></div>`;
  return `<footer class="ftr"><div class="wrap ftr-grid">
<div>${logoMark(ctx, link(ctx, { kind: 'home' }))}${about ? `<p class="ftr-about">${esc(about)}</p>` : ''}${social ? `<div class="social">${social}</div>` : ''}</div>
${columns}
<div><h3>${esc(t(lang, 'contact'))}</h3><ul>${contact}<li><a href="${esc(link(ctx, { kind: 'page', page: 'contact' }))}">${esc(t(lang, 'formTitleContact'))}</a></li></ul></div>
</div>${legal}</footer>`;
}

/** The bar of quick actions at the bottom of phone screens. */
function phoneBar(ctx: PageContext, subject: string): string {
  if (!ctx.draft.menus.phone_bar) return '';
  const tel = phoneLink(ctx);
  const wa = whatsappLink(ctx, subject);
  const book = ctx.site.features.booking.enabled && ctx.route.kind !== 'book' && ctaHref(ctx) !== '#lead'
    ? `<a href="${esc(link(ctx, { kind: 'book' }))}">${icon('calendar', 20)}<span>${esc(t(ctx.lang, 'book'))}</span></a>`
    : `<a href="${esc(ctaHref(ctx))}">${icon('hand', 20)}<span>${esc(t(ctx.lang, 'registerInterest'))}</span></a>`;
  return `<nav class="pbar" aria-label="${esc(t(ctx.lang, 'contact'))}">${tel ? `<a href="${esc(tel)}" data-track="call">${icon('phone', 20)}<span>${esc(t(ctx.lang, 'call'))}</span></a>` : ''}${wa ? anchor(wa, `${icon('whatsapp', 20)}<span>${esc(t(ctx.lang, 'whatsapp'))}</span>`, 'class="pbar-wa" data-track="whatsapp"') : ''}${book}</nav>`;
}

// ---------------------------------------------------------------- the document
export interface DocOptions {
  title: string;
  description: string;
  /** Which page this is, for the canonical and language links; null for pages with none (404). */
  target: LinkTarget | null;
  image?: string;
  jsonLd?: unknown[];
  body: string;
  view?: { name: string; kind: 'project' | 'unit' };
  noindex?: boolean;
  /** Holding and gate pages: no header, footer or tags. */
  bare?: boolean;
  /** Landing pages: logo only, so the form is the way on. */
  hideNav?: boolean;
  /** What the visit counter records for this page. */
  meta?: { page: string; project_id?: string; unit_id?: string };
}

export function renderDocument(ctx: PageContext, o: DocOptions): string {
  const { lang, site, draft } = ctx;
  const dir = lang === 'ar' ? 'rtl' : 'ltr';
  const theme = themeCss(draft.theme, site.company.primary_color);
  const name = companyName(ctx);
  const canonical = o.target ? `${ctx.origin}${pathFor(lang, o.target)}` : '';
  const alternates = o.target && !ctx.preview
    ? [`<link rel="alternate" hreflang="ar" href="${esc(`${ctx.origin}${pathFor('ar', o.target)}`)}">`,
      englishOn(ctx) ? `<link rel="alternate" hreflang="en" href="${esc(`${ctx.origin}${pathFor('en', o.target)}`)}">` : '',
      `<link rel="alternate" hreflang="x-default" href="${esc(`${ctx.origin}${pathFor(draft.default_lang === 'en' && englishOn(ctx) ? 'en' : 'ar', o.target)}`)}">`].join('')
    : '';
  const image = o.image || mediaUrl(ctx, draft.share_image) || logoUrl(ctx);
  const consent = draft.consent.enabled;
  const tags = ctx.preview || o.bare ? { head: '', body: '', any: false } : tagMarkup(site.tags, { view: o.view, consent });
  const logo = logoUrl(ctx);
  const robots = o.noindex || ctx.preview ? '<meta name="robots" content="noindex,nofollow">' : '';
  const subject = o.view?.name ?? name;
  const ld = [...(o.jsonLd ?? []), ...ctx.ld];
  const words: StringKey[] = ['copied', 'saved', 'save', 'sending', 'noSlots', 'slotsLoading', 'slotsPreview', 'remove', 'ended', 'currency', 'perMonth', 'sqm',
    'savedEmpty', 'chooseTime', 'visitBooked', 'addToCalendar', 'downloadReady', 'price', 'area', 'bedrooms', 'floor', 'status', 'compare', 'viewUnit',
    'days', 'hoursShort', 'minutes', 'seconds', 'yourChoice', 'savedNote'];
  const config = {
    lang, preview: ctx.preview, editor: ctx.editor, base: ctx.base, media: ctx.mediaBase,
    analytics: site.features.analytics && !ctx.preview && site.published,
    page: o.meta?.page ?? 'other', project_id: o.meta?.project_id, unit_id: o.meta?.unit_id,
    t: Object.fromEntries(words.map((k) => [k, t(lang, k)])),
    failed: t(lang, 'err_failed'),
  };
  const consentBar = consent && tags.any
    ? `<div class="consent" data-consent hidden role="dialog" aria-live="polite"><p>${esc(pick(ctx, draft.consent.text) || t(lang, 'consentDefault'))}</p><div class="btns"><button type="button" class="btn btn-primary" data-consent-yes>${esc(t(lang, 'accept'))}</button><button type="button" class="btn btn-secondary" data-consent-no>${esc(t(lang, 'decline'))}</button></div></div>`
    : '';
  const wa = whatsappLink(ctx, subject);
  return `<!doctype html><html lang="${lang}" dir="${dir}"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(o.title)}</title><meta name="description" content="${esc(o.description)}">${robots}
${canonical && !ctx.preview ? `<link rel="canonical" href="${esc(canonical)}">` : ''}${alternates}
<meta property="og:type" content="website"><meta property="og:site_name" content="${esc(name)}"><meta property="og:title" content="${esc(o.title)}">
<meta property="og:description" content="${esc(o.description)}">${canonical ? `<meta property="og:url" content="${esc(canonical)}">` : ''}
${image ? `<meta property="og:image" content="${esc(image)}"><meta name="twitter:card" content="summary_large_image">` : '<meta name="twitter:card" content="summary">'}
<meta property="og:locale" content="${lang === 'ar' ? 'ar_SA' : 'en_US'}"><meta name="theme-color" content="${theme.brand}">
${logo ? `<link rel="icon" href="${esc(logo)}"><link rel="apple-touch-icon" href="${esc(logo)}">` : ''}
${theme.preload ? `<link rel="preload" href="${theme.preload}" as="font" type="font/woff2" crossorigin>` : ''}${theme.fontLinks}
<style>${theme.css}${LOCAL_FONTS_CSS}${SITE_CSS}</style>
${ld.map((item) => `<script type="application/ld+json">${jsonScript(item)}</script>`).join('')}
${tags.head}</head><body class="${theme.classes}${ctx.editor ? ' is-editor' : ''}${o.hideNav ? ' is-landing' : ''}">${tags.body}
${o.bare ? o.body : `<a class="skip" href="#main">${esc(t(lang, 'skip'))}</a>
${ctx.preview && !ctx.editor ? `<div class="banner" role="note">${esc(t(lang, 'previewBanner'))}</div>` : ''}${header(ctx, !!o.hideNav)}
<main id="main">${o.body}</main>${footer(ctx, !!o.hideNav)}
${phoneBar(ctx, subject)}${wa ? anchor(wa, icon('whatsapp', 26), `class="fab" aria-label="${esc(t(lang, 'whatsapp'))}" data-track="whatsapp"`) : ''}
${consentBar}<div class="lb" data-lb hidden role="dialog" aria-modal="true" aria-label="${esc(t(lang, 'gallery'))}"><button type="button" class="lb-x" data-lb-close aria-label="${esc(t(lang, 'close'))}">${icon('close', 26)}</button><button type="button" class="lb-p" data-lb-prev aria-label="‹">${icon('prev', 30)}</button><img alt=""><button type="button" class="lb-n" data-lb-next aria-label="›">${icon('next', 30)}</button></div>`}
<script>window.__site=${jsonScript(config)};${SITE_SCRIPT}</script></body></html>`;
}

// ---------------------------------------------------------------- the request form
export interface FormOptions {
  kinds: LeadKind[];
  project?: string;
  unit?: string;
  subject: string;
  title?: string;
  text?: string;
  fields?: FormField[];
  /** Projects to choose from (the contact page, a general form). */
  choices?: ProjectCard[];
  /** A "download after a form" request: the file it unlocks. */
  document?: string;
  button?: string;
  success?: string;
  /** Offer open visit times when the visitor asks for a visit. */
  booking?: boolean;
  /** The element id, for links to the form; the page's first form is #lead. */
  id?: string;
  pageId?: string;
}

const KIND_LABEL: Record<LeadKind, StringKey> = {
  interest: 'kindInterest', visit: 'kindVisit', callback: 'kindCallback', contact: 'formTitleContact', brochure: 'downloadGated', reservation: 'kindReservation',
};

export function leadForm(ctx: PageContext, o: FormOptions): string {
  const { lang } = ctx;
  const id = o.id ?? 'lead';
  const success = o.success || (o.kinds[0] === 'reservation' ? t(lang, 'reserveSent') : t(lang, 'sent'));
  if (ctx.query.get('sent') === '1' && id === 'lead') return `<p class="msg msg-ok" role="status" id="${esc(id)}">${esc(success)}</p>`;
  const error = id === 'lead' ? ctx.query.get('error') : null;
  const kinds = o.kinds.length ? o.kinds : ['interest' as LeadKind];
  const kindPicker = kinds.length > 1
    ? `<fieldset class="kinds"><legend class="sr">${esc(t(lang, 'type'))}</legend>${kinds.map((k, i) => `<label><input type="radio" name="kind" value="${k}"${i === 0 ? ' checked' : ''}><span>${esc(t(lang, KIND_LABEL[k]))}</span></label>`).join('')}</fieldset>`
    : `<input type="hidden" name="kind" value="${kinds[0]}">`;
  const projectSelect = (list: ProjectCard[]) => `<label class="field">${esc(t(lang, 'projectOptional'))}<select name="project"><option value="">—</option>${list.map((p) => `<option value="${esc(p.slug)}">${esc(projectName(ctx, p))}</option>`).join('')}</select></label>`;
  const fields = new Set<FormField>(o.fields ?? ['email', 'time']);
  const choices = o.choices?.length ? projectSelect(o.choices)
    : o.project ? `<input type="hidden" name="project" value="${esc(o.project)}">`
      : fields.has('project') && ctx.site.projects.length ? projectSelect(ctx.site.projects) : '';
  const unit = o.unit ? `<input type="hidden" name="unit" value="${esc(o.unit)}">` : '';
  const extra = [
    fields.has('unit_type') ? `<label class="field">${esc(t(lang, 'unitTypeQ'))}<input name="f_unit_type" maxlength="60"></label>` : '',
    fields.has('bedrooms') ? `<label class="field">${esc(t(lang, 'bedroomsQ'))}<select name="f_bedrooms"><option value="">${esc(t(lang, 'choose'))}</option>${['1', '2', '3', '4', '5+'].map((n) => `<option>${n}</option>`).join('')}</select></label>` : '',
    fields.has('budget') ? `<label class="field">${esc(t(lang, 'budget'))}<input name="f_budget" inputmode="numeric" maxlength="40" dir="ltr"></label>` : '',
    fields.has('financing') ? `<label class="field">${esc(t(lang, 'financing'))}<select name="f_financing"><option value="">${esc(t(lang, 'choose'))}</option><option value="cash">${esc(t(lang, 'cash'))}</option><option value="finance">${esc(t(lang, 'finance'))}</option><option value="unsure">${esc(t(lang, 'notSure'))}</option></select></label>` : '',
    fields.has('city') ? `<label class="field">${esc(t(lang, 'city'))}<input name="f_city" maxlength="60"></label>` : '',
    fields.has('email') ? `<label class="field">${esc(t(lang, 'email'))}<input name="email" type="email" autocomplete="email" dir="ltr" maxlength="200"></label>` : '',
    fields.has('time') ? `<label class="field">${esc(t(lang, 'preferredTime'))}<select name="preferred_time"><option value="">${esc(t(lang, 'anyTime'))}</option><option value="morning">${esc(t(lang, 'morning'))}</option><option value="afternoon">${esc(t(lang, 'afternoon'))}</option><option value="evening">${esc(t(lang, 'evening'))}</option></select></label>` : '',
    fields.has('message') || kinds.includes('contact') ? `<label class="field">${esc(t(lang, 'message'))}<textarea name="message" maxlength="1000" rows="3"></textarea></label>` : '',
  ].join('');
  const place = pick(ctx, ctx.site.features.booking.place);
  const booking = o.booking && kinds.includes('visit') && ctx.site.features.booking.enabled
    ? `<div class="slots" data-slots${kinds[0] === 'visit' ? '' : ' hidden'}><p class="slots-h">${esc(t(lang, 'chooseDay'))}</p><div class="days" data-days role="listbox"></div><div class="times" data-times role="listbox"></div>
<p class="note">${esc(t(lang, 'visitNote'))}${place ? ` ${esc(t(lang, 'visitPlace'))}: ${esc(place)}` : ''}</p><input type="hidden" name="visit_at" value=""></div>` : '';
  const head = `${o.title ? `<h2 class="f-h">${esc(o.title)}</h2>` : ''}${o.text ? `<p class="muted">${esc(o.text)}</p>` : ''}`;
  return `<form class="leadf" id="${esc(id)}" method="post" action="/api/site" data-subject="${esc(o.subject)}" data-sent="${esc(success)}"${ctx.preview ? ' data-preview="1"' : ''}>
${head}<input type="hidden" name="action" value="lead"><input type="hidden" name="lang" value="${lang}"><input type="hidden" name="page_path" value="${esc(currentPath(ctx))}">${o.pageId ? `<input type="hidden" name="page_id" value="${esc(o.pageId)}">` : ''}${o.document ? `<input type="hidden" name="document" value="${esc(o.document)}">` : ''}
${kindPicker}${choices}${unit}${booking}
<label class="field">${esc(t(lang, 'name'))}<input name="name" required minlength="2" maxlength="120" autocomplete="name"></label>
<label class="field">${esc(t(lang, 'phone'))}<input name="phone" type="tel" required inputmode="tel" autocomplete="tel" dir="ltr" maxlength="20" placeholder="05XXXXXXXX"></label>
${extra}
<label class="hp" aria-hidden="true">Website<input name="website" tabindex="-1" autocomplete="off"></label>
<label class="check"><input type="checkbox" name="consent_contact" value="true" required><span>${esc(t(lang, 'consentContact', { company: companyName(ctx) || '' }))}</span></label>
<label class="check"><input type="checkbox" name="consent_marketing" value="true"><span>${esc(t(lang, 'consentMarketing'))}</span></label>
<p class="msg msg-err" role="alert"${error ? '' : ' hidden'}>${error ? esc(leadError(lang, error)) : ''}</p>
<button class="btn btn-primary btn-wide" type="submit">${esc(o.button || (o.document ? t(lang, 'download') : t(lang, 'send')))}</button>
<p class="note">${ctx.preview ? esc(t(lang, 'previewForm')) : `${esc(t(lang, 'privacyNote'))} <a href="${esc(link(ctx, { kind: 'page', page: 'privacy' }))}">${esc(t(lang, 'privacy'))}</a>`}</p>
</form>`;
}

/** The path of the page being rendered, as the customer sees it. */
export function currentPath(ctx: PageContext): string {
  const target = targetOf(ctx.route);
  return target ? pathFor(ctx.lang, target) : `/${ctx.lang}`;
}

/** WhatsApp and call buttons for a subject. */
export function contactButtons(ctx: PageContext, subject: string): string {
  const wa = whatsappLink(ctx, subject);
  const tel = phoneLink(ctx);
  return wa || tel ? `<div class="btns">${wa ? anchor(wa, `${icon('whatsapp', 20)}<span>${esc(t(ctx.lang, 'whatsapp'))}</span>`, 'class="btn btn-whatsapp" data-track="whatsapp"') : ''}${tel ? `<a class="btn btn-secondary" href="${esc(tel)}" data-track="call">${icon('phone', 20)}<span>${esc(t(ctx.lang, 'call'))}</span></a>` : ''}</div>` : '';
}
