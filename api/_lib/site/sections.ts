/**
 * The builder's blocks as HTML (src/lib/site/blocks.ts says what each holds). Every
 * stored value is cleaned again (cleanBlocks) before it reaches here, every text is
 * escaped, and a block with nothing to show prints nothing on the site; in the builder
 * it shows a hint instead, so an empty block can still be found and filled.
 *
 * Project blocks (p_*) read the project's live facts from ctx.project.
 */
import type { Block, Bi, Button, FormField, LeadKind } from '../../../src/lib/site/blocks.js';
import { area, areaRange, dayDate, hasArabic, labelOf, monthlyPayment, monthYear, num, ofTotal, percent, placeText, price, range } from './format.js';
import { esc } from './html.js';
import { stateLabel, t } from './i18n.js';
import { icon, type SiteIcon } from './icons.js';
import {
  anchor, buttons, companyName, contactButtons, img, leadForm, link, mediaUrl, phoneLink, pick, pickAny, projectName, rich, type PageContext,
} from './layout.js';
import type { PaymentPlan, ProjectCard, ProjectDetail, Row, Unit, UnitCard } from './types.js';

type P = Record<string, unknown>;
const bi = (v: unknown): Bi => (v && typeof v === 'object' ? (v as Bi) : { ar: '', en: '' });
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const nb = (v: unknown, d = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const arr = <T = P>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

interface RenderState { forms: number; index: number }

/** The heading and short text a block opens with. */
function head(ctx: PageContext, title: Bi | undefined, text?: Bi, center = false): string {
  const h = pick(ctx, title), p = pick(ctx, text);
  if (!h && !p) return '';
  return `<div class="bh${center ? ' center' : ''}">${h ? `<h2>${esc(h)}</h2>` : ''}${p ? `<p class="lead">${esc(p)}</p>` : ''}</div>`;
}

function section(ctx: PageContext, b: Block, inner: string, o: { full?: boolean; id?: string } = {}): string {
  if (!inner) return ctx.editor ? section(ctx, b, `<p class="empty">${esc(t(ctx.lang, 'emptyBlock'))}</p>`) : '';
  const cls = ['blk', `b-${b.type.replace(/_/g, '-')}`, b.bg ? `bg-${b.bg}` : '', b.space ? `sp-${b.space}` : '', b.hidden ? 'is-hidden' : ''].filter(Boolean).join(' ');
  return `<section class="${cls}" id="${esc(o.id ?? `b-${b.id}`)}"${ctx.editor ? ` data-block="${esc(b.id)}"` : ''}>${o.full ? inner : `<div class="wrap">${inner}</div>`}</section>`;
}

const formId = (s: RenderState, b: Block) => (s.forms++ === 0 ? 'lead' : `f-${b.id}`);
const slugOf = (ctx: PageContext, projectId: string): string | undefined => ctx.site.projects.find((p) => p.id === projectId)?.slug;

// ---------------------------------------------------------------- shared pieces
export function availabilityBadge(ctx: PageContext, p: ProjectCard): string {
  const { available, total } = p.counts;
  if (!total) return '';
  if (!available) return `<span class="badge s-sold">${esc(t(ctx.lang, 'soldOut'))}</span>`;
  return `<span class="badge s-available">${esc(t(ctx.lang, 'availableOf', { n: num(available), total: num(total) }))}</span>`;
}

function priceLine(ctx: PageContext, p: ProjectCard): string {
  if (p.price) return `${esc(t(ctx.lang, 'from'))} ${esc(price(ctx.lang, p.price.min))}`;
  if (p.counts.total && !p.counts.available) return '';
  return p.price_display === 'hidden' ? esc(t(ctx.lang, 'priceOnRequest')) : '';
}

export function projectCard(ctx: PageContext, p: ProjectCard): string {
  const name = projectName(ctx, p);
  const place = placeText(ctx.lang, p.place);
  const facts = [
    p.area ? `<span>${icon('ruler', 16)}${esc(areaRange(ctx.lang, p.area))}</span>` : '',
    p.bedrooms ? `<span>${icon('bed', 16)}${esc(range(ctx.lang, p.bedrooms, num))}</span>` : '',
    p.handover ? `<span>${icon('key', 16)}${esc(monthYear(ctx.lang, p.handover))}</span>` : '',
  ].join('');
  const priceText = priceLine(ctx, p);
  const cover = img(ctx, p.cover, { alt: name, small: true, sizes: '(max-width: 700px) 100vw, 400px' });
  return `<a class="card" href="${esc(link(ctx, { kind: 'project', slug: p.slug }))}" data-city="${esc(p.place?.city?.en ?? '')}">
<div class="ph">${cover || `<span>${esc(name)}</span>`}${availabilityBadge(ctx, p)}</div>
<div class="bd"><h3>${esc(name)}</h3>${place ? `<div class="muted">${icon('pin', 16)}${esc(place)}</div>` : ''}${facts ? `<div class="facts">${facts}</div>` : ''}
${priceText ? `<div class="price">${priceText}</div>` : ''}${p.progress != null && p.progress < 100 ? `<div class="bar" title="${esc(t(ctx.lang, 'progress'))}"><i style="width:${Math.max(2, Math.min(100, p.progress))}%"></i></div>` : ''}</div></a>`;
}

export function unitTitle(ctx: PageContext, u: Unit): string {
  const kind = labelOf(ctx.lang, u.type) || t(ctx.lang, 'unit');
  const id = u.model || u.number || u.code || '';
  return id ? `${kind} ${id}` : kind;
}

const stateBadge = (ctx: PageContext, u: Pick<Unit, 'state'>) => `<span class="badge s-${u.state}">${esc(stateLabel(ctx.lang, u.state))}</span>`;

function unitFacts(ctx: PageContext, u: Unit): string {
  return [
    u.area ? `<span>${icon('ruler', 16)}${esc(area(ctx.lang, u.area))}</span>` : '',
    u.bedrooms != null ? `<span>${icon('bed', 16)}${esc(num(u.bedrooms))}</span>` : '',
    u.bathrooms != null ? `<span>${icon('bath', 16)}${esc(num(u.bathrooms))}</span>` : '',
    u.floor ? `<span>${icon('elevator', 16)}${esc(labelOf(ctx.lang, u.floor))}</span>` : '',
  ].join('');
}

/** A unit as a card, inside its project or on its own (with the project's name and photo). */
export function unitCard(ctx: PageContext, u: Unit | UnitCard, slug: string): string {
  const card = u as UnitCard;
  const project = card.project;
  const cover = project?.cover ? img(ctx, project.cover, { alt: '', small: true, sizes: '(max-width: 700px) 100vw, 360px' }) : '';
  return `<a class="ucard" href="${esc(link(ctx, { kind: 'unit', slug, ref: u.ref }))}" data-state="${u.state}" data-bed="${u.bedrooms ?? ''}" data-type="${esc(u.type?.value ?? '')}">
${cover ? `<div class="ph sm">${cover}${stateBadge(ctx, u)}</div>` : ''}<div class="bd"><div class="row"><h3>${esc(unitTitle(ctx, u))}</h3>${cover ? '' : stateBadge(ctx, u)}</div>
${project ? `<div class="muted">${esc([pickAny(ctx, project.name), placeText(ctx.lang, project.place)].filter(Boolean).join(' — '))}</div>` : ''}
<div class="facts">${unitFacts(ctx, u)}</div>${u.price ? `<div class="price">${esc(price(ctx.lang, u.price))}</div>` : ''}</div></a>`;
}

function rows(ctx: PageContext, title: string, list: Row[] | undefined): string {
  const shown = (list ?? []).filter((r) => ctx.lang === 'ar' || !hasArabic(r.text));
  if (!shown.length) return '';
  const groups = new Map<string, Row[]>();
  for (const r of shown) {
    const g = r.group && (ctx.lang === 'ar' || !hasArabic(r.group)) ? r.group : '';
    groups.set(g, [...(groups.get(g) ?? []), r]);
  }
  return `<div class="rows"><h3>${esc(title)}</h3>${[...groups.entries()].map(([g, items]) => `${g ? `<p class="group">${esc(g)}</p>` : ''}<ul class="list">${items.map((r) => `<li><bdi>${esc(r.text)}</bdi>${r.detail && (ctx.lang === 'ar' || !hasArabic(r.detail)) ? ` <span class="muted">· <bdi>${esc(r.detail)}</bdi></span>` : ''}</li>`).join('')}</ul>`).join('')}</div>`;
}

const YOUTUBE = /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/;
const VIMEO = /vimeo\.com\/(?:video\/)?(\d{6,12})/;
export function videoEmbed(url: string): { embed: string; thumb?: string } | null {
  const y = YOUTUBE.exec(url);
  if (y) return { embed: `https://www.youtube-nocookie.com/embed/${y[1]}?autoplay=1&rel=0&playsinline=1`, thumb: `https://i.ytimg.com/vi/${y[1]}/hqdefault.jpg` };
  const v = VIMEO.exec(url);
  if (v) return { embed: `https://player.vimeo.com/video/${v[1]}?autoplay=1` };
  return null;
}

/** A frame that loads only when the visitor asks for it: faster pages, no third-party request before. */
function facade(ctx: PageContext, o: { embed: string; label: string; poster?: string; thumb?: string; tall?: boolean; track: 'video' | 'tour' }): string {
  const bg = o.poster ? img(ctx, o.poster, { alt: '' }) : o.thumb ? `<img src="${esc(o.thumb)}" alt="" loading="lazy" decoding="async">` : '';
  return `<button type="button" class="facade${o.tall ? ' tall' : ''}" data-embed="${esc(o.embed)}" data-track="${o.track}" aria-label="${esc(o.label)}">${bg}<span class="play">${icon('play', 44)}<b>${esc(o.label)}</b></span></button>`;
}

function mapFacade(ctx: PageContext, lat: number, lng: number, zoom: number, label: string): string {
  const d = 0.6 / 2 ** (Math.max(3, Math.min(18, zoom)) - 10);
  const box = [lng - d, lat - d / 1.6, lng + d, lat + d / 1.6].map((x) => x.toFixed(6)).join(',');
  const embed = `https://www.openstreetmap.org/export/embed.html?bbox=${box}&layer=mapnik&marker=${lat.toFixed(6)},${lng.toFixed(6)}`;
  const q = `${lat.toFixed(6)},${lng.toFixed(6)}`;
  return `<div class="map"><button type="button" class="facade map-f" data-embed="${esc(embed)}" aria-label="${esc(t(ctx.lang, 'showMap'))}"><span class="pin">${icon('pin', 40)}</span><span class="play"><b>${esc(t(ctx.lang, 'showMap'))}</b></span></button>
<div class="btns">${anchor(`https://www.google.com/maps/dir/?api=1&destination=${q}`, `${icon('map', 18)}<span>${esc(t(ctx.lang, 'directions'))}</span>`, 'class="btn btn-secondary"')}${anchor(`https://maps.apple.com/?daddr=${q}`, '<span>Apple Maps</span>', 'class="btn btn-secondary"')}${anchor(`https://waze.com/ul?ll=${q}&navigate=yes`, '<span>Waze</span>', 'class="btn btn-secondary"')}</div>
${label ? `<p class="muted">${icon('pin', 16)}${esc(label)}</p>` : ''}</div>`;
}

function gallery(ctx: PageContext, images: string[], layout: string, alt: string): string {
  const list = images.filter((x) => mediaUrl(ctx, x));
  if (!list.length) return '';
  // The mosaic shows five; the fifth says how many more, and the photo viewer goes through all of them.
  const mosaic = layout === 'mosaic';
  const shown = mosaic ? Math.min(list.length, 5) : list.length;
  const more = list.length - shown;
  return `<div class="gal gal-${esc(layout)}${mosaic ? ` n${shown}` : ''}" data-gallery>${list.map((path, i) => {
    const last = more > 0 && i === shown - 1;
    return `<a class="gi" href="${esc(mediaUrl(ctx, path))}" data-lb-item${i >= shown ? ' hidden' : ''}${last ? ` aria-label="${esc(`${t(ctx.lang, 'allPhotos')} (${list.length})`)}"` : ''}>${img(ctx, path, { alt: `${alt} ${i + 1}`.trim(), small: true, sizes: '(max-width: 700px) 100vw, 600px' })}${last ? `<span class="gi-more" aria-hidden="true"><b>+${more}</b>${esc(t(ctx.lang, 'allPhotos'))}</span>` : ''}</a>`;
  }).join('')}</div>`;
}

// ---------------------------------------------------------------- general blocks
function hero(ctx: PageContext, b: Block, s: RenderState): string {
  const p = b.props;
  const pageTitle = ctx.page ? pickAny(ctx, ctx.page.title) : '';
  const title = pick(ctx, bi(p.title)) || (ctx.route.kind === 'home' ? companyName(ctx) : pageTitle) || companyName(ctx);
  const text = pick(ctx, bi(p.text)) || (ctx.route.kind === 'home' ? t(ctx.lang, 'defaultHeroText') : '');
  const badge = pick(ctx, bi(p.badge));
  const video = mediaUrl(ctx, str(p.video));
  const poster = mediaUrl(ctx, str(p.image));
  const media = video
    ? `<video class="hero-media" autoplay muted loop playsinline preload="metadata"${poster ? ` poster="${esc(poster)}"` : ''}><source src="${esc(video)}" type="video/mp4"></video>`
    : img(ctx, str(p.image), { cls: 'hero-media', eager: s.index === 0, alt: '' });
  const h = ctx.h1 ? 'h2' : 'h1';
  ctx.h1 = true;
  const overlay = Math.max(0, Math.min(90, nb(p.overlay, 45))) / 100;
  return section(ctx, b, `<div class="hero h-${esc(str(p.height) || 'lg')} a-${esc(str(p.align) || 'start')}${media ? '' : ' no-media'}" style="--ov:${overlay}">${media}
<div class="wrap hero-in">${badge ? `<span class="kicker">${esc(badge)}</span>` : ''}<${h}>${esc(title)}</${h}>${text ? `<p>${esc(text)}</p>` : ''}${buttons(ctx, arr<Button>(p.buttons))}</div></div>`, { full: true });
}

function textBlock(ctx: PageContext, b: Block): string {
  const body = rich(ctx, bi(b.props.body));
  const h = head(ctx, bi(b.props.title));
  if (!body && !h) return section(ctx, b, '');
  return section(ctx, b, `<div class="prose${b.props.align === 'center' ? ' center' : ''}">${h}${body}</div>`);
}

function imageText(ctx: PageContext, b: Block): string {
  const p = b.props;
  const photo = img(ctx, str(p.image), { alt: pick(ctx, bi(p.title)), sizes: '(max-width: 900px) 100vw, 600px' });
  const words = `${head(ctx, bi(p.title))}<div class="prose">${rich(ctx, bi(p.body))}</div>${buttons(ctx, arr<Button>(p.buttons))}`;
  if (!photo && !pick(ctx, bi(p.body)) && !pick(ctx, bi(p.title))) return section(ctx, b, '');
  return section(ctx, b, `<div class="it${p.side === 'end' ? ' rev' : ''}${photo ? '' : ' solo'}">${photo ? `<div class="it-ph">${photo}</div>` : ''}<div class="it-tx">${words}</div></div>`);
}

function projectsBlock(ctx: PageContext, b: Block): string {
  const p = b.props;
  const limit = Math.max(1, nb(p.limit, 9));
  const all = ctx.site.projects;
  const list = (p.source === 'selected' ? arr<string>(p.ids).map((id) => all.find((x) => x.id === id)).filter((x): x is ProjectCard => !!x)
    : p.source === 'available' ? all.filter((x) => x.counts.available > 0) : all).slice(0, limit);
  const body = list.length
    ? p.layout === 'carousel'
      ? `<div class="rail" data-rail>${list.map((x) => projectCard(ctx, x)).join('')}</div>`
      : `<div class="grid">${list.map((x) => projectCard(ctx, x)).join('')}</div>`
    : `<p class="empty">${esc(t(ctx.lang, 'noProjects'))}</p>`;
  const more = all.length > list.length ? `<p class="more"><a class="btn btn-secondary" href="${esc(link(ctx, { kind: 'projects' }))}">${esc(t(ctx.lang, 'allProjects'))}</a></p>` : '';
  return section(ctx, b, `${head(ctx, bi(p.title), bi(p.text))}${body}${more}`);
}

function unitsBlock(ctx: PageContext, b: Block): string {
  const units = ctx.page?.units?.[b.id] ?? [];
  if (!units.length && !ctx.editor) return '';
  const body = units.length
    ? `<div class="grid ugrid">${units.map((u) => unitCard(ctx, u, u.project.slug)).join('')}</div>`
    : `<p class="empty">${esc(t(ctx.lang, 'noUnits'))}</p>`;
  return section(ctx, b, `${head(ctx, bi(b.props.title), bi(b.props.text))}${body}`);
}

function statsBlock(ctx: PageContext, b: Block): string {
  const items = arr<P>(b.props.items).map((it) => {
    const auto = str(it.auto);
    const value = auto && auto in ctx.site.stats ? num(ctx.site.stats[auto as keyof typeof ctx.site.stats]) : str(it.value);
    const label = pick(ctx, bi(it.label));
    return value ? `<div class="stat"><b data-count>${esc(value)}</b>${label ? `<span>${esc(label)}</span>` : ''}</div>` : '';
  }).join('');
  if (!items) return section(ctx, b, '');
  return section(ctx, b, `${head(ctx, bi(b.props.title), undefined, true)}<div class="stats">${items}</div>`);
}

function featuresBlock(ctx: PageContext, b: Block): string {
  const items = arr<P>(b.props.items).map((it) => {
    const title = pick(ctx, bi(it.title)), text = pick(ctx, bi(it.text));
    return title || text ? `<div class="feat"><span class="fi">${icon((str(it.icon) || 'check') as SiteIcon, 28)}</span>${title ? `<h3>${esc(title)}</h3>` : ''}${text ? `<p>${esc(text)}</p>` : ''}</div>` : '';
  }).join('');
  if (!items) return section(ctx, b, '');
  return section(ctx, b, `${head(ctx, bi(b.props.title), bi(b.props.text), true)}<div class="feats c${esc(str(b.props.columns) || '3')}">${items}</div>`);
}

function galleryBlock(ctx: PageContext, b: Block): string {
  const g = gallery(ctx, arr<string>(b.props.images), str(b.props.layout) || 'mosaic', pick(ctx, bi(b.props.title)) || companyName(ctx));
  return section(ctx, b, g ? `${head(ctx, bi(b.props.title))}${g}` : '');
}

function videoBlock(ctx: PageContext, b: Block): string {
  const p = b.props;
  const file = mediaUrl(ctx, str(p.file));
  const embed = videoEmbed(str(p.url));
  const caption = pick(ctx, bi(p.caption));
  const player = file
    ? `<video class="vid-file" controls preload="none" playsinline${p.poster ? ` poster="${esc(mediaUrl(ctx, str(p.poster)))}"` : ''} data-track="video"><source src="${esc(file)}" type="video/mp4"></video>`
    : embed ? facade(ctx, { embed: embed.embed, thumb: embed.thumb, poster: str(p.poster) || undefined, label: pick(ctx, bi(p.title)) || t(ctx.lang, 'watchVideo'), track: 'video' }) : '';
  return section(ctx, b, player ? `${head(ctx, bi(p.title))}<figure class="media-f">${player}${caption ? `<figcaption>${esc(caption)}</figcaption>` : ''}</figure>` : '');
}

function tourBlock(ctx: PageContext, b: Block): string {
  const url = str(b.props.url);
  if (!/^https:\/\//.test(url)) return section(ctx, b, '');
  const title = pick(ctx, bi(b.props.title)) || t(ctx.lang, 'virtualTour');
  const caption = pick(ctx, bi(b.props.caption));
  return section(ctx, b, `${head(ctx, bi(b.props.title))}<figure class="media-f">${facade(ctx, { embed: url, label: title, tall: b.props.height === 'lg', track: 'tour' })}${caption ? `<figcaption>${esc(caption)}</figcaption>` : ''}</figure>`);
}

function ctaBlock(ctx: PageContext, b: Block): string {
  const p = b.props;
  const title = pick(ctx, bi(p.title)), text = pick(ctx, bi(p.text));
  if (!title && !text) return section(ctx, b, '');
  const bg = img(ctx, str(p.image), { cls: 'cta-bg', alt: '' });
  return section(ctx, b, `<div class="cta t-${esc(str(p.tone) || 'brand')}${bg ? ' has-bg' : ''}">${bg}<div class="wrap cta-in"><div>${title ? `<h2>${esc(title)}</h2>` : ''}${text ? `<p>${esc(text)}</p>` : ''}</div>${buttons(ctx, arr<Button>(p.buttons))}</div></div>`, { full: true });
}

function formBlock(ctx: PageContext, b: Block, s: RenderState): string {
  const p = b.props;
  const kind = (str(p.kind) || 'interest') as LeadKind;
  const project = str(p.project) ? slugOf(ctx, str(p.project)) : undefined;
  const document = kind === 'brochure' ? str(p.document) || undefined : undefined;
  if (kind === 'brochure' && !document && !ctx.editor) return '';
  const projectId = ctx.page?.settings?.project;
  const form = leadForm(ctx, {
    kinds: [kind], project: project ?? (projectId ? slugOf(ctx, projectId) : undefined), subject: pick(ctx, bi(p.title)) || companyName(ctx),
    title: pick(ctx, bi(p.title)), text: pick(ctx, bi(p.text)), fields: arr<FormField>(p.fields), document,
    button: pick(ctx, bi(p.button)), success: pick(ctx, bi(p.success)), booking: kind === 'visit', id: formId(s, b), pageId: ctx.page?.id,
  });
  return section(ctx, b, `<div class="formwrap">${form}</div>`);
}

function bookingBlock(ctx: PageContext, b: Block, s: RenderState): string {
  const project = str(b.props.project) ? slugOf(ctx, str(b.props.project)) : undefined;
  const form = leadForm(ctx, {
    kinds: ['visit'], project, subject: pick(ctx, bi(b.props.title)) || t(ctx.lang, 'bookTitle'), title: pick(ctx, bi(b.props.title)) || t(ctx.lang, 'bookTitle'),
    text: pick(ctx, bi(b.props.text)), booking: true, id: formId(s, b), pageId: ctx.page?.id, fields: [],
  });
  return section(ctx, b, `<div class="formwrap" id="booking">${form}</div>`);
}

function faqBlock(ctx: PageContext, b: Block): string {
  const items = arr<P>(b.props.items).map((it) => ({ q: pick(ctx, bi(it.q)), a: rich(ctx, bi(it.a)), plain: pick(ctx, bi(it.a)) })).filter((x) => x.q && x.a);
  if (!items.length) return section(ctx, b, '');
  if (!ctx.preview) {
    ctx.ld.push({ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: items.map((x) => ({ '@type': 'Question', name: x.q, acceptedAnswer: { '@type': 'Answer', text: x.plain } })) });
  }
  return section(ctx, b, `${head(ctx, bi(b.props.title), undefined, true)}<div class="faq">${items.map((x) => `<details><summary>${esc(x.q)}</summary><div class="prose">${x.a}</div></details>`).join('')}</div>`);
}

function testimonialsBlock(ctx: PageContext, b: Block): string {
  const items = arr<P>(b.props.items).map((it) => {
    const quote = pick(ctx, bi(it.quote));
    if (!quote) return '';
    const stars = Math.round(nb(it.rating));
    return `<figure class="quote">${stars ? `<div class="stars" aria-label="${stars}/5">${'★'.repeat(stars)}${'☆'.repeat(5 - stars)}</div>` : ''}<blockquote>${esc(quote)}</blockquote>
<figcaption>${img(ctx, str(it.photo), { alt: '', small: true, sizes: '64px' })}<span><b>${esc(pick(ctx, bi(it.name)))}</b>${pick(ctx, bi(it.role)) ? `<small>${esc(pick(ctx, bi(it.role)))}</small>` : ''}</span></figcaption></figure>`;
  }).join('');
  return section(ctx, b, items ? `${head(ctx, bi(b.props.title), undefined, true)}<div class="quotes">${items}</div>` : '');
}

function logosBlock(ctx: PageContext, b: Block): string {
  const items = arr<P>(b.props.items).map((it) => {
    const logo = img(ctx, str(it.image), { alt: pick(ctx, bi(it.name)), small: true, sizes: '200px' });
    if (!logo) return '';
    const url = str(it.url);
    return url ? anchor(url, logo, 'class="lg"') : `<span class="lg">${logo}</span>`;
  }).join('');
  return section(ctx, b, items ? `${head(ctx, bi(b.props.title), undefined, true)}<div class="logos${b.props.grayscale ? ' grey' : ''}">${items}</div>` : '');
}

function teamBlock(ctx: PageContext, b: Block): string {
  const items = arr<P>(b.props.items).map((it) => {
    const name = pick(ctx, bi(it.name));
    if (!name) return '';
    return `<div class="person">${img(ctx, str(it.photo), { alt: name, small: true, sizes: '240px' }) || `<span class="avatar">${esc(name.slice(0, 1))}</span>`}<b>${esc(name)}</b>${pick(ctx, bi(it.role)) ? `<span class="muted">${esc(pick(ctx, bi(it.role)))}</span>` : ''}</div>`;
  }).join('');
  return section(ctx, b, items ? `${head(ctx, bi(b.props.title), undefined, true)}<div class="team">${items}</div>` : '');
}

export function postCards(ctx: PageContext, limit: number): string {
  const posts = ctx.site.posts.slice(0, limit);
  if (!posts.length) return '';
  return `<div class="grid posts">${posts.map((p) => {
    const title = pickAny(ctx, p.title);
    const summary = pick(ctx, p.settings?.summary);
    return `<a class="card post" href="${esc(link(ctx, { kind: 'post', slug: p.slug }))}"><div class="ph">${img(ctx, p.settings?.cover, { alt: title, small: true, sizes: '(max-width: 700px) 100vw, 400px' }) || `<span>${esc(title)}</span>`}</div>
<div class="bd">${p.settings?.date ? `<time class="muted" datetime="${esc(p.settings.date)}">${esc(dayDate(ctx.lang, p.settings.date))}</time>` : ''}<h3>${esc(title)}</h3>${summary ? `<p class="muted">${esc(summary)}</p>` : ''}</div></a>`;
  }).join('')}</div>`;
}

function newsBlock(ctx: PageContext, b: Block): string {
  const cards = postCards(ctx, Math.max(1, nb(b.props.limit, 3)));
  if (!cards) return section(ctx, b, '');
  const more = ctx.site.posts.length > nb(b.props.limit, 3) ? `<p class="more"><a class="btn btn-secondary" href="${esc(link(ctx, { kind: 'news' }))}">${esc(t(ctx.lang, 'viewAll'))}</a></p>` : '';
  const title = pick(ctx, bi(b.props.title)) ? bi(b.props.title) : { ar: t('ar', 'latestNews'), en: t('en', 'latestNews') };
  return section(ctx, b, `${head(ctx, title)}${cards}${more}`);
}

function contactBlock(ctx: PageContext, b: Block, s: RenderState): string {
  const { lang, site, draft } = ctx;
  const c = site.company;
  const address = lang === 'en' ? c.address_en || c.address_ar : c.address_ar || c.address_en;
  const hours = pick(ctx, draft.hours);
  const tel = phoneLink(ctx);
  const details = [
    c.phone && tel ? `<li>${icon('phone', 20)}<span><small>${esc(t(lang, 'phone'))}</small><a href="${esc(tel)}" dir="ltr" data-track="call">${esc(c.phone)}</a></span></li>` : '',
    c.email ? `<li>${icon('mail', 20)}<span><small>${esc(t(lang, 'emailLabel'))}</small><a href="mailto:${esc(c.email)}">${esc(c.email)}</a></span></li>` : '',
    address ? `<li>${icon('pin', 20)}<span><small>${esc(t(lang, 'address'))}</small>${esc(address)}${b.props.map && address ? ` ${anchor(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`, esc(t(lang, 'directions')))}` : ''}</span></li>` : '',
    hours ? `<li>${icon('clock', 20)}<span><small>${esc(t(lang, 'hours'))}</small>${esc(hours)}</span></li>` : '',
  ].join('');
  const form = b.props.form ? leadForm(ctx, { kinds: ['contact'], subject: companyName(ctx), title: t(lang, 'formTitleContact'), choices: site.projects, id: formId(s, b), pageId: ctx.page?.id, fields: ['email'] }) : '';
  return section(ctx, b, `${head(ctx, bi(b.props.title), bi(b.props.text))}<div class="contact"><div class="panel">${details ? `<ul class="clist">${details}</ul>` : ''}${contactButtons(ctx, companyName(ctx))}</div>${form ? `<div class="panel">${form}</div>` : ''}</div>`);
}

