/**
 * The public site's pages. A page is the company's blocks (or the starter layout while
 * a fixed page has none); a project page is its arranged blocks or the default project
 * page; a unit page is generated for every unit. Facts come from app_site_public:
 * names, place, status, counts, ranges and unit facts from the rows the sales team
 * keeps, never typed twice. A free text with no English version stays off English pages.
 */
import { cleanBlocks, defaultProjectBlocks, starterBlocks, type Block, type PageKind } from '../../../src/lib/site/blocks.js';
import { area, dayDate, hasArabic, labelOf, num, placeText, price } from './format.js';
import { esc } from './html.js';
import { stateLabel, t } from './i18n.js';
import { icon } from './icons.js';
import {
  anchor, companyName, contactButtons, img, leadForm, legalName, link, logoUrl, mediaUrl, pageTarget, phoneLink, pick, pickAny, projectName, renderDocument, type PageContext,
} from './layout.js';
import { plainText } from './markdown.js';
import { mortgage, paymentPlans, postCards, projectCard, renderBlocks, unitCard, unitTitle } from './sections.js';
import { breadcrumbLd, organizationLd, unitLd, websiteLd } from './seo.js';
import type { PageDetail, ProjectDetail, Unit } from './types.js';

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);
const description = (text: string) => clip(text.replace(/\s+/g, ' ').trim(), 160);

/** The first words a page says, for its description when it has none of its own. */
function firstWords(ctx: PageContext, blocks: Block[]): string {
  for (const b of blocks) {
    for (const key of ['text', 'body']) {
      const v = b.props[key];
      if (v && typeof v === 'object') {
        const words = plainText(pick(ctx, v as { ar: string; en: string }));
        if (words) return words;
      }
    }
  }
  return '';
}

const META_PAGE: Record<PageKind, string> = { home: 'home', about: 'page', contact: 'page', privacy: 'page', terms: 'page', custom: 'custom', landing: 'landing', post: 'post' };
const KIND_TITLE: Partial<Record<PageKind, Parameters<typeof t>[1]>> = { about: 'about', contact: 'contact', privacy: 'privacy', terms: 'terms' };

// ---------------------------------------------------------------- pages made of blocks
export function blockPage(ctx: PageContext, page: PageDetail | null, kind: PageKind): string {
  const { lang } = ctx;
  let blocks = page ? cleanBlocks(page.blocks, 'page') : [];
  if (!blocks.length && kind !== 'custom' && kind !== 'landing' && kind !== 'post') blocks = starterBlocks(kind);
  // A privacy page with no words of its own says what the site does with what it collects.
  if (kind === 'privacy' && !firstWords(ctx, blocks)) {
    blocks = [{ id: 'privacydefault', type: 'text', props: { title: { ar: t('ar', 'privacy'), en: t('en', 'privacy') }, body: { ar: defaultPrivacy({ ...ctx, lang: 'ar' }), en: defaultPrivacy({ ...ctx, lang: 'en' }) }, align: 'start' } }];
  }
  ctx.page = page ?? { id: '', kind, slug: kind, title: { ar: '', en: '' }, blocks };
  const name = companyName(ctx);
  const title = pickAny(ctx, page?.title) || (KIND_TITLE[kind] ? t(lang, KIND_TITLE[kind]!) : name);
  const body = renderBlocks(ctx, blocks);
  const seoTitle = lang === 'en' ? page?.seo?.title_en : page?.seo?.title_ar;
  const seoDescription = lang === 'en' ? page?.seo?.description_en : page?.seo?.description_ar;
  const target = kind === 'post' || kind === 'custom' || kind === 'landing' ? pageTarget({ kind, slug: page?.slug ?? '' }) : pageTarget({ kind, slug: kind });
  const docTitle = seoTitle || (kind === 'home' ? (pick(ctx, ctx.draft.tagline) ? `${name} | ${pick(ctx, ctx.draft.tagline)}` : name) : `${title} | ${name}`);
  const desc = description(seoDescription || (kind === 'home' ? pick(ctx, ctx.draft.seo_description) : '') || firstWords(ctx, blocks) || pick(ctx, ctx.draft.seo_description) || t(lang, 'defaultHeroText'));
  return renderDocument(ctx, {
    title: docTitle,
    description: desc,
    target,
    jsonLd: kind === 'home' ? [organizationLd(ctx), websiteLd(ctx)] : [breadcrumbLd(ctx, [[t(lang, 'home'), { kind: 'home' }], [title, target]])],
    body: ctx.h1 ? body : `<h1 class="sr">${esc(title)}</h1>${body}`,
    hideNav: kind === 'landing' && page?.settings?.hide_nav === true,
    noindex: kind === 'landing' && page?.settings?.hide_nav === true,
    meta: { page: META_PAGE[kind] },
  });
}

