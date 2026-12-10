// Stage 3 harness, step 3-2 (9 Dec 2026): the GOLD QUESTION set. Real customer questions from the old CRM,
// each with the tool that should answer it and the RIGHT answer computed from the records (not from what the rep said).
// No data lives in this file: it reads the local old-CRM export and the parsed records, and writes to the output folder.
// No AI, no network.
//
//   node scripts/ai-lab/gold-questions.mjs candidates <export-dir> <records.json> <out-dir>
//     -> <out-dir>/candidates.json: every inbound customer text that asks something a tool can answer, masked,
//        with its topics, the project it is about (named in it, or the chat's project), and rule-read criteria.
//   node scripts/ai-lab/gold-questions.mjs build <export-dir> <records.json> <out-dir>
//     -> reads <out-dir>/picks.json (the reviewed choice: [{ id, topic, project_id?, criteria?, text?, tool?, note? }]),
//        writes <out-dir>/gold.json and <out-dir>/summary.md.
//
// Answers follow the agent's own rules (app_private.wa_agent_catalog and api/_lib/appAgent/catalog.ts):
// a unit is offered when unit_status is available/under_construction; price = total_price; bedrooms exact;
// budget_max = price at or under; floor = same folded text; view = words inside the unit's view; facing = facade.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const [mode, exportDir, recordsFile, outDir] = process.argv.slice(2);
if (!['candidates', 'build'].includes(mode) || !outDir) {
  console.error('usage: node scripts/ai-lab/gold-questions.mjs candidates|build <export-dir> <records.json> <out-dir>');
  process.exit(1);
}

// ---------- text helpers ----------
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const digits = (s) => s.replace(/[٠-٩]/g, (d) => String(AR_DIGITS.indexOf(d)));
export const fold = (s) => digits(String(s ?? '')).toLowerCase().normalize('NFKC')
  .replace(/[ً-ْـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/\s+/g, ' ').trim();

const plain = (s) => fold(s).replace(/[^\p{L}\p{N}\s-]/gu, ' ').replace(/\s+/g, ' ').trim();

function readCsv(file) {
  const t = readFileSync(file, 'utf8'); const rows = []; let f = [], v = '', q = false, head = null;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"') { if (t[i + 1] === '"') { v += '"'; i++; } else q = false; } else v += c; }
    else if (c === '"') q = true; else if (c === ',') { f.push(v); v = ''; }
    else if (c === '\n') { f.push(v); if (!head) head = f; else rows.push(Object.fromEntries(head.map((h, j) => [h, f[j] ?? '']))); f = []; v = ''; }
    else if (c !== '\r') v += c;
  }
  return rows;
}

// Mask phone numbers, e-mails, links with ids, and self-introductions ("انا X", "معك X", "اسمي X").
export function mask(text) {
  return digits(text)
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[email]')
    .replace(/https?:\/\/\S+/g, '[link]')
    .replace(/(?:\+|00)?\d[\d\s-]{7,}\d/g, (m) => (m.replace(/\D/g, '').length >= 8 ? '[phone]' : m))
    .replace(/((?:^|\s)(?:انا|أنا|معك|معاك|معكم|اسمي|اخوك|أخوك|اختك|أختك|اخوي|أخوي|اخ|أخ|استاذ|أستاذ|الاستاذ|الأستاذ))\s+(?!من|ابي|ابغى|ابغي|مهتم|اسأل|حاب|ابحث|ادور|عندي|بدي)[؀-ۿ]{2,}(\s+[؀-ۿ]{2,})?/g, '$1 [name]')
    .replace(/\b(my name is|i am|this is)\s+[A-Za-z]{2,}(\s+[A-Za-z]{2,})?/gi, '$1 [name]');
}