function mapBlock(ctx: PageContext, b: Block): string {
  const lat = nb(b.props.lat, NaN), lng = nb(b.props.lng, NaN);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return section(ctx, b, '');
  return section(ctx, b, `${head(ctx, bi(b.props.title))}${mapFacade(ctx, lat, lng, nb(b.props.zoom, 14), pick(ctx, bi(b.props.label)))}`);
}

function timeline(ctx: PageContext, items: P[], photos: 'one' | 'many'): string {
  const list = items.map((it) => {
    const title = pick(ctx, bi(it.title)), text = pick(ctx, bi(it.text));
    if (!title && !text) return '';
    const date = str(it.date);
    const pics = photos === 'one' ? img(ctx, str(it.image), { alt: title, small: true, sizes: '(max-width: 700px) 100vw, 480px' })
      : gallery(ctx, arr<string>(it.images), 'grid', title);
    return `<li><span class="tl-dot"></span>${date ? `<time datetime="${esc(date)}">${esc(dayDate(ctx.lang, date))}</time>` : ''}${title ? `<h3>${esc(title)}</h3>` : ''}${text ? `<p>${esc(text)}</p>` : ''}${pics}</li>`;
  }).join('');
  return list ? `<ol class="tl">${list}</ol>` : '';
}

function timelineBlock(ctx: PageContext, b: Block): string {
  const tl = timeline(ctx, arr<P>(b.props.items), 'one');
  return section(ctx, b, tl ? `${head(ctx, bi(b.props.title))}${tl}` : '');
}

