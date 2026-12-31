// Review and save: the homes of one file, each beside its page, with its questions, its values and where each came from.
import { api, openQuestions, homeState } from './api.js';
import { t, has, lang, errorText, money } from './text.js';
import { el, icon, page, link, banner, button, openList, busy, say } from './shell.js';
import { pageView } from './page-view.js';
const explain = await import('./questions.js').then((m) => m.explain, () => null);
/** the Reader's sentence as { title, body, kind } in the language of the page; its own words when nothing explains it */
const told = (text) => { let r; try { r = explain?.(text, lang); } catch { /* its own words are shown */ } return r?.title ? r : { title: text, body: '', kind: 'warning' }; };

const id = new URLSearchParams(location.search).get('file'), back = link('index.html');
const KEYS = ['number', 'building', 'floor', 'type', 'area', 'price', 'status', 'bedrooms', 'bathrooms', 'plan_page'], STATES = ['needs_answer', 'ready', 'confirmed', 'left_out'];
const PICKS = { status: ['available', 'reserved', 'sold'], type: ['flat', 'villa', 'townhouse'] }, TONE = { needs_answer: ' chip--danger', confirmed: ' chip--success', left_out: ' chip--plain' };
const shell = page({ title: t('review_title'), crumbs: [[t('projects'), null], [t('files'), back], [t('review_short'), null]] });
let file, rec, filter = 'all', openId = null, limit = 50, editing = null, changing = null, saved = '', trouble = '', panelBox = null, fileOpen = false, seeing = 'list';

