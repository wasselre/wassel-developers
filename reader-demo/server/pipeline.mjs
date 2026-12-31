// The Reader's programs in the order of its test of 27 Dec 2026, one function per kind. No rule of its own: it feeds files in, waits, and hands back the Reader's own result objects.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { spawn } from 'node:child_process'; import { fileURLToPath, pathToFileURL } from 'node:url';
import { replayDir, replayCase, seedAnswers } from './replay.mjs';
const HERE = path.dirname(fileURLToPath(import.meta.url)).replace(/\\/g, '/') + '/';
const READER = (process.env.READER_DIR || HERE + '../reader').replace(/\\/g, '/').replace(/\/+$/, '') + '/'; // the one place that says which Reader runs
const LONG = { list: 1900, draw: 1900, broch: 1900, print: 1500, unit: 4000 }; // long side of a page picture, as in the test
const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8')), write = (f, x) => fs.writeFileSync(f, JSON.stringify(x, null, 1)), all = (x) => (Array.isArray(x) ? x : [x]).filter(Boolean).map((f) => path.resolve(f).replace(/\\/g, '/'));

function start(kind, files, opts) { // the run folder, the kept case (replay only), and how one program is started
  const run = path.resolve(opts.runDir ?? path.join(os.tmpdir(), 'reader-runs', `${Date.now()}-${kind}`)).replace(/\\/g, '/'); fs.mkdirSync(run, { recursive: true });
  const kept = replayDir() ? replayCase(kind, files) : null, id = kept?.id ?? opts.id ?? 'file1', cap = String(opts.cap ?? process.env.READER_CAP ?? 5), log = [];
  if (kept) seedAnswers(run, id);
  const env = { ...process.env, READER_RUN_DIR: run, BOOK: run, DIR: run, ...(opts.cap == null ? {} : { READER_CAP_USD: String(opts.cap) }), TOTAL: '99', PAID: '1' }, instr = kept?.instr ?? opts.instr; if (instr) env.INSTR = instr;
  if (kept) { delete env.PAID; delete env.ANTHROPIC_API_KEY; env.READER_REPLAY_CHILD = '1'; env.NODE_OPTIONS = `--import=${pathToFileURL(HERE + 'replay.mjs').href}`; }
  const go = (step, args, { cwd = run, ...more } = {}) => new Promise((ok, bad) => { opts.signal?.throwIfAborted(); const c = spawn(process.execPath, args, { cwd, env: { ...env, ...more }, windowsHide: true }); let out = ''; opts.signal?.addEventListener('abort', () => c.kill(), { once: true }); for (const s of [c.stdout, c.stderr]) s.on('data', (d) => (out += d)); c.on('error', bad);
    c.on('close', (code) => { log.push({ step, code, out }); fs.appendFileSync(run + '/log.txt', `#### ${step} (${code})\n${out}\n`); const m = /.*(?:\w: PAID\/key missing|\bcap (?:of|for)\b|cap: total|STOPPED|ERROR|failed \d|NO ANSWER).*/.exec(out) ?? (step === 'rooms' ? null : /.*(?:NOT DONE|rows \$[\d.]+ p\d+ \S).*/.exec(out)); if (code !== 0 || m) bad(Object.assign(new Error(`${step}: ${(m?.[0] ?? out.trim().split('\n').at(-1)).slice(0, 300)}`), { step, run })); else ok(out); }); });
  return { run, id, cap, kept, go, first: kept?.first ?? opts.first ?? 1 };
}
async function pages(S, files, name, dir = S.run + '/pages') { // a PDF is drawn by the Reader's own render.mjs, a picture is used as it is
  fs.mkdirSync(dir, { recursive: true }); const out = [];
  for (const [i, f] of files.entries()) { if (!/\.pdf$/i.test(f)) { out.push(f); continue; } const pre = `${name}${files.length > 1 ? i + 1 : ''}`; await S.go('pages', [READER + 'project/render.mjs', f, `${dir}/${pre}`, String(LONG[name])], { SET_FILES: path.dirname(f) }); out.push(...fs.readdirSync(dir).filter((x) => x.startsWith(pre + '-') && x.endsWith('.jpg')).sort().map((x) => `${dir}/${x}`)); }
  return out;
}
const priceJob = (S, P) => ({ id: S.id, first: S.first, before: S.first > 1 ? P[S.first - 2] : null, pages: P.slice(S.first - 1) });
const steps = (opts, names) => { let done = 0; const tell = (step) => opts.onProgress?.({ step, done, total: names.length }); return async (step, f) => { tell(step); const r = await f(); done++; tell(step); return r; }; };