/** A loan estimate; the page's script recalculates as the visitor types. */
export function mortgage(ctx: PageContext, o: { price: number; down: number; rate: number; years: number }): string {
  const { lang } = ctx;
  const loan = o.price * (1 - o.down / 100);
  const monthly = monthlyPayment(loan, o.rate, o.years);
  // Text boxes, not number boxes: those show Arabic-Indic digits on an Arabic page and refuse them
  // when typed; the script reads either digit set.
  const field = (name: string, label: string, value: number, min: number, max: number, suffix = '') =>
    `<label class="field">${esc(label)}${suffix ? ` <small>${esc(suffix)}</small>` : ''}<input type="text" inputmode="decimal" autocomplete="off" name="${name}" value="${value}" data-min="${min}" data-max="${max}" dir="ltr"></label>`;
  return `<div class="calc" data-calc="mortgage"><div class="calc-in">${field('price', t(lang, 'calcPrice'), o.price, 0, 100000000, t(lang, 'currency'))}${field('down', t(lang, 'calcDown'), o.down, 0, 90, '%')}${field('rate', t(lang, 'calcRate'), o.rate, 0, 20, '%')}${field('years', t(lang, 'calcYears'), o.years, 1, 30)}</div>
<div class="calc-out"><span>${esc(t(lang, 'calcMonthly'))}</span><b data-out="monthly">${esc(price(lang, Math.round(monthly)))}</b><small>${esc(t(lang, 'calcLoan'))}: <span data-out="loan">${esc(price(lang, Math.round(loan)))}</span></small><p class="note">${esc(t(lang, 'calcNote'))}</p></div></div>`;
}