const val = (h, k) => h.values.find((v) => v.key === k), bdi = (x) => el('bdi', {}, x), plain = (n, d = 2) => Number(n).toLocaleString('en-US', { maximumFractionDigits: d });
const nameOf = (h) => { const n = val(h, 'number')?.value; return n != null ? String(n) : h.numbered === false ? t('unit_n', h.label) : rec.homes.length === 1 ? t('unit_n', '').trim() : h.label; }; // one home: its label is the file's name, already the page's title
const word = (key, own) => (has(key) ? t(key) : own);
const fieldName = (k) => (k?.startsWith('room:') ? roomName(k.slice(5)) : word(`k_${k}`, k ?? ''));
const roomName = (n) => { const m = /^(.*?)\s*(\d*)$/.exec(String(n ?? '')), k = `r_${m[1].toLowerCase()}`; return has(k) ? [t(k), m[2]].filter(Boolean).join(' ') : String(n ?? ''); };
/** a value in the page's words; cell = inside the table, where the unit is in the column's title */
function shown(k, v, cell) {
  if (v == null) return cell ? '–' : t('not_stated');
  if (k === 'price' && !isNaN(v)) return cell ? Number(v).toLocaleString('en-US', { minimumFractionDigits: 2 }) : el('bdi', { dir: 'ltr' }, money(Number(v)));
  if (k === 'area' && !isNaN(v)) return cell ? plain(v) : t('metres2', plain(v));
  if (k?.startsWith('room') && typeof v === 'number') return t('metres', plain(v));
  return bdi(word(`v_${v}`, String(v)));
}
function source(from) {
  if (!from) return ''; const m = /^(list|plans|brochure), page (\d+)$/.exec(from);
  return m ? t(`from_${m[1]}`, m[2]) : word(`from_${from.replaceAll(' ', '_')}`, from);
}
async function act(run, b, fail) {
  if (b) busy(b, true); trouble = '';
  try { const r = await run(); if (r.homes) rec = r; else rec.homes = rec.homes.map((h) => (h.id === r.id ? r : h)); editing = changing = null; saved = ''; draw(); return true; } catch (e) { if (b) busy(b, false); if (fail) fail(errorText(e.code)); else { trouble = errorText(e.code); draw(); } return false; }
}
/** a box, or buttons for status and type; the message about a wrong value stays under it */
function editor({ field, value, name, save, cancel }) {
  const wrong = el('p', { class: 'wrong', role: 'alert', hidden: true }), say2 = (x) => { wrong.textContent = x; wrong.hidden = false; };
  const own = PICKS[field] && [...new Set([...PICKS[field], ...(value != null ? [value] : [])])]; let now = value ?? null;
  const box = own ? el('div', { class: 'picks' }, own.map((v) => el('button', { type: 'button', class: 'choice', 'aria-pressed': String(v === now), onclick: (e) => { now = v; for (const c of box.children) c.setAttribute('aria-pressed', String(c === e.currentTarget)); } }, shown(field, v))))
    : el('input', { class: 'input', value: value ?? '', 'aria-label': name, dir: 'auto', autocomplete: 'off', inputmode: ['price', 'area', 'bedrooms', 'bathrooms', 'plan_page'].includes(field) && 'decimal', onkeydown: (e) => { if (e.key === 'Enter') go.click(); if (e.key === 'Escape') cancel?.(); } });
  const go = button(t('save_value'), { kind: 'quiet', onclick: () => { const x = own ? now : box.value.trim(); return x === '' || x == null ? say2(t('need_value')) : save(x, go, say2); } });
  return el('div', { class: 'editor' }, box, el('div', { class: 'picks' }, go, cancel && button(t('cancel'), { onclick: cancel })), wrong);
}
/** one question: its words, the offered values, another value, or left empty. home = null for a question about the file */
function askCard(q, home, locked) {
  const key = `${home}/${q.id}`, done = q.answer !== undefined;
  if (done && changing !== key) return el('div', { class: 'ask ask--done' }, icon('check'), el('div', { class: 'ask__text' }, el('p', { class: 'meta', dir: 'auto' }, told(q.text).title), el('b', {}, q.answer === null ? t('left_empty') : shown(q.field, q.answer))), !locked && button(t('change'), { onclick: () => { changing = key; draw(); } }));
  const wrong = el('p', { class: 'wrong', role: 'alert', hidden: true }), fail = (x) => { wrong.textContent = x; wrong.hidden = false; };
  const give = (v, b, f = fail) => act(() => api.answer(id, home, q.id, v), b, f), picks = q.choices?.length ? q.choices : (PICKS[q.field] ?? []).map((value) => ({ value }));
  const more = el('div', { hidden: picks.length > 0 }, editor({ field: PICKS[q.field] && q.choices?.length ? null : q.field, name: told(q.text).title, save: give }));
  const other = !PICKS[q.field] && picks.length > 0 && el('button', { type: 'button', class: 'choice', 'aria-expanded': 'false', onclick: () => { more.hidden = !more.hidden; other.setAttribute('aria-expanded', String(!more.hidden)); more.querySelector('input')?.focus(); } }, t('another_value'));
  if (PICKS[q.field]) more.hidden = true;
  const say3 = told(q.text);
  return el('div', { class: 'ask' }, el('div', { class: 'ask__words' }, el('p', { class: 'ask__title', dir: 'auto' }, say3.title), say3.body && el('p', { dir: 'auto' }, say3.body)),
    el('div', { class: 'picks' }, picks.map((c) => el('button', { type: 'button', class: 'choice', 'aria-pressed': String(done && q.answer === c.value), onclick: (e) => give(c.value, e.currentTarget) }, shown(q.field, c.value), c.from && el('span', { class: 'choice__from' }, ` · ${source(c.from)}`))), other,
      el('button', { type: 'button', class: 'choice', 'aria-pressed': String(done && q.answer === null), onclick: (e) => give(null, e.currentTarget) }, t('leave_empty')), done && button(t('cancel'), { onclick: () => { changing = null; draw(); } })), more, wrong);
}
const noteRow = (text) => { const w = told(text), quiet = w.kind === 'note'; return el('div', { class: `note${quiet ? ' note--quiet' : ''}` }, icon(quiet ? 'info' : 'warn'), el('div', { class: 'ask__words' }, el('b', { dir: 'auto' }, w.title), w.body && el('p', { dir: 'auto' }, w.body))); };
/** "this value is missing" is said once: not as a warning too when a question asks for the value, nor after someone entered it */
const warnings = (h) => (h.checker ?? []).filter((c) => !(['empty_value', 'missing_short'].includes(told(c.text).code) && (h.questions.some((q) => q.field === c.field) || val(h, c.field)?.value != null)));
const stateChip = (h) => { const s = homeState(h); return el('span', { class: `chip${TONE[s] ?? ''}` }, t(`s_${s}`)); };