/** price list: a PDF, a picture, or the page pictures in order → {id, run, pages, result: listOut()[id]} */
export async function readList(file, opts = {}) {
  const files = all(file), S = start('list', files, opts), at = steps(opts, ['pages', 'read', 'finish']);
  const P = await at('pages', () => pages(S, files, 'list')); write(S.run + '/jobs.json', [priceJob(S, P)]);
  await at('read', () => S.go('read', [READER + 'lists/reader.mjs', 'lists', S.cap, S.run + '/jobs.json'])); await at('finish', () => S.go('finish', [HERE + 'last-steps.mjs', READER, 'list', S.run]));
  return { id: S.id, run: S.run, pages: P, result: read(S.run + '/lists.json')[S.id] };
}
/** unit plan: the page picture(s) or PDF of ONE home → {id, run, pages, result: prediction, fit} */
export async function readUnitPlan(file, opts = {}) {
  const files = all(file), S = start('unit', files, opts), at = steps(opts, ['pages', 'read']), P = await at('pages', () => pages(S, files, 'unit'));
  const pics = P.map((f, i) => { const n = `${S.id}-p${i + 1}${path.extname(f)}`; fs.mkdirSync(S.run + '/img', { recursive: true }); fs.copyFileSync(f, `${S.run}/img/${n}`); return 'img/' + n; }); write(S.run + '/homes.json', [{ id: S.id, project: S.kept?.project ?? opts.project ?? S.id, images: pics }]);
  await at('read', () => S.go('read', [READER + 'units/code/run-homes.mjs', S.run + '/homes.json', S.run + '/', 'units', '--cap', S.cap]));
  return { id: S.id, run: S.run, pages: P, result: read(S.run + '/predictions-units.json')[0], fit: read(S.run + '/fit-units.json')[0]?.fit ?? null };
}
/** floor plan with several flats. cuts = [{picture, printed: [page pictures], own}] (floors already cut out) or [{page, box: [x0,y0,x1,y1] as shares of the page}] of a PDF → {id, run, pages, result: {floor id: {w, h, flats, ..}}} */
export async function readFloorPlan(file, cuts, opts = {}) {
  const files = all(file), S = start('floor', [...files, ...cuts.filter((c) => c.picture).flatMap((c) => all([c.picture, ...(c.printed ?? [])]))], opts), at = steps(opts, ['pages', 'read', 'printed text', 'finish']), J = {}, out = []; for (const d of ['pics', 'print']) fs.mkdirSync(`${S.run}/${d}`, { recursive: true });
  const P = await at('pages', async () => { const P = cuts.some((c) => c.box) ? await pages(S, files, 'print') : files; const ids = cuts.map((c, i) => (cuts.length === 1 ? S.id : `${S.id}-${i + 1}`)), put = (f) => { const n = path.basename(f); fs.copyFileSync(f, `${S.run}/print/${n}`); return n; };
    write(S.run + '/cuts.json', cuts.flatMap((c, i) => (c.box ? [{ page: c.page, box: c.box, out: `${S.run}/pics/${ids[i]}.jpg` }] : []))); if (cuts.some((c) => c.box)) await S.go('cut', [HERE + 'last-steps.mjs', READER, 'cut', S.run, path.basename(files[0])], { SET_FILES: path.dirname(files[0]) });
    cuts.forEach((c, i) => { out.push(ids[i]); if (c.picture) fs.copyFileSync(c.picture, `${S.run}/pics/${ids[i]}.jpg`); const pr = c.box ? [P[c.page - 1]] : all(c.printed ?? []), own = c.box ? P[c.page - 1] : c.own && all(c.own)[0]; J[ids[i]] = pr.map((f) => put(f) + (f === own ? '#own' : '')); }); write(S.run + '/pages.json', J); return P; });
  await at('read', () => S.go('read', [READER + 'floors/runAB.mjs', 'floors-ab', S.cap, 'pics', 'AB.json', ...out])); await at('printed text', () => S.go('printed text', [READER + 'floors/runC.mjs', 'floors-c', S.cap, 'AB.json', 'pages.json', 'C.json', ...out], { PICS: 'pics', PRINT: 'print' })); await at('finish', () => S.go('finish', [HERE + 'last-steps.mjs', READER, 'floors', S.run]));
  return { id: S.id, run: S.run, pages: P, floorPictures: out.map((x) => `${S.run}/pics/${x}.jpg`), result: read(S.run + '/floors.json') };
}
/** whole project: list = PDF or page pictures, plans and brochure = one PDF each → {id, run, pages: {list, plans, brochure}, result: {project, plans, floors, rooms, list}}; rooms is null in replay or with opts.rooms === false */
export async function readProject({ list, plans, brochure }, opts = {}) {
  const L = all(list), S = start('project', [...L, ...all([plans, brochure])], opts), rooms = !S.kept && opts.rooms !== false, at = steps(opts, ['pages', 'price list', 'plan titles', 'floors', 'match', ...(rooms ? ['rooms'] : [])]);
  const F = S.run + '/files', cwd = `${S.run}/sets/${S.id}`, D = cwd + '/project/pages'; for (const d of [F, D]) fs.mkdirSync(d, { recursive: true }); fs.copyFileSync(plans, F + '/drawings.pdf'); fs.copyFileSync(brochure, F + '/brochure.pdf');
  const P = await at('pages', async () => ({ list: await pages(S, L, 'list', D), plans: await pages(S, [F + '/drawings.pdf'], 'draw', D), brochure: await pages(S, [F + '/brochure.pdf'], 'broch', D) })), E = { cwd, SET: S.id, SET_FILES: F, N_DRAWINGS: String(P.plans.length), N_BROCHURE: String(P.brochure.length) };
  write(S.run + '/set-price.json', [priceJob(S, P.list)]); await at('price list', async () => { await S.go('price list', [READER + 'lists/reader.mjs', 'set-price', S.cap, S.run + '/set-price.json']); await S.go('price list', [HERE + 'last-steps.mjs', READER, 'price', S.run]); fs.copyFileSync(S.run + '/read-price.json', cwd + '/project/read-price.json'); });
  await at('plan titles', () => S.go('plan titles', [READER + 'project/plans.mjs', S.cap], E)); await at('floors', () => S.go('floors', [READER + 'project/floors.mjs', S.cap], E)); await at('match', () => S.go('match', [READER + 'project/match.mjs'], E)); if (rooms) await at('rooms', () => S.go('rooms', [READER + 'project/rooms.mjs', S.cap], E));
  const j = (f) => (fs.existsSync(`${cwd}/project/${f}`) ? read(`${cwd}/project/${f}`) : null); return { id: S.id, run: S.run, pages: P, result: { project: j('project.json'), plans: j('read-plans.json'), floors: j('read-floors.json'), rooms: j('read-rooms.json'), list: read(S.run + '/read-price.json')[S.id] } };
}