function calculatorBlock(ctx: PageContext, b: Block): string {
  const p = b.props;
  return section(ctx, b, `${head(ctx, bi(p.title), bi(p.text))}${mortgage(ctx, { price: nb(p.price, 1000000), down: nb(p.down, 10), rate: nb(p.rate, 5), years: nb(p.years, 25) })}`);
}

function countdownBlock(ctx: PageContext, b: Block): string {
  const until = Date.parse(str(b.props.date));
  if (!Number.isFinite(until)) return section(ctx, b, '');
  const left = Math.max(0, until - ctx.now.getTime());
  const parts: Array<[string, number]> = [['days', Math.floor(left / 86400000)], ['hoursShort', Math.floor(left / 3600000) % 24], ['minutes', Math.floor(left / 60000) % 60], ['seconds', Math.floor(left / 1000) % 60]];
  return section(ctx, b, `<div class="cd" data-until="${esc(new Date(until).toISOString())}">${head(ctx, bi(b.props.title), bi(b.props.text), true)}
<div class="cd-n">${parts.map(([k, v]) => `<div><b data-cd="${k}">${v}</b><span>${esc(t(ctx.lang, k as 'days'))}</span></div>`).join('')}</div>${buttons(ctx, arr<Button>(b.props.buttons))}</div>`);
}

