// The parts every page shares: el, icon, button, page (side menu + top), overlay, confirm, select, openList, banner, say.
import { t, lang, setLang } from './text.js';
document.documentElement.lang = lang;
document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';

export function el(tag, attrs, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v === true ? '' : v);
  }
  n.append(...kids.flat().filter((x) => x != null && x !== false));
  return n;
}
const SHAPES = {
  chats: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  clients: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
  projects: '<path d="M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z"/><path d="M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2M10 6h4M10 10h4M10 14h4M10 18h4"/>',
  sales: '<path d="m22 7-8.5 8.5-5-5L2 17"/><path d="M16 7h6v6"/>',
  marketing: '<path d="m3 11 18-5v12L3 14v-3z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/>',
  file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4M10 9H8M16 13H8M16 17H8"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/>', globe: '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20M2 12h20"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>', down: '<path d="m6 9 6 6 6-6"/>', next: '<path d="m9 18 6-6-6-6"/>', check: '<path d="M20 6 9 17l-5-5"/>', again: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
  trash: '<path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M10 11v6M14 11v6"/>', more: '<circle cx="12" cy="5" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="12" cy="19" r="1"/>',
  up: '<path d="m18 15-6-6-6 6"/>', plus: '<path d="M5 12h14M12 5v14"/>', minus: '<path d="M5 12h14"/>', fit: '<path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3"/>',
  edit: '<path d="M21.2 6.8a2.8 2.8 0 0 0-4-4L3.8 16.2a2 2 0 0 0-.5.8L2 21.4a.5.5 0 0 0 .6.6l4.4-1.3a2 2 0 0 0 .8-.5zM15 5l4 4"/>', save: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>', info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>', warn: '<path d="m21.7 18-8-14a2 2 0 0 0-3.4 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3M12 9v4M12 17h.01"/>',
  alert: '<circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/>',
};
export function icon(name) {
  const flip = name === 'next' && lang === 'ar' ? ' style="transform:scaleX(-1)"' : '';
  return document.createRange().createContextualFragment(`<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"${flip}>${SHAPES[name]}</svg>`).firstChild;
}
// kind: main, secondary, quiet, danger, icon (icon only: `label` becomes its spoken name). href makes it a link.
export function button(label, { kind = 'secondary', icon: shape, href, ...attrs } = {}) {
  const only = kind === 'icon';
  return el(href ? 'a' : 'button', { class: `btn btn--${kind}`, ...(href ? { href } : { type: 'button' }), ...(only ? { 'aria-label': label, title: label } : {}), ...attrs }, shape && icon(shape), !only && label);
}
export const busy = (b, on) => { b.disabled = on; on ? b.setAttribute('aria-busy', 'true') : b.removeAttribute('aria-busy'); };
// A page of this site.
export const link = (page, params = {}) => { const q = new URLSearchParams(params); return q.size ? `${page}?${q}` : page; };

const live = el('div', { class: 'sr-only', role: 'status' });
export const say = (text) => { live.textContent = text; };
// Draws the frame and returns { content, actions, setTitle }. crumbs: [[words, href or null], ...]; the last one is this page.
export function page({ title, crumbs, current = 'projects' }) {
  const h1 = el('h1', {}, title), actions = el('div', { class: 'page-top__actions' }), content = el('div', {});
  const item = (k) => el('li', {}, el('a', { class: 'side__item', href: link('index.html'), 'aria-current': k === current && 'page' }, icon(k), t(k)));
  const crumb = ([words, href], i) => [i > 0 && icon('next'), el('li', { 'aria-current': i === crumbs.length - 1 && 'page' }, href ? el('a', { href }, words) : el('bdi', {}, words))];
  document.body.replaceChildren(el('div', { class: 'app', id: 'app' },
    el('aside', { class: 'side' }, el('div', { class: 'side__logo' }, el('img', { src: 'assets/wassel-logo-earth.svg', alt: t('wassel') })), el('nav', { 'aria-label': t('menu') }, el('ul', { class: 'side__list' }, ['projects'].map(item)))),
    el('main', { class: 'main' }, el('header', { class: 'page-top' },
      el('div', { class: 'page-top__bar' }, el('nav', { 'aria-label': t('path') }, el('ol', { class: 'crumbs' }, crumbs.flatMap(crumb))), button(t('other_language'), { kind: 'quiet', icon: 'globe', lang: lang === 'ar' ? 'en' : 'ar', onclick: () => setLang(lang === 'ar' ? 'en' : 'ar') })),
      el('div', { class: 'page-top__row' }, h1, actions)), content)), live);
  const setTitle = (words) => { h1.textContent = words; document.title = `${words} · ${t('wassel')}`; };
  setTitle(title);
  return { content, actions, setTitle };
}
export function banner(text, { action, onclick } = {}) { return el('div', { class: 'banner', role: 'alert' }, icon('alert'), el('p', {}, text), action && button(action, { onclick })); }

