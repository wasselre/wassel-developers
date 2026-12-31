// One page of the file with the place a home was read from marked on it. Sizes are shares of the page, 0 to 1.
import { t } from './text.js';
import { el, icon, button } from './shell.js';
export function pageView({ src, spot, page }) {
  const label = t('page_picture', page), img = el('img', { src, alt: label, draggable: 'false' });
  const mark = spot && el('span', { class: `sheet__spot${spot.point ? ' sheet__spot--point' : ''}`, style: `left:${spot.x * 100}%;top:${spot.y * 100}%;width:${spot.w * 100}%;height:${spot.h * 100}%` });
  const paper = el('div', { class: 'sheet__paper' }, img, mark), view = el('div', { class: 'sheet__view', dir: 'ltr', tabindex: '0', role: 'group', 'aria-label': label }, paper);
  let fit = 0, scale = 0;
  const put = (next, x, y) => { // keeps the point (x, y) of the page in the middle of the window
    scale = Math.min(fit * 10, Math.max(fit, next));
    const w = img.naturalWidth * scale, h = img.naturalHeight * scale;
    paper.style.width = `${w}px`; paper.style.height = `${h}px`;
    view.scrollLeft = x * w - view.clientWidth / 2; view.scrollTop = y * h - view.clientHeight / 2;
    out.disabled = scale <= fit * 1.01; into.disabled = scale >= fit * 9.9;
  };
  const zoom = (by) => put(scale * by, (view.scrollLeft + view.clientWidth / 2) / paper.offsetWidth, (view.scrollTop + view.clientHeight / 2) / paper.offsetHeight);
  const start = () => {
    if (!img.naturalWidth || !view.clientWidth) return;
    const W = view.clientWidth / img.naturalWidth, H = view.clientHeight / img.naturalHeight; fit = Math.min(W, H);
    if (spot?.point) put(fit * 1.6, spot.x + spot.w / 2, spot.y + spot.h / 2); // only the middle of the home is known: show what is around it
    else if (spot) put(Math.min((W / spot.w) * 0.94, (H / spot.h) * 0.86, Math.max(W, fit) * 2.4), spot.x + spot.w / 2, spot.y + spot.h / 2); else put(fit, 0.5, 0.5);
  };
  const out = button(t('zoom_out'), { kind: 'icon', icon: 'minus', onclick: () => zoom(1 / 1.4) }), into = button(t('zoom_in'), { kind: 'icon', icon: 'plus', onclick: () => zoom(1.4) });
  const whole = button(t('zoom_fit'), { kind: 'icon', icon: 'fit', onclick: () => put(fit, 0.5, 0.5) });
  img.addEventListener('load', start); img.addEventListener('error', () => view.replaceChildren(el('p', { class: 'meta sheet__none', dir: 'auto' }, t('page_missing'))));
  new ResizeObserver(start).observe(view);
  view.addEventListener('pointerdown', (e) => { if (e.pointerType === 'mouse' && e.button === 0) view.setPointerCapture(e.pointerId); });
  view.addEventListener('pointermove', (e) => { if (view.hasPointerCapture(e.pointerId)) { view.scrollLeft -= e.movementX; view.scrollTop -= e.movementY; } });
  return el('div', { class: 'sheet' }, view, el('div', { class: 'sheet__tools' }, el('span', { class: 'meta' }, t('page_n', page)), out, into, whole));
}