function fileList(ctx: PageContext, items: P[], s: RenderState, subject: string, project?: string): string {
  return items.map((it, i) => {
    const file = str(it.file) || str(it.image);
    const href = mediaUrl(ctx, file);
    const label = pick(ctx, bi(it.label)) || t(ctx.lang, it.kind === 'plan' ? 'floorPlan' : 'brochure');
    if (!href) return '';
    const iconName: SiteIcon = it.kind === 'plan' ? 'ruler' : 'download';
    if (it.gated && str(it.file)) {
      const form = leadForm(ctx, { kinds: ['brochure'], document: str(it.file), subject: `${subject} — ${label}`, project, id: `g-${s.index}-${i}`, fields: ['email'], pageId: ctx.page?.id });
      return `<li><details class="gate"><summary>${icon(iconName, 20)}<span>${esc(label)}</span><small>${esc(t(ctx.lang, 'downloadGated'))}</small></summary>${form}</details></li>`;
    }
    return `<li>${anchor(href, `${icon(iconName, 20)}<span>${esc(label)}</span><small>${esc(t(ctx.lang, 'download'))}</small>`, 'class="doc" data-track="download" download')}</li>`;
  }).join('');
}

function downloadsBlock(ctx: PageContext, b: Block, s: RenderState): string {
  const list = fileList(ctx, arr<P>(b.props.items), s, companyName(ctx));
  return section(ctx, b, list ? `${head(ctx, bi(b.props.title))}<ul class="docs">${list}</ul>` : '');
}

function spacerBlock(ctx: PageContext, b: Block): string {
  return section(ctx, b, `<div class="spacer s-${esc(str(b.props.size) || 'md')}">${b.props.line ? '<hr>' : ''}</div>`);
}