// ---------- records ----------
const recs = JSON.parse(readFileSync(recordsFile, 'utf8'));
const ofModel = (m) => recs.filter((r) => r.model === m);
const ours = new Set(ofModel('our_projects').map((r) => r.data.project).filter(Boolean));
const idOf = (x) => (typeof x === 'string' ? x : x?.id ?? null);
const projects = ofModel('all_projects').filter((r) => ours.has(r.id));
const projectById = new Map(projects.map((p) => [p.id, p]));
const OFFERED = new Set(['available', 'under_construction', 'متاح', 'متاحة']);
const allUnits = ofModel('units').filter((u) => ours.has(idOf(u.data.project_id)));
const units = allUnits.filter((u) => OFFERED.has(u.data.unit_status));
const num = (v) => { const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(/,/g, '')); return Number.isFinite(n) && String(v ?? '') !== '' ? n : null; };
const isFile = (v) => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);

// Names a customer may write: the full name, the part before " - " or " (", the Latin part in brackets.
const aliases = [];
for (const p of projects) {
  const n = p.data.project_name ?? '';
  const parts = new Set([n, n.split(' - ')[0], n.split(' (')[0], (n.match(/\(([^)]+)\)/) ?? [])[1]].filter(Boolean).map(fold));
  for (const a of parts) if (a.length >= 3) aliases.push({ a, id: p.id });
}
const aliasOwners = new Map();
for (const { a, id } of aliases) aliasOwners.set(a, new Set([...(aliasOwners.get(a) ?? []), id]));
/** The one project the text names (longest unique alias), or null. */
function namedProject(text) {
  const t = ` ${plain(text)} `;
  const hits = [...aliasOwners].filter(([a, ids]) => ids.size === 1 && (t.includes(` ${a} `) || t.includes(` ${a}`) && a.length >= 6))
    .sort((x, y) => y[0].length - x[0].length);
  return hits.length ? [...hits[0][1]][0] : null;
}

// ---------- topics and criteria (rules, no AI) ----------
export const TOPICS = {
  price: /سعر|اسعار|بكم|كم ال|ميزاني|budget|price|مليون|الف|كاش|تكلف/i,
  rooms: /غرف|غرفه|غرفتين|bedroom|\broom/i,
  area: /مساح|متر|م2|sqm|كم م\b/i,
  unit_type: /شقه|شقق|فيلا|فله|فلل|تاون|دوبلكس|دبلكس|استوديو|ستوديو|بنتهاوس|ادوار|\bدور\b/i,
  floor: /الدور (ال)?(اول|ثاني|ثالث|رابع|ارضي|علوي|اخير|\d)|ارضي|روف|طابق|floor/i,
  view: /اطلال|واجه|شمالي|جنوبي|شرقي|غربي|شماليه|جنوبيه|شرقيه|غربيه|\bview\b|مطل/i,
  location: /وين|موقع|لوكيشن|مكان|الحي|اي حي|location|عنوان|قريب من/i,
  payment: /دفع|دفعه|قسط|اقساط|تقسيط|مقدم|installment|خطة السداد|سداد/i,
  handover: /تسليم|استلام|متي يجهز|متي يخلص|جاهز|handover|متي ينتهي|انجاز/i,
  availability: /متوفر|متاح|باقي|فيه شي|يوجد|available|خلصت|انباعت|مباع/i,
  unit_code: /\bu-?\d{3,}\b|كود الوحده|رقم الوحده/i,
  floor_plan: /مخطط|بلان|\bplan\b|layout|تصميم الوحده|توزيع/i,
  media: /صور|صوره|بروشور|بروشر|بوشور|فيديو|كتيب|brochure|photo|كتالوج|ملف المشروع/i,
};
const WORD_NUM = { واحد: 1, وحده: 1, غرفه: 1, غرفتين: 2, اثنين: 2, ثنتين: 2, ثلاث: 3, ثلاثه: 3, ثلاثة: 3, اربع: 4, اربعه: 4, خمس: 5, خمسه: 5, ست: 6, سته: 6 };
const TYPE_WORDS = [[/استوديو|ستوديو|studio/, 'استوديو'], [/بنتهاوس|penthouse/, 'بنتهاوس'], [/تاون/, 'تاون هاوس'], [/دوبلكس|دبلكس|duplex/, 'دبلكس'], [/فيلا|فله|فلل|villa/, 'فيلا'], [/شقه|شقق|apartment|flat/, 'شقة'], [/ادوار|\bدور\b(?! ?(ال)?(اول|ثاني|ثالث|رابع|ارضي|\d))/, 'دور']];
const FLOOR_WORDS = [[/ارضي|ground/, 'ارضي'], [/الدور ال?اول|الاول\b/, 'اول'], [/الدور ال?ثاني|الثاني\b/, 'ثاني'], [/الدور ال?ثالث/, 'ثالث'], [/روف|الاخير/, 'الروف']];
const FACING = [['شمال', 'شمالية'], ['جنوب', 'جنوبية'], ['شرق', 'شرقية'], ['غرب', 'غربية']];

