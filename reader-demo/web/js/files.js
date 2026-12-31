// The files page: the list, adding a file, watching it being read, stopping, reading again, removing.
import { api } from './api.js';
import { t, when, isolate, errorText } from './text.js';
import { el, icon, button, busy, link, page, overlay, confirm, openList, select, banner, say } from './shell.js';
const TYPES = ['price_list', 'unit_plan', 'floor_plan', 'project'], SLOTS = ['list', 'plans', 'brochure'], ACCEPT = /\.(pdf|jpe?g|png)$/i;
const TONE = { review: ' chip--success', saved: ' chip--success', failed: ' chip--danger' }, active = (f) => f.state === 'waiting' || f.state === 'reading';
const { content, actions } = page({ title: t('files'), crumbs: [[t('projects'), null], [t('files'), null]] });
const rows = new Map(), note = el('div', {}), body = el('tbody', {}), room = el('div', {});
content.append(note, room);
const head = ['file', 'type', 'status', 'pages', 'units'].map((k) => el('th', { scope: 'col' }, t(k)));
const table = el('div', { class: 'table-box' }, el('table', { class: 'table' }, el('thead', {}, el('tr', {}, head, el('th', { scope: 'col' }, el('span', { class: 'sr-only' }, t('actions'))))), body));

const act = async (b, run) => { busy(b, true); note.replaceChildren(); try { put(await run()); } catch (e) { busy(b, false); note.replaceChildren(banner(errorText(e.code))); } };
const again = (f, b) => (f.state === 'review' || f.state === 'saved'
  ? confirm({ title: t('again_title'), text: t('again_text', isolate(f.name)), action: t('read_again'), kind: 'main', errorText, run: async () => put(await api.readAgain(f.id)) })
  : act(b, () => api.readAgain(f.id)));
const remove = (f) => confirm({ title: t('remove_title'), text: t('remove_text', isolate(f.name)), action: t('remove'), errorText, run: async () => { await api.remove(f.id); rows.get(f.id)?.row.remove(); rows.delete(f.id); draw(); say(t('removed')); } });