// ---------------------------------------------------------------- a project's own blocks
function pHero(ctx: PageContext, b: Block, s: RenderState): string {
  const p = ctx.project!;
  const { lang } = ctx;
  const name = projectName(ctx, p);
  const place = placeText(lang, p.place);
  const style = str(b.props.style) || 'cover';
  const photo = style === 'plain' ? '' : img(ctx, p.cover ?? p.gallery?.[0], { cls: style === 'cover' ? 'hero-media' : '', eager: s.index === 0, alt: name });
  const badges = [p.status ? `<span class="badge">${esc(labelOf(lang, p.status))}</span>` : '', availabilityBadge(ctx, p)].join('');
  const priceText = priceLine(ctx, p);
  const crumbs = `<nav class="crumbs" aria-label="breadcrumb"><a href="${esc(link(ctx, { kind: 'home' }))}">${esc(t(lang, 'home'))}</a><span>/</span><a href="${esc(link(ctx, { kind: 'projects' }))}">${esc(t(lang, 'projects'))}</a><span>/</span><span>${esc(name)}</span></nav>`;
  const tools = `<div class="tools"><button type="button" class="tool" data-share>${icon('share', 18)}<span>${esc(t(lang, 'share'))}</span></button></div>`;
  ctx.h1 = true;
  const words = `${crumbs}<h1 class="ptitle">${esc(name)}</h1>${place ? `<p class="pplace">${icon('pin', 18)}${esc(place)}</p>` : ''}<div class="tags">${badges}</div>${priceText ? `<p class="pprice">${priceText}</p>` : ''}${buttons(ctx, arr<Button>(b.props.buttons), name)}${tools}`;
  if (style === 'cover' && photo) return section(ctx, b, `<div class="phero">${photo}<div class="wrap pcap">${words}</div></div>`, { full: true });
  if (style === 'split' && photo) return section(ctx, b, `<div class="psplit"><div class="ps-tx">${words}</div><div class="ps-ph">${photo}</div></div>`);
  return section(ctx, b, `<div class="ptop">${words}</div>`);
}

function pFacts(ctx: PageContext, b: Block): string {
  const p = ctx.project!;
  const { lang } = ctx;
  const facts = [
    p.counts.total ? [p.counts.available ? ofTotal(lang, p.counts.available, p.counts.total) : t(lang, 'soldOut'), t(lang, 'availableNow'), 'key'] : null,
    p.price ? [price(lang, p.price.min), t(lang, 'pricesFrom'), 'money'] : p.price_display === 'hidden' && p.counts.available ? [t(lang, 'priceOnRequest'), t(lang, 'price'), 'money'] : null,
    p.area ? [areaRange(lang, p.area), t(lang, 'area'), 'ruler'] : null,
    p.bedrooms ? [range(lang, p.bedrooms, num), t(lang, 'bedrooms'), 'bed'] : null,
    p.handover ? [monthYear(lang, p.handover), t(lang, 'handover'), 'calendar'] : null,
    p.progress != null ? [percent(lang, p.progress), t(lang, 'progress'), 'building'] : null,
    p.counts.total && p.counts.sold ? [percent(lang, Math.round((p.counts.sold / p.counts.total) * 100)), t(lang, 'soldShare'), 'chart'] : null,
  ].filter((x): x is string[] => !!x && !!x[0]);
  return section(ctx, b, facts.length ? `<div class="keyfacts">${facts.map(([v, k, ic]) => `<div class="kf">${icon(ic as SiteIcon, 22)}<b>${esc(v!)}</b><span>${esc(k!)}</span></div>`).join('')}</div>` : '');
}

function pAbout(ctx: PageContext, b: Block): string {
  const p = ctx.project!;
  const summary = pick(ctx, p.summary);
  const types = (p.unit_types ?? []).map((u) => labelOf(ctx.lang, u)).join(ctx.lang === 'ar' ? '، ' : ', ');
  const extra = rich(ctx, bi(b.props.extra));
  const lists = [rows(ctx, t(ctx.lang, 'features'), p.features), rows(ctx, t(ctx.lang, 'services'), p.services), rows(ctx, t(ctx.lang, 'guarantees'), p.guarantees)].join('');
  if (!summary && !types && !extra && !lists) return section(ctx, b, '');
  return section(ctx, b, `<div class="bh"><h2>${esc(t(ctx.lang, 'aboutProject'))}</h2></div><div class="about-p"><div class="prose">${summary ? summary.split(/\r?\n\s*\r?\n/).map((x) => `<p>${esc(x.trim())}</p>`).join('') : ''}${extra}${types ? `<p class="muted">${esc(t(ctx.lang, 'unitTypes'))}: ${esc(types)}</p>` : ''}</div>${lists ? `<div class="lists">${lists}</div>` : ''}</div>`);
}

function pGallery(ctx: PageContext, b: Block): string {
  const p = ctx.project!;
  const g = gallery(ctx, p.gallery ?? [], str(b.props.layout) || 'mosaic', projectName(ctx, p));
  return section(ctx, b, g ? `<div class="bh"><h2>${esc(t(ctx.lang, 'gallery'))}</h2></div>${g}` : '');
}

/** Units of a building by floor, top floor first: each square coloured by its status. */
function stackPlan(ctx: PageContext, p: ProjectDetail, units: Unit[]): string {
  const byBuilding = new Map<string, Unit[]>();
  for (const u of units) {
    const key = u.building || u.block || '';
    byBuilding.set(key, [...(byBuilding.get(key) ?? []), u]);
  }
  return [...byBuilding.entries()].map(([building, list]) => {
    const floors = new Map<string, { order: number; label: string; units: Unit[] }>();
    for (const u of list) {
      const key = u.floor?.value ?? '';
      const f = floors.get(key) ?? { order: u.floor_no ?? 0, label: labelOf(ctx.lang, u.floor) || '—', units: [] };
      f.units.push(u);
      floors.set(key, f);
    }
    const rowsHtml = [...floors.values()].sort((a, b2) => b2.order - a.order).map((f) => `<div class="st-row"><span class="st-f">${esc(f.label)}</span><div class="st-u">${f.units.map((u) => `<a class="st-c s-${u.state}" href="${esc(link(ctx, { kind: 'unit', slug: p.slug, ref: u.ref }))}" title="${esc(`${unitTitle(ctx, u)} · ${stateLabel(ctx.lang, u.state)}${u.price ? ` · ${price(ctx.lang, u.price)}` : ''}`)}" data-state="${u.state}" data-bed="${u.bedrooms ?? ''}" data-type="${esc(u.type?.value ?? '')}">${esc(u.number || u.code || '')}</a>`).join('')}</div></div>`).join('');
    return `<div class="stack">${building ? `<h3>${esc(t(ctx.lang, 'building'))} ${esc(building)}</h3>` : ''}${rowsHtml}</div>`;
  }).join('') + `<p class="note">${esc(t(ctx.lang, 'stackHint'))}</p><div class="legend">${(['available', 'on_hold', 'reserved', 'sold'] as const).map((st) => `<span><i class="s-${st}"></i>${esc(stateLabel(ctx.lang, st))}</span>`).join('')}</div>`;
}