function valueRow(h, v, locked) {
  const name = fieldName(v.key), close = () => { editing = null; draw(); }, changed = v.from === 'person' && v.read !== undefined && v.read !== v.value, none = v.value == null, asked = none && h.questions.some((q) => q.field === v.key && q.answer === undefined);
  if (editing === v.key && !locked) return el('div', { class: 'fact fact--edit' }, el('span', { class: 'fact__key' }, name), editor({ field: v.key, value: v.value, name, cancel: close, save: (x, b, fail) => act(() => api.setHome(id, h.id, { values: { [v.key]: x } }), b, fail) }));
  return el('div', { class: 'fact' }, el('span', { class: 'fact__key' }, name), el('div', { class: 'fact__value' }, el('b', { class: none && 'fact__none' }, asked ? t('s_needs_answer') : shown(v.key, v.value)), v.unsure && !none && el('span', { class: 'chip chip--plain' }, t('unsure')), changed && el('span', { class: 'meta' }, t('was'), ' ', shown(v.key, v.read))),
    el('span', { class: 'meta fact__from' }, none && v.from !== 'person' ? '' : source(v.from)), !locked && button(t('edit_value', name), { kind: 'icon', icon: 'edit', onclick: () => { editing = v.key; draw(); panelBox?.querySelector('.fact--edit input')?.select(); } }));
}
function roomRows(h) {
  const kinds = new Map(); for (const r of h.rooms ?? []) { const k = roomName(r.name).replace(/\s*\d+$/, ''); kinds.set(k, [...(kinds.get(k) ?? []), r]); }
  return [...kinds].map(([k, list]) => el('div', { class: 'fact fact--room' }, el('span', { class: 'fact__key' }, k), el('b', {}, String(list.length)), el('span', {}, list.map((r) => (r.length && r.width ? t('size', plain(r.width), plain(r.length)) : r.area ? t('metres2', plain(r.area)) : null)).filter(Boolean).join(lang === 'ar' ? '، ' : ', ') || '–')));
}
const visible = () => rec.homes.filter((h) => filter === 'all' || homeState(h) === filter);
function show(homeId) { if (openId !== homeId) { openId = homeId; fileOpen = false; editing = changing = null; panelBox = null; } draw(); if (!homeId) return; panelBox?.querySelector('h2')?.focus({ preventScroll: true }); if (innerWidth <= 900) panelBox?.scrollIntoView({ block: 'start' }); else { const under = (panelBox?.getBoundingClientRect().bottom ?? 0) + 16 - innerHeight; if (under > 0) scrollBy(0, under); } } // the home's buttons stay on a short screen
/** the page beside the values: where the home was read, or (project) its plan page */
function shotOf(h) {
  const plan = val(h, 'plan_page'), own = h.picture && { src: h.picture, spot: h.spot, page: h.page }, drawn = plan?.picture && { src: plan.picture, spot: null, page: plan.value };
  if (!drawn) return own; const now = seeing === 'plan' || !own ? drawn : own;
  const tab = (k, text) => el('button', { type: 'button', class: 'choice', 'aria-pressed': String((k === 'plan') === (now === drawn)), onclick: () => { seeing = k; draw(); } }, text);
  return { ...now, tabs: own && el('div', { class: 'picks sheet__tabs' }, tab('list', source(`list, page ${h.page}`)), tab('plan', source(`plans, page ${plan.value}`))) };
}
/** questions and notes about the whole file: one line while a home is open, so the home's buttons stay on the screen */
function fileCard(notes, left, home) {
  const asked = rec.file_questions.length > 0, title = t(asked ? 'file_questions' : 'file_notes'), turn = (x) => () => { fileOpen = x; draw(); };
  if (home && !fileOpen) return el('section', { class: 'card file-line' }, icon(left ? 'warn' : 'info'), el('b', {}, title), asked && el('span', { class: `chip${left ? ' chip--danger' : ' chip--success'}` }, t('file_left', left)), button(t(asked ? 'show_questions' : 'show_notes'), { kind: 'quiet', onclick: turn(true) }));
  return el('section', { class: 'card file-card' }, el('div', { class: 'file-card__head' }, el('h2', {}, title), home && button(t('hide'), { kind: 'quiet', onclick: turn(false) })), rec.file_questions.map((q) => askCard(q, null, false)), notes.map((x) => noteRow(x.text)));
}
function drawPanel(h) {
  const one = rec.homes.length === 1, s = homeState(h), locked = s === 'confirmed' || s === 'left_out', asks = openQuestions(h).length, list = visible(), at = list.findIndex((x) => x.id === h.id), set = (state) => (e) => act(() => api.setHome(id, h.id, { state }), e.currentTarget);
  if (!panelBox) panelBox = el('section', { class: 'panel', 'aria-labelledby': 'home-title' }, el('div', { class: 'panel__head' }), el('div', {}), el('div', { class: 'panel__body' }), el('div', { class: 'panel__foot' }));
  const shot = shotOf(h), key = `${shot?.src}|${shot?.page}`; if (panelBox.dataset.shot !== key) { panelBox.children[1].replaceWith(shot ? pageView(shot) : el('div', {})); panelBox.dataset.shot = key; }
  const [head, , body, foot] = panelBox.children, go = (step) => () => show(list[at + step].id), part = (title, ...kids) => el('section', { class: 'part' }, title && el('h3', {}, title), ...kids);
  head.replaceChildren(...[el('h2', { id: 'home-title', tabindex: '-1' }, bdi(nameOf(h))), stateChip(h), ...(shot?.tabs ? [shot.tabs] : []), ...(one ? [] : [el('span', { class: 'panel__gap' }), button(t('previous_unit'), { kind: 'icon', icon: 'up', disabled: at < 1, onclick: go(-1) }), button(t('next_unit'), { kind: 'icon', icon: 'down', disabled: at < 0 || at >= list.length - 1, onclick: go(1) }), button(t('close'), { kind: 'icon', icon: 'x', onclick: () => { const was = openId; show(null); document.querySelector(`[data-home="${was}"]`)?.focus(); } })])]);
  const facts = [...h.values].sort((a, b) => (KEYS.indexOf(a.key) + 99) % 99 - (KEYS.indexOf(b.key) + 99) % 99), top = body.scrollTop;
  body.replaceChildren(...[warnings(h).length > 0 && part(null, warnings(h).map((c) => noteRow(c.text))), h.questions.length > 0 && part(t('questions'), h.questions.map((q) => askCard(q, h.id, locked))), part(t('values'), el('div', { class: 'facts' }, facts.map((v) => valueRow(h, v, locked)))), h.rooms?.length > 0 && part(t('rooms'), el('div', { class: 'facts' }, roomRows(h)))].filter(Boolean)); body.scrollTop = top;
  foot.replaceChildren(...(locked ? [button(t('reopen'), { onclick: set('open') }), el('span', { class: 'meta' }, t(s === 'confirmed' ? 'why_reopen' : 'why_left_out'))] : [button(t('confirm_unit'), { kind: 'main', disabled: asks > 0, onclick: set('confirmed') }), button(t('leave_out'), { onclick: set('left_out') }), asks > 0 && el('span', { class: 'meta' }, t('why_confirm', asks))].filter(Boolean)));
  return panelBox;
}
function drawTable() {
  const cols = KEYS.slice(1).filter((k) => rec.homes.some((h) => val(h, k)?.value != null)), list = visible(), move = (e) => { const step = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (!step) return; e.preventDefault(); const all = [...document.querySelectorAll('[data-home]')]; all[all.indexOf(e.currentTarget) + step]?.focus(); };
  const where = (h) => ['building', 'floor'].filter((k) => val(h, k)?.value != null).map((k) => { const v = String(val(h, k).value); return /^[\dA-Za-z]{1,3}$/.test(v) ? `${fieldName(k)} ${v}` : v; }).join(' · '); // the file may already say "floor 1"
  const rows = list.slice(0, limit).map((h) => el('tr', { class: `${h.id === openId ? 'is-open' : ''}${h.state === 'left_out' ? ' is-out' : ''}`, onclick: () => show(h.id) }, el('td', {}, el('button', { type: 'button', class: 'home-name', 'data-home': h.id, 'aria-current': h.id === openId && 'true', onkeydown: move }, bdi(nameOf(h))), el('span', { class: 'meta homes__where' }, where(h))),
    cols.map((k) => el('td', { class: 'homes__more' }, shown(k, val(h, k)?.value, true))), el('td', {}, stateChip(h)), el('td', { class: 'homes__go' }, icon('next'))));
  return el('div', { class: 'homes' }, el('div', { class: 'table-box' }, list.length ? el('table', { class: 'table table--homes' }, el('thead', {}, el('tr', {}, el('th', {}, t('k_number')), cols.map((k) => el('th', { class: 'homes__more' }, k === 'price' ? [t('k_price'), ' ', el('bdi', {}, '\u20C1')] : t(`h_${k}`))), el('th', {}, t('review_state')), el('th', {}, el('span', { class: 'sr-only' }, t('actions'))))), el('tbody', {}, rows)) : el('p', { class: 'meta homes__none' }, t('none_here'))), list.length > limit && button(t('show_more', list.length - limit), { onclick: () => { limit += 50; draw(); } }));
}
async function save(format, b) {
  busy(b, true); trouble = saved = '';
  try { const blob = await api.save(id, format), name = `${file.name.split(' + ')[0].replace(/\.\w+$/, '')}.${format}`, a = el('a', { href: URL.createObjectURL(blob), download: name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); saved = t('saved_ok', rec.homes.filter((h) => h.state === 'confirmed').length, name); say(saved); } catch (e) { trouble = errorText(e.code); }
  draw();
}
function draw() {
  const held = document.activeElement?.dataset?.home, n = Object.fromEntries(STATES.map((s) => [s, rec.homes.filter((h) => homeState(h) === s).length])), left = n.needs_answer + n.ready, fileAsks = rec.file_questions.filter((q) => q.answer === undefined).length, blocked = left + fileAsks > 0, one = rec.homes.length === 1;
  if (one) openId = rec.homes[0].id;
  const h = rec.homes.find((x) => x.id === openId), working = h && ['needs_answer', 'ready'].includes(homeState(h)); // then the main button is in the panel
  const go = button(t('save'), { kind: 'main', icon: 'save', disabled: blocked, onclick: () => save('xlsx', go) }), more = button(t('save_as'), { kind: 'icon', icon: 'more', disabled: blocked, 'aria-haspopup': 'menu', onclick: () => openList(more, [{ value: 'xlsx', label: t('as_excel'), icon: 'file' }, { value: 'json', label: t('as_json'), icon: 'file' }], { label: t('save_as'), onpick: (f) => save(f, go) }) });
  const all = button(t('confirm_ready'), { kind: working ? 'secondary' : 'main', disabled: !n.ready, onclick: () => act(() => api.confirmAll(id), all) }); shell.actions.replaceChildren(...(one ? [go, more] : [all, go, more]));
  const pill = (k, count) => el('button', { type: 'button', class: 'choice', 'aria-pressed': String(filter === k), onclick: () => { filter = k; limit = 50; draw(); } }, t(`s_${k}`), ' ', el('span', { class: 'choice__from' }, String(count)));
  const notes = rec.file_notes ?? [];
  shell.content.replaceChildren(...[trouble && banner(trouble),
    el('div', { class: 'bar' }, !one && el('div', { class: 'picks', role: 'group', 'aria-label': t('filter') }, pill('all', rec.homes.length), STATES.map((s) => pill(s, n[s]))), saved ? el('p', { class: 'bar__saved' }, icon('check'), saved) : blocked && el('p', { class: 'meta' }, t('why_save', left, fileAsks))),
    (rec.file_questions.length || notes.length) > 0 && fileCard(notes, fileAsks, h),
    el('div', { class: `split${one ? ' split--one' : h ? ' split--open' : ''}` }, !one && drawTable(), h && drawPanel(h))].filter(Boolean)); room();
  if (held) document.querySelector(`[data-home="${held}"]`)?.focus({ preventScroll: true });
}
const room = () => { if (panelBox?.isConnected) panelBox.style.height = `${Math.max(400, innerHeight - Math.max(16, panelBox.parentElement.getBoundingClientRect().top) - 16)}px`; };
// Esc closes the open home, unless a box, a list or a pop-up is what Esc should close
addEventListener('keydown', (e) => { if (e.key === 'Escape' && openId && !editing && rec?.homes.length > 1 && !e.target.closest?.('input') && !document.querySelector('.list, .overlay')) panelBox?.querySelector('.panel__head .btn--icon:last-child')?.click(); }, true);
addEventListener('scroll', room, { passive: true }); addEventListener('resize', room);
const quiet = (shape, title, text) => shell.content.replaceChildren(el('section', { class: 'card empty' }, el('span', { class: 'empty__icon' }, icon(shape)), el('h2', {}, title), text && el('p', {}, text), button(t('back_files'), { href: back })));
async function start() {
  const wait = setTimeout(() => shell.content.replaceChildren(el('div', { class: 'table-box', 'aria-busy': 'true' }, [1, 2, 3, 4, 5].map(() => el('div', { class: 'shape' })))), 300);
  try {
    file = await api.file(id); clearTimeout(wait); shell.setTitle(file.name.split(' + ')[0]); document.querySelector('.page-top h1').after(el('span', { class: 'chip page-top__kind' }, t(file.type)));
    while (['waiting', 'reading'].includes(file.state)) { quiet('file', t('not_finished'), t('not_finished_text')); await new Promise((r) => setTimeout(r, 1500)); file = await api.file(id); }
    if (file.state === 'failed' || file.state === 'stopped') return quiet('alert', t(file.state === 'failed' ? 'failed' : 'was_stopped'), file.state === 'failed' ? errorText(file.message) : t('was_stopped_text'));
    rec = await api.result(id); if (!rec.homes.length) return quiet('file', t('no_units'), t('no_units_text')); draw();
  } catch (e) { clearTimeout(wait); shell.content.replaceChildren(banner(errorText(e.code), { action: t('retry'), onclick: () => location.reload() }), button(t('back_files'), { href: back })); }
}
start();
