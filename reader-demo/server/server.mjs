// The server of the pages: web/ and the calls of web/API.md, on this computer only (127.0.0.1). One reading at a time; the others wait in line.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { timingSafeEqual } from 'node:crypto'; import { execFile } from 'node:child_process'; import { createRequire } from 'node:module'; import { fileURLToPath } from 'node:url';
import { readList, readUnitPlan, readFloorPlan, readProject } from './pipeline.mjs'; import { replayDir } from './replay.mjs'; import { Store, TYPES } from './store.mjs';
import { fromList, fromUnit, fromFloors, fromProject, withReview, openAsks, clean } from './record.mjs'; import { toExcel, toJson } from './export.mjs'; import { check, nk } from '../checker/check.mjs';
const HERE = path.dirname(fileURLToPath(import.meta.url)), WEB = path.join(HERE, '../web'), READER = process.env.READER_DIR || path.join(HERE, '../reader'), MAX = (Number(process.env.READER_MAX_MB) || 200) * 1048576;
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon' };
const say = (t) => { const k = process.env.ANTHROPIC_API_KEY; console.log(new Date().toISOString().slice(11, 19), k ? String(t).replaceAll(k, '[hidden]') : t); }; // terminal only
class Stop extends Error { constructor(status, code, more = {}) { super(code); Object.assign(this, { status, code, more }); } }
const kindOf = (b) => (b.subarray(0, 1024).includes('%PDF-') ? 'pdf' : b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'jpg' : b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ? 'png' : null);
const pdfText = (f) => new Promise((ok, bad) => execFile(process.execPath, [path.join(HERE, 'pdf-text.mjs'), READER, f], { maxBuffer: 1 << 28, windowsHide: true }, (e, out) => { try { e ? bad(e) : ok(JSON.parse(out)); } catch (x) { bad(x); } }));
/** the Reader sends every picture as a JPG, so a PNG is made one */
const asJpg = async (b) => { try { const { loadImage, createCanvas } = createRequire(path.resolve(READER, 'x.js'))('@napi-rs/canvas'), m = await loadImage(b), c = createCanvas(m.width, m.height), g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, m.width, m.height); g.drawImage(m, 0, 0); return c.toBuffer('image/jpeg', 92); } catch { throw new Stop(415, 'file_unreadable'); } };
const seen = ({ id, name, type, state, pages_done, pages_total, homes, added_at, message }) => ({ id, name, type, state, pages_done, pages_total, homes, added_at, message });