function pUnits(ctx: PageContext, b: Block): string {
  const p = ctx.project!;
  const units = p.units ?? [];
  if (!units.length) return section(ctx, b, '');
  const { lang } = ctx;
  const beds = [...new Set(units.map((u) => u.bedrooms).filter((x): x is number => x != null))].sort((a, c) => a - c);
  const types = [...new Map(units.filter((u) => u.type).map((u) => [u.type!.value, u.type!])).values()];
  const chip = (key: string, value: string, label: string, pressed = false) =>
    `<button type="button" class="chip" data-filter="${esc(key)}" data-value="${esc(value)}" aria-pressed="${pressed}">${esc(label)}</button>`;
  const filters = [
    chip('all', '', t(lang, 'filterAll'), true),
    units.some((u) => u.state !== 'available') ? chip('state', 'available', t(lang, 'filterAvailable')) : '',
    ...(types.length > 1 ? types.map((ty) => chip('type', ty.value, labelOf(lang, ty))) : []),
    ...(beds.length > 1 ? beds.map((x) => chip('bed', String(x), `${t(lang, 'bedrooms')}: ${num(x)}`)) : []),
  ].join('');
  const first = str(b.props.view) || 'list';
  const hasFloors = units.some((u) => u.floor);
  const views = (['list', 'cards', 'table', ...(hasFloors ? ['stack'] : [])] as const).map((v) => `<button type="button" class="vt" data-view="${v}" aria-pressed="${v === first}">${esc(t(lang, v === 'list' ? 'viewList' : v === 'cards' ? 'viewCards' : v === 'table' ? 'viewTable' : 'viewStack'))}</button>`).join('');
  const list = units.map((u) => `<a class="u" href="${esc(link(ctx, { kind: 'unit', slug: p.slug, ref: u.ref }))}" data-state="${u.state}" data-bed="${u.bedrooms ?? ''}" data-type="${esc(u.type?.value ?? '')}"><span class="t">${esc(unitTitle(ctx, u))}</span><span class="p">${u.price ? esc(price(lang, u.price)) : stateBadge(ctx, u)}</span><span class="facts">${unitFacts(ctx, u)}${u.price ? stateBadge(ctx, u) : ''}</span></a>`).join('');
  const cards = units.map((u) => unitCard(ctx, u, p.slug)).join('');
  const table = `<div class="tscroll"><table class="utable"><thead><tr><th>${esc(t(lang, 'unit'))}</th><th>${esc(t(lang, 'type'))}</th><th>${esc(t(lang, 'area'))}</th><th>${esc(t(lang, 'bedrooms'))}</th><th>${esc(t(lang, 'floor'))}</th><th>${esc(t(lang, 'price'))}</th><th>${esc(t(lang, 'status'))}</th></tr></thead><tbody>${units.map((u) => `<tr data-state="${u.state}" data-bed="${u.bedrooms ?? ''}" data-type="${esc(u.type?.value ?? '')}"><td><a href="${esc(link(ctx, { kind: 'unit', slug: p.slug, ref: u.ref }))}">${esc(u.number || u.code || u.ref)}</a></td><td>${esc(labelOf(lang, u.type))}</td><td>${u.area ? esc(area(lang, u.area)) : ''}</td><td>${u.bedrooms != null ? esc(num(u.bedrooms)) : ''}</td><td>${esc(labelOf(lang, u.floor))}</td><td>${u.price ? esc(price(lang, u.price)) : ''}</td><td>${stateBadge(ctx, u)}</td></tr>`).join('')}</tbody></table></div>`;
  const pane = (v: string, html: string) => `<div class="uview" data-pane="${v}"${v === first ? '' : ' hidden'}>${html}</div>`;
  return section(ctx, b, `<div class="bh row-h"><h2>${esc(t(lang, 'units'))}</h2><div class="views" role="group">${views}</div></div><div class="filters">${filters}</div>
<div data-units>${pane('list', `<div class="units">${list}</div>`)}${pane('cards', `<div class="grid ugrid">${cards}</div>`)}${pane('table', table)}${hasFloors ? pane('stack', stackPlan(ctx, p, units)) : ''}</div>
<p class="empty" data-units-empty hidden>${esc(t(lang, 'noUnitsMatch'))}</p>`, { id: 'units' });
}

function pMasterplan(ctx: PageContext, b: Block): string {
  const p = ctx.project!;
  const plan = img(ctx, str(b.props.image), { alt: pick(ctx, bi(b.props.title)) || t(ctx.lang, 'plan'), sizes: '(max-width: 1200px) 100vw, 1200px' });
  if (!plan) return section(ctx, b, '');
  const byCode = new Map((p.units ?? []).flatMap((u) => [[(u.code ?? '').toLowerCase(), u], [u.ref, u], [(u.number ?? '').toLowerCase(), u]] as Array<[string, Unit]>).filter(([k]) => k));
  const dots = arr<P>(b.props.hotspots).map((h) => {
    const u = byCode.get(str(h.unit).toLowerCase());
    const label = pick(ctx, bi(h.label)) || (u ? unitTitle(ctx, u) : str(h.unit));
    const style = `inset-inline-start:${nb(h.x)}%;top:${nb(h.y)}%`;
    if (!u) return label ? `<span class="hs" style="${style}" title="${esc(label)}"><i></i></span>` : '';
    return `<a class="hs s-${u.state}" style="${style}" href="${esc(link(ctx, { kind: 'unit', slug: p.slug, ref: u.ref }))}" title="${esc(`${label} · ${stateLabel(ctx.lang, u.state)}${u.price ? ` · ${price(ctx.lang, u.price)}` : ''}`)}"><i></i><span class="sr">${esc(label)}</span></a>`;
  }).join('');
  return section(ctx, b, `${head(ctx, bi(b.props.title))}<div class="mp" dir="ltr">${plan}${dots}</div><div class="legend">${(['available', 'on_hold', 'reserved', 'sold'] as const).map((st) => `<span><i class="s-${st}"></i>${esc(stateLabel(ctx.lang, st))}</span>`).join('')}</div>`, { id: 'plan' });
}

/** The project's payment stages, and their amounts for a price the visitor sets. */
export function paymentPlans(ctx: PageContext, p: ProjectDetail, calculator: boolean, unitPrice?: number): string {
  const { lang } = ctx;
  const pay = p.payment ?? {};
  const plans = (pay.plans ?? []).length ? pay.plans! : (pay.down_payment != null || pay.on_handover != null)
    ? [{ name: pay.summary, down: pay.down_payment, during: pay.during_construction, on_handover: pay.on_handover } as PaymentPlan] : [];
  const visible = plans.filter((pl: PaymentPlan) => [pl.down, pl.during, pl.on_handover, pl.after].some((x) => x != null));
  const startPrice = unitPrice ?? p.price?.min ?? 1000000;
  const html = visible.map((pl: PaymentPlan, i: number) => {
    const after = pl.after;
    const stages: Array<[string, number]> = [[t(lang, 'downPayment'), pl.down], [t(lang, 'duringConstruction'), pl.during], [t(lang, 'onHandover'), pl.on_handover], [t(lang, 'afterHandover'), after]]
      .filter((x): x is [string, number] => typeof x[1] === 'number' && x[1] > 0);
    const name = pl.name && (lang === 'ar' || !hasArabic(pl.name)) ? pl.name : '';
    const schedule = pl.schedule;
    return `<div class="plan" data-plan>${name || visible.length > 1 ? `<h3>${esc(name || `${t(lang, 'paymentPlan')} ${i + 1}`)}</h3>` : ''}<div class="stages">${stages.map(([label, pct]) => `<div class="stage"><b>${esc(percent(lang, pct))}</b><span>${esc(label)}</span>${calculator ? `<small data-pct="${pct}">${esc(price(lang, Math.round((startPrice * pct) / 100)))}</small>` : ''}</div>`).join('')}</div>${schedule && (lang === 'ar' || !hasArabic(schedule)) ? `<p class="muted">${esc(schedule)}</p>` : ''}</div>`;
  }).join('');
  if (!html) return '';
  const calc = calculator ? `<label class="field pay-price">${esc(t(lang, 'payFor'))} <small>${esc(t(lang, 'currency'))}</small><input type="text" inputmode="numeric" autocomplete="off" value="${Math.round(startPrice)}" data-pay-price dir="ltr"></label>` : '';
  return `<div class="pay" data-pay>${calc}${html}</div>`;
}