// Centred pop-up. Closes with its button, Escape or a click outside. Returns { close, card }.
export function overlay({ title, body, actions, wide, onclose }) {
  const app = document.getElementById('app'), before = document.activeElement;
  const close = () => { root.remove(); document.removeEventListener('keydown', keys); app.inert = false; if (before?.isConnected) before.focus(); onclose?.(); };
  const keys = (e) => { if (e.key === 'Escape') close(); };
  const card = el('div', { class: `overlay__card${wide ? ' overlay__card--wide' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'overlay-title', tabindex: '-1', style: 'outline:0' },
    el('div', { class: 'overlay__head' }, el('h2', { id: 'overlay-title' }, title), button(t('close'), { kind: 'icon', icon: 'x', onclick: () => close() })), el('div', { class: 'overlay__body' }, body), el('div', { class: 'overlay__actions' }, actions));
  const root = el('div', { class: 'overlay' }, el('div', { class: 'overlay__back', onclick: () => close() }), card);
  document.body.append(root); app.inert = true; document.addEventListener('keydown', keys); card.focus();
  return { close, card };
}
// Asks before something that cannot be taken back. `run` may fail: the message shows in the pop-up, which stays open.
export function confirm({ title, text, action, kind = 'danger', run, errorText }) {
  const note = el('div', {}), go = button(action, { kind, onclick: async () => { busy(go, true); try { await run(); box.close(); } catch (e) { busy(go, false); note.replaceChildren(banner(errorText(e.code))); } } });
  const box = overlay({ title, body: [note, el('p', {}, text)], actions: [go, button(t('cancel'), { onclick: () => box.close() })] });
  return box;
}
// The one list card: under a box (role listbox) or a "more" button (role menu). items: [{ value, label, icon }].
export function openList(anchor, items, { role = 'menu', selected, label, onpick }) {
  const r = anchor.getBoundingClientRect(), width = role === 'listbox' ? r.width : 208;
  const close = (focus) => { box.remove(); anchor.setAttribute('aria-expanded', 'false'); removeEventListener('pointerdown', away, true); removeEventListener('scroll', gone, true); removeEventListener('resize', gone); if (focus) anchor.focus(); };
  const gone = (e) => { if (!box.contains(e.target)) close(false); }, away = (e) => { if (!box.contains(e.target) && !anchor.contains(e.target)) close(false); };
  const box = el('div', { class: 'list', role, 'aria-label': label, style: `width:${width}px` }, items.map((x) => el('button', { type: 'button', class: 'list__item', role: role === 'listbox' ? 'option' : 'menuitem', 'aria-selected': role === 'listbox' && String(x.value === selected), onclick: () => { close(true); onpick(x.value); } }, x.icon && icon(x.icon), el('span', {}, x.label), x.value === selected && icon('check'))));
  const move = { ArrowDown: 1, ArrowUp: -1 };
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); close(true); }
    if (move[e.key]) { e.preventDefault(); const all = [...box.children]; all[(all.indexOf(document.activeElement) + move[e.key] + all.length) % all.length].focus(); }
  });
  document.body.append(box);
  const h = box.offsetHeight, end = lang === 'ar' ? r.left : r.right - width;
  box.style.left = `${role === 'listbox' ? r.left : Math.max(8, Math.min(end, innerWidth - width - 8))}px`;
  box.style.top = `${r.bottom + 4 + h > innerHeight && r.top - 4 - h > 0 ? r.top - 4 - h : r.bottom + 4}px`;
  anchor.setAttribute('aria-expanded', 'true');
  addEventListener('pointerdown', away, true); addEventListener('scroll', gone, true); addEventListener('resize', gone);
  (box.querySelector('[aria-selected="true"]') ?? box.firstChild).focus();
}
// Drop-down with its label above. options: [{ value, label }].
export function select({ label, options, value, onchange }) {
  const id = `s${Math.random().toString(36).slice(2, 7)}`, shown = el('span', { id: `${id}v` }, options.find((o) => o.value === value)?.label);
  const box = el('button', { type: 'button', class: 'select', 'aria-haspopup': 'listbox', 'aria-expanded': 'false', 'aria-labelledby': `${id} ${id}v`, onclick: () => { if (box.getAttribute('aria-expanded') === 'true') return; openList(box, options, { role: 'listbox', selected: value, label, onpick: (v) => { value = v; shown.textContent = options.find((o) => o.value === v).label; onchange(v); } }); } }, shown, icon('down'));
  return el('div', { class: 'field' }, el('span', { class: 'field__label', id }, label), box);
}