// ---------------------------------------------------------------- lists
export function projectsPage(ctx: PageContext): string {
  const { lang, site } = ctx;
  const cities = [...new Map(site.projects.filter((p) => p.place?.city).map((p) => [p.place!.city!.en, p.place!.city!])).values()];
  const chips = cities.length > 1
    ? `<div class="filters" data-cards><button type="button" class="chip" data-filter="all" aria-pressed="true">${esc(t(lang, 'filterAll'))}</button>${cities.map((c) => `<button type="button" class="chip" data-filter="city" data-value="${esc(c.en)}" aria-pressed="false">${esc(lang === 'en' ? c.en : c.ar)}</button>`).join('')}</div>` : '';
  const body = `<div class="wrap sec"><nav class="crumbs" aria-label="breadcrumb"><a href="${esc(link(ctx, { kind: 'home' }))}">${esc(t(lang, 'home'))}</a><span>/</span><span>${esc(t(lang, 'projects'))}</span></nav>
<h1>${esc(t(lang, 'ourProjects'))}</h1>${chips}${site.projects.length ? `<div class="grid" data-card-list>${site.projects.map((p) => projectCard(ctx, p)).join('')}</div>` : `<p class="empty">${esc(t(lang, 'noProjects'))}</p>`}</div>`;
  return renderDocument(ctx, {
    title: `${t(lang, 'ourProjects')} | ${companyName(ctx)}`,
    description: description(site.projects.map((p) => projectName(ctx, p)).join(lang === 'ar' ? '، ' : ', ') || t(lang, 'defaultHeroText')),
    target: { kind: 'projects' },
    jsonLd: [breadcrumbLd(ctx, [[t(lang, 'home'), { kind: 'home' }], [t(lang, 'projects'), { kind: 'projects' }]])],
    body, meta: { page: 'projects' },
  });
}

export function newsPage(ctx: PageContext): string {
  const { lang } = ctx;
  const cards = postCards(ctx, 60);
  const body = `<div class="wrap sec"><nav class="crumbs" aria-label="breadcrumb"><a href="${esc(link(ctx, { kind: 'home' }))}">${esc(t(lang, 'home'))}</a><span>/</span><span>${esc(t(lang, 'news'))}</span></nav>
<h1>${esc(t(lang, 'news'))}</h1>${cards || `<p class="empty">${esc(t(lang, 'noPosts'))}</p>`}</div>`;
  return renderDocument(ctx, {
    title: `${t(lang, 'news')} | ${companyName(ctx)}`, description: description(t(lang, 'latestNews')), target: { kind: 'news' },
    jsonLd: [breadcrumbLd(ctx, [[t(lang, 'home'), { kind: 'home' }], [t(lang, 'news'), { kind: 'news' }]])], body, meta: { page: 'news' },
  });
}