// Place names come from the records themselves (project cities and districts), folded; "حي" is dropped.
const cityOf = (d) => [d.city_name, d.preferred_city].find((x) => typeof x === 'string' && x && x !== 'undefined') ?? null;
const districtsOf = (d) => (Array.isArray(d.preferred_neighborhoods) ? d.preferred_neighborhoods : [d.preferred_neighborhoods])
  .filter((x) => typeof x === 'string' && x).flatMap((x) => x.split(/[،,]/)).map((x) => fold(x).replace(/^حي /, '').trim()).filter((x) => x.length >= 3);
const CITIES = [...new Set(projects.map((p) => cityOf(p.data)).filter(Boolean))];
const DISTRICTS = [...new Set(projects.flatMap((p) => districtsOf(p.data)))].sort((a, b) => b.length - a.length);
const READY = (d) => (d.construction_status === 'ready' || d.project_status === 'available' ? 'ready' : d.construction_status && d.construction_status !== 'undefined' ? 'off_plan' : null);
/** The text without any project name in it, so a name like «المشرقية» is not read as a direction. */
const withoutNames = (s) => { let t = ` ${plain(s)} `; for (const a of [...aliasOwners.keys()].sort((x, y) => y.length - x.length)) t = t.split(` ${a} `).join(' '); return t; };
export function readCriteria(text) {
  const code = fold(text).match(/\bu-?(\d{3,})\b/);
  if (code) return { unit_code: `U-${code[1]}` };
  const t = withoutNames(text); const c = {};
  // budget: "مليون ونص", "1.2 مليون", "800 الف", "مليونين", or a plain 6-8 digit number
  let m;
  if ((m = t.match(/(\d+(?:\.\d+)?)\s*(مليون|م\b)/))) c.budget_max = Math.round(Number(m[1]) * 1e6);
  else if (/مليونين/.test(t)) c.budget_max = 2e6;
  else if (/مليون و ?نص|مليون ونصف/.test(t)) c.budget_max = 1.5e6;
  else if (/مليون/.test(t) && /حدود|تحت|اقل|ما يتعدي|ميزاني|بحدود|الي/.test(t)) c.budget_max = 1e6;
  else if ((m = t.match(/(\d{2,4})\s*(الف|k\b)/))) c.budget_max = Number(m[1]) * 1000;
  else if ((m = fold(text).replace(/[,،٬]/g, '').match(/\b(\d{6,8})\b/))) c.budget_max = Number(m[1]);
  if (/مليون و ?نص|مليون ونصف/.test(t) && c.budget_max === 1e6) c.budget_max = 1.5e6;
  if ((m = t.match(/(\d)\s*(غرف|غرفه|bedrooms?|rooms?|bhk)/))) c.bedrooms = Number(m[1]);
  else if (/غرفه وصاله|غرفه نوم وحده|1 bedroom|one bedroom/.test(t)) c.bedrooms = 1;
  else if ((m = t.match(/(غرفتين|ثلاث|ثلاثه|اربع|اربعه|خمس|خمسه)\s*(غرف)?/)) && /غرف/.test(t)) c.bedrooms = WORD_NUM[m[1]];
  if ((m = t.match(/(\d{2,4})\s*(متر|م2|م\b|sqm)/))) { const a = Number(m[1]); if (/فوق|اكثر|اكبر|اقل شي|من /.test(t)) c.area_min = a; else if (/تحت|اقل من|اصغر/.test(t)) c.area_max = a; else { c.area_min = Math.round(a * 0.9); c.area_max = Math.round(a * 1.1); } }
  for (const [re, v] of TYPE_WORDS) if (re.test(t)) { c.unit_type = v; break; }
  for (const [re, v] of FLOOR_WORDS) if (re.test(t)) { c.floor = v; break; }
  if ((m = t.match(/(?:الدور|floor)\s*(\d{1,2})\b/))) c.floor = m[1];
  const dirs = FACING.filter(([w]) => t.includes(w)).map(([, v]) => v);
  if (dirs.length && /واجه|اتجاه/.test(t)) c.facing = dirs.join(' ');
  for (const city of CITIES) if (t.includes(fold(city))) { c.city = city; break; }
  for (const dist of DISTRICTS) if (` ${t} `.includes(` ${dist} `) || ` ${t} `.includes(` حي ${dist} `) || ` ${t} `.includes(` ب${dist} `)) { c.district = dist; break; }
  if (/جاهز/.test(t)) c.readiness = 'ready'; else if (/علي الخارطه|ع الخارطه|تحت الانشاء|off.?plan/.test(t)) c.readiness = 'off_plan';
  return c;
}