function pPayment(ctx: PageContext, b: Block): string {
  const p = ctx.project!;
  const plans = paymentPlans(ctx, p, b.props.calculator !== false);
  const note = rich(ctx, bi(b.props.text));
  return section(ctx, b, plans || note ? `<div class="bh"><h2>${esc(t(ctx.lang, 'paymentPlan'))}</h2></div>${plans}${note ? `<div class="prose">${note}</div>` : ''}` : '');
}

function pDocuments(ctx: PageContext, b: Block, s: RenderState): string {
  const p = ctx.project!;
  const items = arr<P>(b.props.items);
  const list = fileList(ctx, items, s, projectName(ctx, p), p.slug);
  const brochure = p.brochure && !items.some((x) => x.kind === 'brochure')
    ? `<li>${anchor(p.brochure, `${icon('download', 20)}<span>${esc(t(ctx.lang, 'brochure'))}</span><small>${esc(t(ctx.lang, 'download'))}</small>`, 'class="doc" data-track="download"')}</li>` : '';
  return section(ctx, b, list || brochure ? `<div class="bh"><h2>${esc(t(ctx.lang, 'documents'))}</h2></div><ul class="docs">${brochure}${list}</ul>` : '');
}

export function progressBar(ctx: PageContext, value: number): string {
  const v = Math.max(0, Math.min(100, value));
  return `<div class="prog"><div class="prog-n"><b>${esc(percent(ctx.lang, v))}</b><span>${esc(t(ctx.lang, 'complete'))}</span></div><div class="bar big"><i style="width:${Math.max(2, v)}%"></i></div></div>`;
}

function pProgress(ctx: PageContext, b: Block): string {
  const p = ctx.project!;
  const tl = timeline(ctx, arr<P>(b.props.items), 'many');
  const bar = p.progress != null ? progressBar(ctx, p.progress) : '';
  return section(ctx, b, bar || tl ? `<div class="bh"><h2>${esc(t(ctx.lang, 'progressTitle'))}</h2></div>${bar}${tl}` : '');
}

function pLocation(ctx: PageContext, b: Block): string {
  const p = ctx.project!;
  const place = placeText(ctx.lang, p.place);
  const map = b.props.map !== false && p.location ? mapFacade(ctx, p.location.lat, p.location.lng, 14, place) : '';
  const link2 = !map && p.map_url ? `<p>${anchor(p.map_url, `${icon('map', 18)}<span>${esc(t(ctx.lang, 'openMap'))}</span>`, 'class="btn btn-secondary"')}</p>` : '';
  const near = rows(ctx, t(ctx.lang, 'landmarks'), p.landmarks);
  if (!map && !link2 && !near && !place) return section(ctx, b, '');
  return section(ctx, b, `<div class="bh"><h2>${esc(t(ctx.lang, 'location'))}</h2>${place && !map ? `<p class="lead">${esc(place)}</p>` : ''}</div><div class="loc">${map || link2}${near}</div>`);
}

function pLicenses(ctx: PageContext, b: Block): string {
  const l = ctx.project!.licenses ?? {};
  const items = [[t(ctx.lang, 'offplanLicense'), l.offplan], [t(ctx.lang, 'adLicense'), l.ad], [t(ctx.lang, 'falLicense'), l.fal]].filter((x) => x[1]);
  return section(ctx, b, items.length ? `<div class="bh"><h2>${esc(t(ctx.lang, 'licenses'))}</h2></div><dl class="dl">${items.map(([k, v]) => `<div><dt>${esc(k!)}</dt><dd dir="ltr">${esc(v!)}</dd></div>`).join('')}</dl>` : '');
}

function pForm(ctx: PageContext, b: Block, s: RenderState): string {
  const p = ctx.project!;
  const name = projectName(ctx, p);
  const kinds: LeadKind[] = b.props.booking !== false && ctx.site.features.booking.enabled ? ['visit', 'interest', 'callback'] : ['interest', 'visit', 'callback'];
  const form = leadForm(ctx, { kinds, project: p.slug, subject: name, title: pick(ctx, bi(b.props.title)) || t(ctx.lang, 'formTitle'), booking: b.props.booking !== false, id: formId(s, b) });
  return section(ctx, b, `<div class="cols2"><div class="panel">${form}</div><aside class="aside-c"><h3>${esc(name)}</h3>${placeText(ctx.lang, p.place) ? `<p class="muted">${esc(placeText(ctx.lang, p.place))}</p>` : ''}${contactButtons(ctx, name)}</aside></div>`);
}

// ---------------------------------------------------------------- the list
type Renderer = (ctx: PageContext, b: Block, s: RenderState) => string;
const RENDERERS: Record<Block['type'], Renderer> = {
  hero, text: textBlock, image_text: imageText, projects: projectsBlock, units: unitsBlock, stats: statsBlock, features: featuresBlock,
  gallery: galleryBlock, video: videoBlock, tour: tourBlock, cta: ctaBlock, form: formBlock, booking: bookingBlock, faq: faqBlock,
  testimonials: testimonialsBlock, logos: logosBlock, team: teamBlock, news: newsBlock, contact: contactBlock, map: mapBlock,
  timeline: timelineBlock, calculator: calculatorBlock, countdown: countdownBlock, downloads: downloadsBlock, spacer: spacerBlock,
  p_hero: pHero, p_facts: pFacts, p_about: pAbout, p_gallery: pGallery, p_units: pUnits, p_masterplan: pMasterplan, p_payment: pPayment,
  p_documents: pDocuments, p_progress: pProgress, p_location: pLocation, p_licenses: pLicenses, p_form: pForm,
};

/** A page's blocks; hidden ones only in the builder, project blocks only with a project. */
export function renderBlocks(ctx: PageContext, blocks: Block[]): string {
  const s: RenderState = { forms: 0, index: 0 };
  return blocks.map((b) => {
    if (b.hidden && !ctx.editor) return '';
    if (b.type.startsWith('p_') && !ctx.project) return '';
    try {
      return RENDERERS[b.type](ctx, b, s);
    } catch (error) {
      // One broken block must not take the page down: it is left out and reported.
      console.error('[site] block failed', b.type, b.id, error);
      return ctx.editor ? `<section class="blk" data-block="${esc(b.id)}"><div class="wrap"><p class="empty">${esc(b.type)}</p></div></section>` : '';
    } finally {
      s.index++;
    }
  }).join('');
}