export function postPage(ctx: PageContext, post: PageDetail): string {
  const { lang } = ctx;
  const blocks = cleanBlocks(post.blocks, 'page');
  ctx.page = post;
  const title = pickAny(ctx, post.title);
  const date = post.settings?.date;
  const cover = img(ctx, post.settings?.cover, { cls: 'post-cover', eager: true, alt: title });
  ctx.h1 = true;
  const body = `<article class="article"><header class="wrap a-head"><nav class="crumbs" aria-label="breadcrumb"><a href="${esc(link(ctx, { kind: 'home' }))}">${esc(t(lang, 'home'))}</a><span>/</span><a href="${esc(link(ctx, { kind: 'news' }))}">${esc(t(lang, 'news'))}</a></nav>
<h1>${esc(title)}</h1>${date ? `<time class="muted" datetime="${esc(date)}">${esc(dayDate(lang, date))}</time>` : ''}</header>${cover ? `<div class="wrap">${cover}</div>` : ''}${renderBlocks(ctx, blocks)}
<div class="wrap"><p><a class="btn btn-secondary" href="${esc(link(ctx, { kind: 'news' }))}">${esc(t(lang, 'backToNews'))}</a></p></div></article>`;
  const seoTitle = lang === 'en' ? post.seo?.title_en : post.seo?.title_ar;
  const seoDescription = lang === 'en' ? post.seo?.description_en : post.seo?.description_ar;
  const target = { kind: 'post' as const, slug: post.slug };
  const coverUrl = mediaUrl(ctx, post.settings?.cover);
  return renderDocument(ctx, {
    title: seoTitle || `${title} | ${companyName(ctx)}`,
    description: description(seoDescription || pick(ctx, post.settings?.summary) || firstWords(ctx, blocks) || title),
    target, image: coverUrl || undefined,
    jsonLd: [breadcrumbLd(ctx, [[t(lang, 'home'), { kind: 'home' }], [t(lang, 'news'), { kind: 'news' }], [title, target]]), strip({
      '@context': 'https://schema.org', '@type': 'NewsArticle', headline: title, datePublished: date || undefined, image: coverUrl || undefined, inLanguage: lang,
      publisher: strip({ '@type': 'Organization', name: companyName(ctx), logo: logoUrl(ctx) || undefined }),
    })],
    body, meta: { page: 'post' },
  });
}

function strip<T extends Record<string, unknown>>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined && v !== '')) as T;
}

// ---------------------------------------------------------------- one project
export function projectPage(ctx: PageContext, p: ProjectDetail): string {
  const { lang } = ctx;
  ctx.project = p;
  const blocks = p.blocks ? cleanBlocks(p.blocks, 'project') : defaultProjectBlocks();
  const name = projectName(ctx, p);
  const place = placeText(lang, p.place);
  const body = renderBlocks(ctx, blocks);
  const seoTitle = lang === 'en' ? p.seo?.title_en : p.seo?.title_ar;
  const seoDescription = lang === 'en' ? p.seo?.description_en : p.seo?.description_ar;
  const summary = pick(ctx, p.summary);
  const generated = [name, place, p.counts.available ? t(lang, 'availableOf', { n: num(p.counts.available), total: num(p.counts.total) }) : '',
    p.price ? `${t(lang, 'from')} ${price(lang, p.price.min)}` : ''].filter(Boolean).join(' · ');
  return renderDocument(ctx, {
    title: seoTitle || `${name}${place ? ` — ${place}` : ''} | ${companyName(ctx)}`,
    description: description(seoDescription || summary || generated),
    target: { kind: 'project', slug: p.slug },
    image: mediaUrl(ctx, p.cover) || undefined,
    jsonLd: [breadcrumbLd(ctx, [[t(lang, 'home'), { kind: 'home' }], [t(lang, 'projects'), { kind: 'projects' }], [name, { kind: 'project', slug: p.slug }]])],
    view: { name, kind: 'project' },
    body: ctx.h1 ? body : `<h1 class="sr">${esc(name)}</h1>${body}`,
    meta: { page: 'project', project_id: p.id },
  });
}