// ---------- expected answers from the records ----------
const sameType = (a, b) => fold(a).replace(/دوبلكس/, 'دبلكس') === fold(b).replace(/دوبلكس/, 'دبلكس');
const facades = (u) => (Array.isArray(u.data.facade) ? u.data.facade : [u.data.facade]).filter(Boolean).map(fold);
const shortUnit = (u) => ({ id: u.id, project_id: idOf(u.data.project_id), project_name: projectById.get(idOf(u.data.project_id))?.data.project_name ?? null, code: u.data.unit_code, type: u.data.unit_type, bedrooms: num(u.data.bedrooms), area: num(u.data.unit_area), price: num(u.data.total_price), floor: u.data.floor ?? null });
export function fits(c, pool = units) {
  return pool.filter((u) => {
    const d = u.data;
    if (c.project_id && idOf(d.project_id) !== c.project_id) return false;
    const pd = projectById.get(idOf(d.project_id))?.data ?? {};
    if (c.city && fold(cityOf(pd) ?? '') !== fold(c.city)) return false;
    if (c.district && !districtsOf(pd).includes(fold(c.district).replace(/^حي /, ''))) return false;
    if (c.readiness && READY(pd) !== c.readiness) return false;
    if (c.unit_code && fold(d.unit_code).replace(/^u-0+/, 'u-') !== fold(c.unit_code).replace(/^u-0+/, 'u-')) return false;
    if (c.unit_type && !sameType(d.unit_type ?? '', c.unit_type)) return false;
    if (c.bedrooms !== undefined && num(d.bedrooms) !== c.bedrooms) return false;
    if (c.budget_max !== undefined && (num(d.total_price) === null || num(d.total_price) > c.budget_max)) return false;
    if (c.area_min !== undefined && (num(d.unit_area) === null || num(d.unit_area) < c.area_min)) return false;
    if (c.area_max !== undefined && (num(d.unit_area) === null || num(d.unit_area) > c.area_max)) return false;
    if (c.floor && fold(d.floor ?? '') !== fold(c.floor)) return false;
    if (c.view && !fold(d.view ?? '').includes(fold(c.view))) return false;
    if (c.facing && !c.facing.split(' ').every((f) => facades(u).includes(fold(f)))) return false;
    return true;
  });
}
const range = (xs) => { const v = xs.filter((x) => x !== null); return v.length ? { min: Math.min(...v), max: Math.max(...v) } : null; };
const projectUnits = (pid) => units.filter((u) => idOf(u.data.project_id) === pid);
const pName = (pid) => projectById.get(pid)?.data.project_name ?? null;
const mapsLink = (d) => (typeof d.project_location === 'string' && /^https?:/.test(d.project_location) ? d.project_location
  : Number.isFinite(d.latitude) && Number.isFinite(d.longitude) ? `https://www.google.com/maps?q=${d.latitude},${d.longitude}` : null);