function progress(f) {
  const n = Math.min(f.pages_done + 1, f.pages_total), words = f.state === 'waiting' || !f.pages_total ? t('reading_soon') : t('reading_page', n, f.pages_total);
  return [words, f.pages_total ? Math.round((f.pages_done / f.pages_total) * 100) : 0];
}
function cells(f) {
  const [words, share] = progress(f), can = !['wrong_type', 'too_big'].includes(f.message), items = [];
  if (!active(f) && can) items.push({ value: 'again', label: t('read_again'), icon: 'again' });
  items.push({ value: 'remove', label: t('remove'), icon: 'trash' });
  const more = button(t('more', isolate(f.name)), { kind: 'icon', icon: 'more', 'aria-haspopup': 'menu', 'aria-expanded': 'false', onclick: () => openList(more, items, { label: t('actions'), onpick: (v) => (v === 'again' ? again(f, more) : remove(f)) }) });
  const first = active(f) ? button(t('stop'), { kind: 'quiet', onclick: () => act(first, () => api.stop(f.id)) })
    : f.state === 'review' || f.state === 'saved' ? button(t('open_review'), { href: link('review.html', { file: f.id }) })
    : can && button(t('read_again'), { icon: 'again', onclick: () => again(f, first) });
  return [
    el('td', {}, el('div', { class: 'table__name' }, icon('file'), el('div', {}, el('b', {}, el('bdi', {}, f.name)), el('div', { class: 'meta' }, when(f.added_at)), f.state === 'failed' && el('div', { class: 'wrong' }, errorText(f.message))))),
    el('td', { class: 'nowrap' }, t(f.type)), el('td', {}, el('span', { class: `chip${TONE[f.state] ?? ''}` }, t(f.state))),
    active(f) ? el('td', { colspan: 2 }, el('div', { class: 'progress' }, el('span', {}, words), el('div', { class: 'progress__track', role: 'progressbar', 'aria-valuenow': share, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-label': words }, el('div', { class: 'progress__fill', style: `width:${share}%` }))))
      : [el('td', {}, f.pages_total ? String(f.pages_total) : '–'), el('td', {}, f.state === 'review' || f.state === 'saved' ? String(f.homes) : '–')],
    el('td', {}, el('div', { class: 'table__actions' }, first, more)),
  ];
}
// One row per file. While a file is read only its progress changes, so the Stop button keeps its place and focus.
function put(f) {
  const old = rows.get(f.id), row = old?.row ?? el('tr', {});
  if (old && active(f) && old.f.state === f.state) {
    const [words, share] = progress(f), bar = row.querySelector('.progress__track');
    row.querySelector('.progress > span').textContent = words; bar.setAttribute('aria-valuenow', share); bar.setAttribute('aria-label', words); bar.firstChild.style.width = `${share}%`;
  } else if (!old || JSON.stringify(old.f) !== JSON.stringify(f)) {
    const had = row.contains(document.activeElement);
    row.replaceChildren(...cells(f).flat());
    if (had) row.querySelector('.btn').focus();
    if (old) say(`${f.name}: ${t(f.state)}`);
  }
  rows.set(f.id, { f, row });
  if (!old) { body.prepend(row); draw(); }
}
function draw() {
  const none = !rows.size, add = () => button(t('upload'), { kind: 'main', icon: 'upload', onclick: () => openUpload() });
  actions.replaceChildren(...(none ? [] : [add()]));
  room.replaceChildren(none ? el('div', { class: 'card empty' }, el('div', { class: 'empty__icon' }, icon('file')), el('h2', {}, t('empty_title')), el('p', {}, t('empty_text')), add()) : table);
}
async function load() {
  note.replaceChildren();
  const wait = setTimeout(() => room.replaceChildren(el('div', { class: 'table-box', 'aria-busy': 'true' }, [1, 2, 3].map(() => el('div', { class: 'shape' })))), 300);
  try { const all = await api.files(); clearTimeout(wait); all.sort((a, b) => a.added_at.localeCompare(b.added_at)).forEach(put); draw(); } catch { clearTimeout(wait); room.replaceChildren(); note.replaceChildren(banner(t('err_load'), { action: t('retry'), onclick: load })); }
}
let lost = false;
setInterval(async () => {
  for (const { f } of [...rows.values()].filter((r) => active(r.f))) {
    try { const now = await api.file(f.id); if (rows.has(f.id)) put(now); if (lost) { lost = false; note.replaceChildren(); } }
    catch (e) { if (e.code === 'no_connection' && !lost) { lost = true; note.replaceChildren(banner(errorText(e.code))); } }
  }
}, 1000);

let open = false;
function openUpload(dropped) {
  if (open) return; open = true;
  let type = 'price_list', parts = {};
  const wrong = el('div', {}), space = el('div', {}), why = el('p', { class: 'meta' });
  const start = button(t('start'), { kind: 'main', onclick: async () => {
    busy(start, true); wrong.replaceChildren();
    try { put(await api.upload(type, parts)); box.close(); say(t('uploaded')); } catch (e) { busy(start, false); wrong.replaceChildren(banner(errorText(e.code))); }
  } });
  const many = (slot) => slot === 'file' || slot === 'list'; // pages kept as separate pictures belong to one file
  const take = (slot, picked) => { const files = [...picked].slice(0, many(slot) ? undefined : 1); wrong.replaceChildren(); if (!files.length) return; if (!files.every((f) => ACCEPT.test(f.name))) { wrong.replaceChildren(banner(t('err_wrong_type'))); return; } parts[slot] = type === 'floor_plan' ? files : files.sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true })); show(); };
  const place = (slot) => {
    const files = parts[slot], file = files && { name: t('files_n', files[0].name, files.length - 1), size: files.reduce((s, f) => s + f.size, 0) }, big = slot === 'file' && !file;
    const input = el('input', { type: 'file', accept: '.pdf,.jpg,.jpeg,.png', hidden: true, multiple: many(slot), 'data-slot': slot, onchange: () => { take(slot, input.files); input.value = ''; } });
    const pick = button(t(file ? 'change_file' : 'choose_file'), { onclick: () => input.click() });
    const size = file && `${(file.size / 1048576 >= 0.1 ? file.size / 1048576 : 0.1).toFixed(1)} MB`;
    const spot = big ? el('div', { class: 'drop' }, icon('upload'), el('div', {}, el('b', {}, t('drop_here')), el('div', { class: 'meta' }, t('drop_hint'))), pick, input)
      : el('div', { class: `slot${file ? ' slot--full' : ''}` }, icon(file ? 'file' : 'upload'), el('div', { class: 'slot__text' }, slot === 'file' ? el('b', {}, file.name) : el('b', {}, t(slot)), el('span', { class: 'meta' }, slot === 'file' ? el('bdi', {}, size) : file ? file.name : t('not_added'))), pick, input);
    spot.addEventListener('dragover', (e) => { e.preventDefault(); spot.classList.add('over'); });
    spot.addEventListener('dragleave', () => spot.classList.remove('over'));
    spot.addEventListener('drop', (e) => { e.preventDefault(); e.stopPropagation(); spot.classList.remove('over'); take(slot, e.dataTransfer.files); });
    return spot;
  };
  function show() {
    const need = type === 'project' ? SLOTS : ['file'], hint = { project: 'drop_hint', floor_plan: 'floor_hint' }[type], ready = need.every((s) => parts[s]);
    space.replaceChildren(el('div', { class: 'slots' }, need.map(place)), ...(hint ? [el('p', { class: 'meta', style: 'margin-top:8px' }, t(hint))] : []));
    start.disabled = !ready; why.hidden = ready; why.textContent = t(type === 'project' ? 'need_three' : 'need_file');
  }
  const box = overlay({ title: t('upload'), onclose: () => { open = false; }, actions: [start, button(t('cancel'), { onclick: () => box.close() }), why],
    body: [wrong, select({ label: t('type'), value: type, options: TYPES.map((v) => ({ value: v, label: t(v) })), onchange: (v) => { type = v; parts = {}; wrong.replaceChildren(); show(); } }), space] });
  show(); if (dropped) take('file', dropped);
}
// A file dropped beside the drop area must never replace the page: it opens the pop-up with that file in it.
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => { e.preventDefault(); if (e.dataTransfer.files[0]) openUpload(e.dataTransfer.files[0]); });
load();