// ---------------------------------------------------------------- one unit
/** The project page's floor plans for this unit: a plan for its model, else the project's plans. */
function unitPlans(ctx: PageContext, p: ProjectDetail, u: Unit): string {
  const docs = (p.blocks ? cleanBlocks(p.blocks, 'project') : []).filter((b) => b.type === 'p_documents' && !b.hidden)
    .flatMap((b) => (Array.isArray(b.props.items) ? b.props.items as Array<Record<string, unknown>> : []))
    .filter((it) => it.kind === 'plan');
  const model = (u.model ?? '').trim().toLowerCase();
  const forModel = docs.filter((it) => typeof it.model === 'string' && it.model.trim().toLowerCase() === model && model);
  const list = forModel.length ? forModel : docs.filter((it) => !it.model);
  return list.map((it) => {
    const label = pick(ctx, it.label as { ar: string; en: string }) || t(ctx.lang, 'floorPlan');
    const image = typeof it.image === 'string' ? img(ctx, it.image, { alt: label, sizes: '(max-width: 900px) 100vw, 700px' }) : '';
    const file = typeof it.file === 'string' ? mediaUrl(ctx, it.file) : '';
    if (image) return `<figure class="plan-img"><a href="${esc(mediaUrl(ctx, it.image as string))}" data-lb-item>${image}</a><figcaption>${esc(label)}</figcaption></figure>`;
    return file ? `<p>${anchor(file, `${icon('ruler', 20)}<span>${esc(label)}</span>`, 'class="btn btn-secondary" data-track="download" download')}</p>` : '';
  }).join('');
}