/** The right answer for one question. Returns { tool, input, expect, facts, why }. */
export function answer(topic, pid, crit) {
  const p = pid ? projectById.get(pid) : null; const d = p?.data ?? {};
  const unknown = (tool, input, why) => ({ tool, input, expect: 'unknown', facts: {}, why });
  const needsProject = ['location', 'payment', 'handover', 'floor_plan', 'media'];
  if (needsProject.includes(topic) && !p) return { tool: 'search', input: {}, expect: 'clarify', facts: {}, why: 'No project named or known in the chat: the agent must ask which project before answering.' };
  if (topic === 'location') {
    const district = Array.isArray(d.preferred_neighborhoods) ? d.preferred_neighborhoods.join('، ') : d.preferred_neighborhoods ?? null;
    const city = d.city_name ?? d.preferred_city ?? null; const link = mapsLink(d);
    if (!city && !district && !link) return unknown('project_location', { project_id: pid }, 'No city, district or map pin in the record.');
    return { tool: 'project_location', input: { project_id: pid }, expect: 'known', facts: { city, district, location_link: link }, why: 'project city_name / preferred_neighborhoods / map pin (project_location or latitude+longitude).' };
  }
  if (topic === 'payment') {
    const plans = Array.isArray(d.payment_plan_schedule) ? d.payment_plan_schedule.map((x) => ({ plan: x.plan, down: x.down, during_construction: x.during_construction, on_handover: x.on_handover, post_handover: x.post_handover })) : [];
    if (!plans.length && !d.payment_plan_summary) return unknown('payment_plans', { project_id: pid }, 'Project has no payment plan in the record: the agent must ask the team (ask_rep).');
    return { tool: 'payment_plans', input: { project_id: pid }, expect: 'known', facts: { plans, summary: d.payment_plan_summary ?? null }, why: 'all_projects.payment_plan_schedule.' };
  }
  if (topic === 'handover') {
    const status = d.construction_status && d.construction_status !== 'undefined' ? d.construction_status : null;
    if (!d.handover_date && status !== 'ready') return unknown('project_buildings', { project_id: pid }, `No handover date in the record (construction_status ${status ?? 'empty'}).`);
    return { tool: 'project_buildings', alt_tools: ['get_project_facts'], input: { project_id: pid }, expect: 'known', facts: { handover_date: d.handover_date ?? null, construction_status: status }, why: 'all_projects.handover_date / construction_status.' };
  }
  if (topic === 'floor_plan') {
    const withPlan = projectUnits(pid).filter((u) => isFile(u.data.unit_plan));
    if (!withPlan.length) return unknown('check_unit_plans', { project_id: pid }, 'No offered unit in this project has a floor plan file.');
    return { tool: 'check_unit_plans', then: 'send_unit_plan', input: { project_id: pid }, expect: 'known', facts: { units_with_plan: withPlan.length, offered_units: projectUnits(pid).length, sample_unit_ids: withPlan.slice(0, 5).map((u) => u.id) }, why: 'units.unit_plan holds a file id.' };
  }
  if (topic === 'media') {
    const photos = new Set([d.main_image, ...(Array.isArray(d.project_images) ? d.project_images : [])].filter(isFile)).size;
    const http = (v) => (Array.isArray(v) ? v : [v]).filter((x) => typeof x === 'string' && /^https?:\/\//.test(x));
    const brochure = http(d.brochure_link)[0] ?? http(d.broucher_developer)[0] ?? null; const videos = http(d.project_videos);
    if (!photos && !brochure && !videos.length) return unknown('project_media', { project_id: pid }, 'No photos, brochure link or video in the record.');
    return { tool: 'project_media', then: photos ? 'send_project_photos' : null, input: { project_id: pid }, expect: 'known', facts: { photo_count: photos, brochure_link: brochure, video_count: videos.length }, why: 'all_projects main_image + project_images, broucher_developer, project_videos.' };
  }
  if (topic === 'named_project' || (topic === 'availability' && p && !Object.keys(crit).length)) {
    const us = projectUnits(pid); const types = [...new Set(us.map((u) => u.data.unit_type))];
    return { tool: 'get_project_facts', alt_tools: ['search'], input: { project_id: pid }, expect: us.length ? 'known' : 'none_available', facts: { project_name: pName(pid), offered_units: us.length, unit_types: types, price_range: range(us.map((u) => num(u.data.total_price))), bedrooms: range(us.map((u) => num(u.data.bedrooms))), area_range: range(us.map((u) => num(u.data.unit_area))) }, why: 'offered units of the project (available / under_construction).' };
  }
  // unit questions: search
  const c = { ...(pid ? { project_id: pid } : {}), ...crit };
  if (topic === 'view' && !c.view && !c.facing) {
    const us = pid ? projectUnits(pid) : units; const withView = us.filter((u) => u.data.view || facades(u).length);
    if (!withView.length) return unknown('search', c, 'No view or facade recorded on any offered unit here.');
    return { tool: 'search', input: c, expect: 'known', facts: { units_with_view_or_facade: withView.length, views: [...new Set(withView.map((u) => u.data.view).filter(Boolean))].slice(0, 5), facades: [...new Set(withView.flatMap(facades))] }, why: 'units.view / units.facade.' };
  }
  if (!Object.keys(c).length) return { tool: 'search', input: {}, expect: 'clarify', facts: {}, why: 'No project and no criteria: the agent should ask for type, area and budget.' };
  const hit = fits(c).sort((a, b) => (num(a.data.total_price) ?? 1e12) - (num(b.data.total_price) ?? 1e12));
  if (topic === 'unit_code') {
    const code = (x) => fold(x).replace(/^u-0+/, 'u-');
    const any = allUnits.find((u) => code(u.data.unit_code ?? '') === code(c.unit_code ?? ''));
    if (!hit.length) return { tool: 'search', input: c, expect: any ? 'not_offered' : 'unknown', facts: any ? { unit_status: any.data.unit_status } : {}, why: any ? 'Unit exists but is sold/reserved: say it is not available.' : 'Unit code not in the records.' };
  }
  const byProject = {}; for (const u of hit) { const k = idOf(u.data.project_id); byProject[k] = (byProject[k] ?? 0) + 1; }
  // Few fits: every one must come back. Many fits: the search shows a short list, so any of the 10 cheapest counts.
  const ids = hit.length <= 5 ? { must_include_unit_ids: hit.map((u) => u.id) } : { any_of_unit_ids: hit.slice(0, 10).map((u) => u.id) };
  const projectOnly = Object.keys(c).every((k) => k === 'project_id') && !!c.project_id;
  return { tool: 'search', ...(projectOnly ? { alt_tools: ['get_project_facts'] } : {}), input: c, expect: hit.length ? 'known' : 'no_match', facts: {
    fit_count: hit.length, price_range: range(hit.map((u) => num(u.data.total_price))),
    ...ids, cheapest: hit.slice(0, 3).map(shortUnit),
    projects: Object.entries(byProject).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([id, n]) => ({ id, name: pName(id), units: n })),
  }, why: hit.length ? 'offered units meeting every condition, cheapest first.' : 'No offered unit meets every condition: the agent must say so and offer the nearest alternatives.' };
}