export function start({ port = Number(process.env.PORT ?? 5177), root } = {}) {
  const S = new Store(root); let now = null; // now = {id, stop}: the reading that runs
  const need = (id) => S.files.get(id) ?? (() => { throw new Stop(404, 'not_found'); })(), record = (id) => { need(id); const r = S.read(id, 'record.json'); if (!r) throw new Stop(409, 'not_ready'); return withReview(r, S.review(id)); };
  const touched = (f) => f.state === 'saved' && S.save(f, { state: 'review' });
  /** dollars left for the next reading, or an error with the reason for the terminal */
  const money = (id) => { if (replayDir()) return undefined; const cap = Number(process.env.READER_CAP_USD), left = cap - S.spent(); if (!process.env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY is not set'); if (!(cap > 0)) throw new Error('READER_CAP_USD is missing or 0'); if (!(left > 0)) throw new Error(`the limit of $${cap} is used up`); return S.left(id, cap); };
  async function read(f, stop) {
    const of = (s) => f.sent.filter((x) => x.slot === s).map((x) => x.path), files = of('file'), pic = (n) => (n >= 1 && n <= f.pics.length ? `/api/files/${f.id}/pages/${n}` : null), run = path.join(S.dir(f.id), 'run'), pdf = files.length === 1 && files[0].endsWith('.pdf');
    const drawn = () => { const at = f.type === 'project' ? null : path.join(run, 'pages'); try { return at ? fs.readdirSync(at).filter((x) => x.endsWith('.jpg')).length : 0; } catch { return 0; } };
    const opts = { runDir: run, cap: money(f.id), signal: stop.signal, onProgress: ({ done, total }) => { stop.signal.throwIfAborted(); const pages_total = Math.max(f.pages_total, drawn()); S.save(f, { pages_total, pages_done: Math.floor((pages_total * done) / total) }); } };
    let r, rec; if (f.type === 'price_list') { r = await readList(files, opts); f.pics = r.pages; let texts = r.pages.map(() => ''); if (pdf) try { texts = await pdfText(files[0]); } catch { say(`${f.id}: no text of the PDF for the checker`); }
      const pages = r.pages.map((_, i) => ({ page: i + 1, units: r.result.units.filter((u) => u.page === i + 1) })); /* every page, also one without homes: the checker takes the text of a page by its place in the list */ let c = null; try { c = check(pages, texts); } catch (e) { say(`${f.id}: the checker stopped: ${e.message}`); } rec = fromList(r.result, pic, c, nk); }
    if (f.type === 'unit_plan') { r = await readUnitPlan(files, opts); f.pics = r.pages; rec = fromUnit(r.result, pic, f.name.replace(/\.\w+$/, '')); }
    if (f.type === 'floor_plan') { const cuts = pdf ? (await pdfText(files[0])).map((_, i) => ({ page: i + 1, box: [0, 0, 1, 1] })) : [{ picture: files[0], printed: files.length > 1 ? files.slice(1) : [files[0]], own: files[1] ?? files[0] }]; r = await readFloorPlan(pdf ? files : null, cuts, opts); f.pics = r.floorPictures; rec = fromFloors(r.result, pic); }
    if (f.type === 'project') { r = await readProject({ list: of('list'), plans: of('plans')[0], brochure: of('brochure')[0] }, opts); f.pics = [...r.pages.list, ...r.pages.plans]; rec = fromProject(r.result, pic, r.pages.plans.map((_, i) => pic(r.pages.list.length + i + 1))); }
    stop.signal.throwIfAborted(); if (!rec.homes.length) throw new Error('pages: no home found in the file'); return rec;
  }
  async function line() { // the next waiting file, until none waits
    if (now) return; const f = S.next(); if (!f) return; const stop = new AbortController(); now = { id: f.id, stop }; S.save(f, { state: 'reading', pages_done: 0, message: null });
    try { const rec = await read(f, stop); S.write(f.id, 'record.json', rec); S.write(f.id, 'review.json', { file: {}, homes: {} }); S.save(f, { state: 'review', homes: rec.homes.length, pages_total: Math.max(f.pages_total, f.pics.length), pages_done: Math.max(f.pages_total, f.pics.length) }); }
    catch (e) { if (!stop.signal.aborted && S.files.has(f.id)) { say(`${f.id}: ${e.message}`); S.save(f, { state: 'failed', message: /^(pages|cut):|Invalid PDF/i.test(e.message) ? 'file_unreadable' : 'reading_unavailable' }); } }
    finally { now = null; setImmediate(line); }
  }
  const halt = (f) => { if (now?.id === f.id) now.stop.abort(); if (['waiting', 'reading'].includes(f.state)) S.save(f, { state: 'stopped' }); };
  const body = (req, max) => new Promise((ok, bad) => { const c = []; let n = 0; req.on('data', (d) => { n += d.length; if (n <= max) c.push(d); else c.length = 0; }); req.on('end', () => (n > max ? bad(new Stop(413, 'too_big')) : ok(Buffer.concat(c)))); req.on('error', bad); });
  const json = async (req) => { try { return JSON.parse((await body(req, 1 << 20)).toString('utf8') || '{}') ?? {}; } catch (e) { throw e instanceof Stop ? e : new Stop(400, 'bad_request'); } };
  async function upload(req) {
    const raw = await body(req, MAX); let form; try { form = await new Response(raw, { headers: { 'content-type': req.headers['content-type'] ?? '' } }).formData(); } catch { throw new Stop(400, 'bad_request'); }
    const type = form.get('type'); if (!TYPES.includes(type)) throw new Stop(400, 'bad_request'); const parts = [];
    for (const slot of type === 'project' ? ['list', 'plans', 'brochure'] : ['file']) { const got = form.getAll(slot).filter((x) => typeof x !== 'string' && x.size); if (!got.length) throw new Stop(400, 'no_file'); for (const x of slot === 'plans' || slot === 'brochure' ? got.slice(0, 1) : got) { let bytes = Buffer.from(await x.arrayBuffer()), ext = kindOf(bytes); if (!ext || ((slot === 'plans' || slot === 'brochure') && ext !== 'pdf')) throw new Stop(415, 'wrong_type'); if (ext === 'png') [bytes, ext] = [await asJpg(bytes), 'jpg']; parts.push({ slot, ext, bytes, name: x.name.replace(/[\u0000-\u001f\u007f]/g, '') }); } }
    const pages = parts.reduce((s, p) => s + (p.ext === 'pdf' ? Math.max(1, (p.bytes.toString('latin1').match(/\/Type\s*\/Page(?!s)/g) ?? []).length) : 1), 0), f = S.add(type, parts, pages); setImmediate(line); return { file: seen(f) };
  }
  async function api(req, res, [, , id, what, sub], q) { // path = /api/files/:id/..
    const M = req.method, R = (id2) => ({ record: record(id2) }), change = (fn) => { const f = need(id), r = record(id), w = S.review(id); fn(r, w); S.write(id, 'review.json', w); touched(f); return r; };
    if (!id) return M === 'GET' ? { files: S.list().map(seen) } : M === 'POST' ? upload(req) : null; const f = need(id);
    if (!what) { if (M === 'GET') return { file: seen(f) }; if (M === 'DELETE') { halt(f); while (now?.id === id) await new Promise((r) => setTimeout(r, 20)); S.remove(id); return 204; } return null; }
    if (M === 'GET' && what === 'result') return R(id);
    if (M === 'GET' && what === 'pages') { const p = f.pics[Number(sub) - 1]; if (!p) throw new Stop(404, 'not_found'); const b = fs.readFileSync(p); return { bytes: b, type: kindOf(b) === 'png' ? 'image/png' : 'image/jpeg' }; }
    if (M === 'GET' && what === 'save') { const r = record(id), open = r.homes.filter((h) => h.state === 'open').length + r.file_questions.filter((x) => x.answer === undefined).length, as = q.get('format'); if (open) throw new Stop(409, 'homes_open', { open }); if (!['xlsx', 'json'].includes(as)) throw new Stop(400, 'bad_request'); const bytes = as === 'xlsx' ? toExcel(r) : Buffer.from(toJson(r, f.name)); S.save(f, { state: 'saved' }); return { bytes, type: as === 'xlsx' ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'application/json; charset=utf-8', name: `${f.name.replace(/\.\w+$/, '')}.${as}` }; }
    if (M !== 'POST') return null;
    if (what === 'stop') { halt(f); return { file: seen(f) }; }
    if (what === 'read') { if (!['stopped', 'failed'].includes(f.state)) throw new Stop(409, 'not_ready'); while (now?.id === id) await new Promise((r) => setTimeout(r, 20)); S.save(f, { state: 'waiting', pages_done: 0, message: null, turn: Math.max(...[...S.files.values()].map((x) => x.turn)) + 1 }); setImmediate(line); return { file: seen(f) }; }
    if (what === 'answer') { const b = await json(req); change((r, w) => { const h = b.home == null ? null : r.homes.find((x) => x.id === b.home), x = (b.home == null ? r.file_questions : h?.questions ?? []).find((y) => y.id === b.question); if (!x) throw new Stop(404, 'not_found'); const v = clean(x.field, b.value ?? null); if (v === undefined) throw new Stop(400, 'bad_value'); if (!h) return void (w.file[x.id] = v); const o = (w.homes[h.id] ??= {}); (o.answers ??= {})[x.id] = v; if (o.values) delete o.values[x.field]; }); return R(id); }
    if (what === 'confirm-all') { change((r, w) => { for (const h of r.homes) if (h.state === 'open' && !openAsks(h)) (w.homes[h.id] ??= {}).state = 'confirmed'; }); return R(id); }
    if (what === 'homes' && sub) { const b = await json(req); change((r, w) => { const h = r.homes.find((x) => x.id === sub); if (!h) throw new Stop(404, 'not_found'); const o = (w.homes[sub] ??= {}); for (const [k, x] of Object.entries(b.values ?? {})) { const v = h.values.some((y) => y.key === k) ? clean(k, x) : undefined; if (v === undefined) throw new Stop(400, 'bad_value'); (o.values ??= {})[k] = v; } if (b.state !== undefined) { if (!['open', 'confirmed', 'left_out'].includes(b.state)) throw new Stop(400, 'bad_request'); if (b.state === 'confirmed' && openAsks(h)) throw new Stop(409, 'home_has_questions'); o.state = b.state; } }); return { home: record(id).homes.find((x) => x.id === sub) }; }
    return null;
  }
  const same = (a, b) => { const x = Buffer.from(a ?? ''), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
  const server = http.createServer(async (req, res) => {
    const me = server.address().port, url = new URL(req.url, 'http://x'), p = url.pathname, safe = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY', 'cache-control': 'no-store', 'content-security-policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'" };
    const send = (status, type, bytes, more = {}) => { req.resume(); res.writeHead(status, { ...safe, 'content-type': type, 'content-length': bytes.length, ...more }); res.end(bytes); }, J = (status, x) => send(status, 'application/json; charset=utf-8', Buffer.from(JSON.stringify(x)));
    try {
      if (![`127.0.0.1:${me}`, `localhost:${me}`].includes(req.headers.host)) throw new Stop(403, 'not_allowed'); const from = req.headers['sec-fetch-site'], origin = req.headers.origin;
      if (p === '/api/files' || p.startsWith('/api/files/')) {
        if ((from && !['same-origin', 'none'].includes(from)) || (origin && origin !== `http://${req.headers.host}`) || !same(/(?:^|;\s*)wassel_page=(\w+)/.exec(req.headers.cookie ?? '')?.[1], S.token)) throw new Stop(403, 'not_allowed');
        const r = await api(req, res, p.split('/').slice(1).map(decodeURIComponent), url.searchParams); if (r === 204) { res.writeHead(204, safe); return res.end(); } if (r?.bytes) return send(200, r.type, r.bytes, r.name ? { 'content-disposition': `attachment; filename="homes${path.extname(r.name)}"; filename*=UTF-8''${encodeURIComponent(r.name).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16))}` } : {}); if (!r) throw new Stop(404, 'not_found'); return J(200, r);
      }
      const f = path.join(WEB, decodeURIComponent(p === '/' ? '/index.html' : p)), type = MIME[path.extname(f)]; if (req.method !== 'GET' || !type || !f.startsWith(WEB + path.sep) || p.startsWith('/fixtures') || p.includes('/.') || !fs.existsSync(f)) throw new Stop(404, 'not_found');
      send(200, type, fs.readFileSync(f), type.startsWith('text/html') ? { 'set-cookie': `wassel_page=${S.token}; HttpOnly; SameSite=Strict; Path=/` } : {});
    } catch (e) { if (!(e instanceof Stop)) say(`${req.method} ${p}: ${e.message}`); if (!res.headersSent) J(e instanceof Stop ? e.status : 500, e instanceof Stop ? { code: e.code, ...e.more } : { code: 'failed' }); }
  });
  return new Promise((ok, bad) => { server.on('error', bad); server.listen(port, '127.0.0.1', () => { say(`Open http://127.0.0.1:${server.address().port}`); line(); process.once('exit', () => now?.stop.abort()); ok({ server, store: S, port: server.address().port }); }); });
}