export function unitPage(ctx: PageContext, p: ProjectDetail, u: Unit): string {
  const { lang, draft, site } = ctx;
  ctx.project = p;
  const projectTitle = projectName(ctx, p);
  const title = unitTitle(ctx, u);
  const place = placeText(lang, p.place);
  const facts = [
    u.price ? [t(lang, 'price'), price(lang, u.price)] : null,
    u.area ? [t(lang, 'area'), area(lang, u.area)] : null,
    u.total_area && u.total_area !== u.area ? [t(lang, 'totalArea'), area(lang, u.total_area)] : null,
    u.private_area ? [t(lang, 'privateArea'), area(lang, u.private_area)] : null,
    u.yard_area ? [t(lang, 'yardArea'), area(lang, u.yard_area)] : null,
    u.balcony_area ? [t(lang, 'balconyArea'), area(lang, u.balcony_area)] : null,
    u.terrace_area ? [t(lang, 'terraceArea'), area(lang, u.terrace_area)] : null,
    u.bedrooms != null ? [t(lang, 'bedrooms'), num(u.bedrooms)] : null,
    u.bathrooms != null ? [t(lang, 'bathrooms'), num(u.bathrooms)] : null,
    u.floor ? [t(lang, 'floor'), labelOf(lang, u.floor)] : null,
    u.building ? [t(lang, 'building'), u.building] : null,
    u.block ? [t(lang, 'block'), u.block] : null,
    u.model ? [t(lang, 'model'), u.model] : null,
    u.view && (lang === 'ar' || !hasArabic(u.view)) ? [t(lang, 'view'), u.view] : null,
    u.facade?.length ? [t(lang, 'facade'), u.facade.map((f) => labelOf(lang, f)).join(lang === 'ar' ? '، ' : ', ')] : null,
  ].filter((x): x is string[] => !!x);
  const components = (u.components ?? []).map((c) => labelOf(lang, c)).filter((c) => lang === 'ar' || !hasArabic(c));
  const similar = draft.unit_page.similar
    ? (p.units ?? []).filter((o) => o.id !== u.id && o.state === 'available').sort((a, b) => Number(b.type?.value === u.type?.value) - Number(a.type?.value === u.type?.value)
      || Math.abs((a.bedrooms ?? 0) - (u.bedrooms ?? 0)) - Math.abs((b.bedrooms ?? 0) - (u.bedrooms ?? 0))).slice(0, 6) : [];
  const plans = unitPlans(ctx, p, u);
  const payment = draft.unit_page.calculator && u.state === 'available' ? paymentPlans(ctx, p, true, u.price) : '';
  const loan = draft.unit_page.calculator && u.price && u.state === 'available' ? mortgage(ctx, { price: u.price, down: 10, rate: 5, years: 25 }) : '';
  const canReserve = draft.unit_page.reserve && site.features.reservations === 'request' && u.state === 'available';
  const save = {
    url: link(ctx, { kind: 'unit', slug: p.slug, ref: u.ref }), title, project: projectTitle, place, image: p.cover ? mediaUrl(ctx, p.cover) : '',
    price: u.price ? price(lang, u.price) : '', area: u.area ? area(lang, u.area) : '', bedrooms: u.bedrooms != null ? num(u.bedrooms) : '',
    floor: labelOf(lang, u.floor), state: u.state, stateLabel: stateLabel(lang, u.state),
  };
  const tools = `<div class="tools">${draft.unit_page.share ? `<button type="button" class="tool" data-share>${icon('share', 18)}<span>${esc(t(lang, 'share'))}</span></button>` : ''}<button type="button" class="tool" data-fav="${esc(JSON.stringify(save))}" aria-pressed="false">${icon('heart', 18)}<span data-fav-label>${esc(t(lang, 'save'))}</span></button></div>`;
  ctx.h1 = true;
  const body = `<div class="wrap"><nav class="crumbs" aria-label="breadcrumb"><a href="${esc(link(ctx, { kind: 'home' }))}">${esc(t(lang, 'home'))}</a><span>/</span><a href="${esc(link(ctx, { kind: 'projects' }))}">${esc(t(lang, 'projects'))}</a><span>/</span><a href="${esc(link(ctx, { kind: 'project', slug: p.slug }))}">${esc(projectTitle)}</a><span>/</span><span>${esc(title)}</span></nav>
<div class="uhead"><div><h1 class="ptitle">${esc(title)}</h1><p class="muted">${esc([projectTitle, place].filter(Boolean).join(' — '))}</p>
<div class="tags"><span class="badge s-${u.state}">${esc(stateLabel(lang, u.state))}</span></div></div><div class="uprice">${u.price ? `<b>${esc(price(lang, u.price))}</b>` : u.state === 'available' && p.price_display === 'hidden' ? `<b>${esc(t(lang, 'priceOnRequest'))}</b>` : ''}${tools}</div></div>
<div class="cols"><div>
${p.cover ? `<div class="u-cover">${img(ctx, p.cover, { alt: projectTitle, eager: true, sizes: '(max-width: 1000px) 100vw, 760px' })}</div>` : ''}
${facts.length ? `<section class="panel"><h2>${esc(t(lang, 'unit'))}</h2><dl class="dl">${facts.map(([k, v]) => `<div><dt>${esc(k!)}</dt><dd>${esc(v!)}</dd></div>`).join('')}</dl></section>` : ''}
${components.length ? `<section class="panel"><h2>${esc(t(lang, 'components'))}</h2><ul class="list">${components.map((c) => `<li>${esc(c)}</li>`).join('')}</ul></section>` : ''}
${plans ? `<section class="panel"><h2>${esc(t(lang, 'floorPlan'))}</h2>${plans}</section>` : ''}
${payment ? `<section class="panel"><h2>${esc(t(lang, 'payCalc'))}</h2>${payment}</section>` : ''}
${loan ? `<section class="panel"><h2>${esc(t(lang, 'calcTitle'))}</h2>${loan}</section>` : ''}
${canReserve ? `<section class="panel reserve" id="reserve"><h2>${esc(t(lang, 'reserveTitle'))}</h2><p class="muted">${esc(t(lang, 'reserveIntro'))}</p>${leadForm(ctx, { kinds: ['reservation'], project: p.slug, unit: u.ref, subject: `${projectTitle} — ${title}`, id: 'f-reserve', fields: ['email', 'financing'], button: t(lang, 'kindReservation') })}</section>` : ''}
${similar.length ? `<section class="panel"><h2>${esc(t(lang, 'moreInProject'))}</h2><div class="grid ugrid">${similar.map((o) => unitCard(ctx, o, p.slug)).join('')}</div></section>` : ''}
<p><a class="btn btn-secondary" href="${esc(link(ctx, { kind: 'project', slug: p.slug }))}">${esc(t(lang, 'backToProject'))}</a></p>
</div><aside class="aside"><div class="panel">${leadForm(ctx, { kinds: site.features.booking.enabled ? ['visit', 'interest', 'callback'] : ['interest', 'visit', 'callback'], project: p.slug, unit: u.ref, subject: `${projectTitle} — ${title}`, title: t(lang, 'formTitleUnit'), booking: true })}</div>
${contactButtons(ctx, `${projectTitle} — ${title}`)}${canReserve ? `<p><a class="btn btn-secondary btn-wide" href="#reserve">${esc(t(lang, 'reserveTitle'))}</a></p>` : ''}</aside></div></div>`;
  return renderDocument(ctx, {
    title: `${title} — ${projectTitle} | ${companyName(ctx)}`,
    description: description(facts.slice(0, 5).map(([k, v]) => `${k}: ${v}`).join(' · ') + (place ? ` · ${place}` : '')),
    target: { kind: 'unit', slug: p.slug, ref: u.ref },
    image: mediaUrl(ctx, p.cover) || undefined,
    jsonLd: [breadcrumbLd(ctx, [[t(lang, 'home'), { kind: 'home' }], [t(lang, 'projects'), { kind: 'projects' }], [projectTitle, { kind: 'project', slug: p.slug }], [title, { kind: 'unit', slug: p.slug, ref: u.ref }]]),
      unitLd(ctx, p, u, title)],
    view: { name: `${projectTitle} — ${title}`, kind: 'unit' },
    body, meta: { page: 'unit', project_id: p.id, unit_id: u.id },
  });
}