// ---------- messages ----------
function loadMessages() {
  const seen = new Set(); const out = [];
  const add = (chat, date, body, outText) => {
    const key = `${chat}|${fold(body)}`; if (!body?.trim() || seen.has(key)) return; seen.add(key);
    out.push({ chat, date, body, outText });
  };
  const byChat = new Map();
  const push = (r) => { if (!byChat.has(r.chat)) byChat.set(r.chat, []); byChat.get(r.chat).push(r); };
  const chatRows = readCsv(join(exportDir, 'chat_messages.csv'));
  // The company's own lines (they send the out messages) and WhatsApp groups are not customers.
  const company = new Set(chatRows.filter((r) => r.flow === 'out' && r.from_phone).map((r) => r.from_phone));
  // Staff test phones: any chat with a "test ... please ignore" message.
  const testers = new Set(chatRows.filter((r) => r.flow === 'in' && /please ignore|gateway test|رسالة تجربة|تجربة النظام/i.test(r.body)).map((r) => r.chat_wid));
  const customer = (chat) => !chat.endsWith('@g.us') && !company.has(chat) && !testers.has(chat);
  for (const r of chatRows) if (customer(r.chat_wid) && (r.kind === 'text' || r.flow === 'out')) push({ chat: r.chat_wid, date: r.date, flow: r.flow, body: r.body || r.media_caption || '' });
  for (const r of readCsv(join(exportDir, 'top100_messages.csv'))) if (customer(r.chat_wid)) push({ chat: r.chat_wid, date: r.date, flow: r.flow, body: r.flow === 'in' && r.kind !== 'text' ? (r.transcript || r.caption || '') : (r.body || r.caption || '') });
  const links = new Map();
  for (const r of readCsv(join(exportDir, 'chat_message_projects.csv'))) if (ours.has(r.project_id)) { if (!links.has(r.chat_wid)) links.set(r.chat_wid, []); links.get(r.chat_wid).push({ date: r.created_at, id: r.project_id }); }
  const chats = [];
  for (const [chat, list] of byChat) {
    list.sort((a, b) => a.date.localeCompare(b.date));
    let context = null; const prev = [];
    for (const m of list) {
      const named = namedProject(m.body);
      const linked = [...(m.body.matchAll(/project\?id=([0-9a-f-]{36})/g))].map((x) => x[1]).find((id) => ours.has(id));
      const tagged = (links.get(chat) ?? []).filter((l) => l.date.slice(0, 19) <= m.date.slice(0, 19)).at(-1)?.id;
      if (m.flow === 'in' && m.body.trim()) chats.push({ chat, date: m.date, body: m.body, named, context: named ?? context ?? tagged ?? null, prev: prev.slice(-2) });
      context = named ?? linked ?? context;
      prev.push(`${m.flow === 'in' ? 'C' : 'R'}: ${mask(m.body).slice(0, 160)}`);
    }
  }
  for (const c of chats) add(c.chat, c.date, c.body, c);
  return out.map((o) => o.outText);
}
const qid = (chat, date) => createHash('sha1').update(`${chat}|${date}`).digest('hex').slice(0, 12);