// ---------------------------------------------------------------- saved homes, visit booking
export function favoritesPage(ctx: PageContext): string {
  const { lang } = ctx;
  const body = `<div class="wrap sec"><h1>${esc(t(lang, 'savedTitle'))}</h1><p class="muted">${esc(t(lang, 'savedNote'))}</p>
<div data-favorites><p class="empty">${esc(t(lang, 'savedEmpty'))}</p></div></div>`;
  return renderDocument(ctx, { title: `${t(lang, 'savedTitle')} | ${companyName(ctx)}`, description: t(lang, 'savedEmpty'), target: { kind: 'favorites' }, noindex: true, body, meta: { page: 'favorites' } });
}

export function bookPage(ctx: PageContext): string {
  const { lang, site } = ctx;
  const chosen = ctx.query.get('project') ?? '';
  const project = site.projects.find((p) => p.slug === chosen);
  ctx.h1 = true;
  const form = leadForm(ctx, {
    kinds: ['visit'], project: project?.slug, choices: project ? undefined : site.projects, subject: project ? projectName(ctx, project) : companyName(ctx),
    booking: true, fields: ['email'], title: project ? projectName(ctx, project) : undefined,
  });
  const body = `<div class="wrap sec narrow"><h1>${esc(t(lang, 'bookTitle'))}</h1>${site.features.booking.enabled ? '' : `<p class="muted">${esc(t(lang, 'noSlots'))}</p>`}<div class="panel">${form}</div>${contactButtons(ctx, companyName(ctx))}</div>`;
  return renderDocument(ctx, { title: `${t(lang, 'bookTitle')} | ${companyName(ctx)}`, description: t(lang, 'visitNote'), target: { kind: 'book' }, body, meta: { page: 'book' } });
}