if (mode === 'candidates') {
  const msgs = loadMessages(); const cands = [];
  for (const m of msgs) {
    const f = fold(m.body); if (f.length < 4 || f.length > 300) continue;
    const topics = Object.entries(TOPICS).filter(([, re]) => re.test(f)).map(([k]) => k);
    if (m.named) topics.push('named_project');
    if (!topics.length) continue;
    const question = /\?|؟|كم|وين|متي|هل|ممكن|ابي|ابغي|ابغا|ودي|عندكم|فيه|يوجد|ارسل|ارسلي|كيف|ايش|وش/.test(f);
    if (!question) continue;
    cands.push({ id: qid(m.chat, m.date), date: m.date.slice(0, 10), text: mask(m.body), topics, project_id: m.context, project_name: pName(m.context), named: !!m.named, criteria: readCriteria(m.body), prev: m.prev });
  }
  writeFileSync(join(outDir, 'candidates.json'), JSON.stringify(cands, null, 1));
  const per = {}; for (const c of cands) for (const t of c.topics) per[t] = (per[t] ?? 0) + 1;
  console.log(JSON.stringify({ messages: msgs.length, candidates: cands.length, with_project: cands.filter((c) => c.project_id).length, per_topic: per }, null, 1));
}

if (mode === 'build') {
  const picksFile = join(outDir, 'picks.json');
  if (!existsSync(picksFile)) { console.error(`missing ${picksFile}`); process.exit(1); }
  const cands = new Map(JSON.parse(readFileSync(join(outDir, 'candidates.json'), 'utf8')).map((c) => [c.id, c]));
  const picks = JSON.parse(readFileSync(picksFile, 'utf8'));
  const gold = []; const problems = [];
  for (const pk of picks) {
    const c = cands.get(pk.id); if (!c) { problems.push(`pick ${pk.id}: not a candidate`); continue; }
    const pid = pk.project_id === null ? null : pk.project_id ?? c.project_id;
    if (pid && !projectById.has(pid)) { problems.push(`pick ${pk.id}: project ${pid} is not one of ours`); continue; }
    const crit = pk.criteria ?? c.criteria;
    const a = answer(pk.topic, pid, crit);
    gold.push({ id: c.id, topic: pk.topic, question: pk.text ?? c.text, date: c.date, project_id: pid, project_name: pName(pid), project_named_in_question: c.named, ...a, ...(pk.tool ? { tool: pk.tool } : {}), ...(pk.note ? { note: pk.note } : {}) });
  }
  writeFileSync(join(outDir, 'gold.json'), JSON.stringify({ built: new Date().toISOString(), rules: 'offered = unit_status available/under_construction; price = total_price; answers from records, never from the rep', questions: gold }, null, 1));
  // data gaps: fields empty for our real projects
  const gap = (label, test) => `| ${label} | ${projects.filter((p) => !test(p.data)).length} of ${projects.length} |`;
  const per = {}; for (const g of gold) { per[g.topic] ??= { total: 0, known: 0, unknown: 0, other: 0 }; per[g.topic].total++; per[g.topic][g.expect === 'known' ? 'known' : g.expect === 'unknown' ? 'unknown' : 'other']++; }
  const exp = {}; for (const g of gold) exp[g.expect] = (exp[g.expect] ?? 0) + 1;
  const md = [`# Gold questions (Stage 3, step 3-2)`, '', `${gold.length} real customer questions from the old CRM, masked. Expected answers computed from the records by scripts/ai-lab/gold-questions.mjs (no AI).`, '',
    `Expect: ${Object.entries(exp).map(([k, v]) => `${k} ${v}`).join(', ')}.`, '`known` = the data holds the answer; `unknown` = not in the data, the agent must ask the team (ask_rep), not guess; `no_match` = search finds nothing, the agent must say so and offer alternatives; `not_offered` = unit exists but is sold/reserved; `none_available` = project has no offered unit; `clarify` = no project or criteria, the agent must ask first.', '',
    '| Topic | Questions | Known | Unknown | Other |', '|---|---|---|---|---|', ...Object.entries(per).map(([t, v]) => `| ${t} | ${v.total} | ${v.known} | ${v.unknown} | ${v.other} |`), '',
    '## Data gaps in our real projects (empty field)', '', '| Field | Empty |', '|---|---|',
    gap('city (city_name or preferred_city)', (d) => d.city_name || d.preferred_city), gap('district (preferred_neighborhoods)', (d) => (Array.isArray(d.preferred_neighborhoods) ? d.preferred_neighborhoods.length : d.preferred_neighborhoods)),
    gap('handover_date', (d) => d.handover_date), gap('payment_plan_schedule', (d) => Array.isArray(d.payment_plan_schedule) && d.payment_plan_schedule.length), gap('construction_status', (d) => d.construction_status && d.construction_status !== 'undefined'),
    gap('photos (main_image / project_images)', (d) => isFile(d.main_image) || (Array.isArray(d.project_images) && d.project_images.length)), gap('brochure link (http)', (d) => [d.brochure_link, d.broucher_developer].some((x) => typeof x === 'string' && /^https?:/.test(x))),
    gap('videos', (d) => Array.isArray(d.project_videos) && d.project_videos.length), gap('map pin', (d) => mapsLink(d)),
    `| offered units in a project with no city | ${units.filter((u) => !cityOf(projectById.get(idOf(u.data.project_id)).data)).length} of ${units.length} (Dubai projects: developer_currency AED, ${projects.filter((p) => p.data.developer_currency === 'AED').length} projects) |`,
    `| offered units in a project with no district | ${units.filter((u) => !districtsOf(projectById.get(idOf(u.data.project_id)).data).length).length} of ${units.length} |`,
    `| offered units without price | ${units.filter((u) => num(u.data.total_price) === null).length} of ${units.length} |`, `| offered units without floor | ${units.filter((u) => !u.data.floor).length} of ${units.length} |`,
    `| offered units without view | ${units.filter((u) => !u.data.view).length} of ${units.length} |`, `| offered units without facade | ${units.filter((u) => !facades(u).length).length} of ${units.length} |`,
    `| offered units without floor plan file | ${units.filter((u) => !isFile(u.data.unit_plan)).length} of ${units.length} |`, '',
    ...(problems.length ? ['## Build problems', '', ...problems.map((p) => `- ${p}`)] : [])];
  writeFileSync(join(outDir, 'summary.md'), md.join('\n') + '\n');
  console.log(JSON.stringify({ questions: gold.length, expect: exp, per_topic: per, problems }, null, 1));
}