// ---------------------------------------------------------------- privacy
/** The policy a company has until it writes its own: what the site collects and why, in plain words. */
export function defaultPrivacy(ctx: PageContext): string {
  const { lang, site } = ctx;
  const who = legalName(ctx) || companyName(ctx);
  const contact = [site.company.email, site.company.phone].filter(Boolean).join(lang === 'ar' ? ' أو ' : ' or ');
  const tags = Object.keys(site.tags ?? {}).length > 0;
  return lang === 'ar'
    ? [`تشرح هذه السياسة كيف تتعامل ${who} مع البيانات التي ترسلها عبر هذا الموقع.`,
      'ما نجمعه: الاسم ورقم الجوال، وما تختاره من بريد إلكتروني ورسالة ووقت مناسب للتواصل، والمشروع أو الوحدة التي تسأل عنها، والصفحة والإعلان اللذان أوصلاك إلينا.',
      'لماذا نجمعه: للرد على طلبك والتواصل معك بخصوصه وترتيب زيارة إن طلبتها. لا نرسل لك عروضًا تسويقية إلا إذا وافقت على ذلك بشكل منفصل، ويمكنك سحب موافقتك متى شئت.',
      'عدّ الزيارات: يعدّ الموقع زياراته دون ملفات تعريف ارتباط ودون حفظ عنوان جهازك.',
      'من يطّلع عليه: فريق المبيعات لدينا ومن يقدّمون لنا خدمات تشغيل الموقع والتواصل، ولا نبيع بياناتك لأي جهة.',
      tags ? 'يستخدم الموقع أدوات قياس وإعلانات لمعرفة أداء صفحاتنا وإعلاناتنا.' : '',
      `حقوقك: يمكنك طلب الاطلاع على بياناتك أو تصحيحها أو حذفها${contact ? ` بالتواصل معنا عبر ${contact}` : ''}.`].filter(Boolean).join('\n\n')
    : [`This policy explains how ${who} handles the details you send through this site.`,
      'What we collect: your name and mobile number, the email, message and contact time you choose to give, the project or unit you ask about, and the page and ad that brought you to us.',
      'Why: to answer your request, contact you about it and arrange a visit if you ask for one. We send you offers only if you agree to that separately, and you can withdraw that agreement at any time.',
      'Counting visits: the site counts its visits without cookies and without keeping your device\'s address.',
      'Who sees it: our sales team and the providers who run this site and our messaging for us. We do not sell your details to anyone.',
      tags ? 'This site uses analytics and advertising tools to measure how our pages and ads perform.' : '',
      `Your rights: you can ask to see, correct or delete your details${contact ? ` by contacting us at ${contact}` : ''}.`].filter(Boolean).join('\n\n');
}

// ---------------------------------------------------------------- not found, offline, preview gate
export function notFoundPage(ctx: PageContext): string {
  const { lang } = ctx;
  const body = `<div class="wrap page-center"><div><h1>${esc(t(lang, 'notFoundTitle'))}</h1><p class="muted">${esc(t(lang, 'notFoundText'))}</p>
<div class="btns" style="justify-content:center"><a class="btn btn-primary" href="${esc(link(ctx, { kind: 'home' }))}">${esc(t(lang, 'home'))}</a><a class="btn btn-secondary" href="${esc(link(ctx, { kind: 'projects' }))}">${esc(t(lang, 'projects'))}</a></div></div></div>`;
  return renderDocument(ctx, { title: `${t(lang, 'notFoundTitle')} | ${companyName(ctx)}`, description: t(lang, 'notFoundText'), target: null, noindex: true, body });
}

export function holdingPage(ctx: PageContext): string {
  const { lang, site } = ctx;
  const logo = logoUrl(ctx);
  const name = companyName(ctx);
  const tel = phoneLink(ctx);
  const body = `<div class="page-center"><div><div class="logo">${logo ? `<img src="${esc(logo)}" alt="${esc(name)}" width="200" height="50" style="height:56px">` : `<span style="font-size:28px">${esc(name)}</span>`}</div>
<h1>${esc(t(lang, 'comingSoon'))}</h1><p class="muted">${esc(t(lang, 'comingSoonText'))}</p>
<div class="btns" style="justify-content:center">${tel ? `<a class="btn btn-primary" href="${esc(tel)}" dir="ltr">${esc(site.company.phone)}</a>` : ''}${site.company.email ? `<a class="btn btn-secondary" href="mailto:${esc(site.company.email)}">${esc(site.company.email)}</a>` : ''}</div></div></div>`;
  return renderDocument(ctx, { title: name || t(lang, 'comingSoon'), description: t(lang, 'comingSoonText'), target: null, noindex: true, bare: true, body });
}

export function previewGatePage(ctx: PageContext): string {
  const body = `<div class="page-center"><div><h1>${esc(t(ctx.lang, 'previewBanner'))}</h1><p class="muted">${esc(t(ctx.lang, 'previewNeeded'))}</p></div></div>`;
  return renderDocument(ctx, { title: t(ctx.lang, 'previewBanner'), description: t(ctx.lang, 'previewNeeded'), target: null, noindex: true, bare: true, body });
}
