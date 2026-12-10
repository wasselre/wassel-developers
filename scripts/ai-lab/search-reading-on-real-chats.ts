/**
 * Stage 3 harness, part 2 (9 Dec 2026): the search-first reading (prepare step) on every real customer message.
 * Reads the old-CRM export on this PC (never in the repo) and the real catalogue parsed from it, runs readWishes
 * (each field on its own) and prepareSearch (what the agent really sends to the search) on each customer text
 * and voice-note transcript, and writes to the output folder:
 *   reading-report.json  how many messages gave a budget, bedrooms, unit type, city, district, named project;
 *                        the most common values; samples per field
 *   all-readings.jsonl   every message where any field read something, with the readings
 *   review-sample.json   a fixed random sample of messages that mention money, rooms, a type or a place, with
 *                        what each field read (for marking by hand)
 *   review-score.json    when <out-dir>/review-labels.json exists (id -> the right value per field, marked by
 *                        hand; an array lists every right answer), the per-field accuracy of the current code on that sample
 * Runs of 9+ digits (phone numbers) are masked in everything written. No AI, no network.
 *
 * Run: node node_modules/esbuild/bin/esbuild scripts/ai-lab/search-reading-on-real-chats.ts --bundle --platform=node --format=esm --outfile=<tmp>/s.mjs && node <tmp>/s.mjs <export-dir> <records.json> <out-dir> [seed]
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { prepareSearch, readWishes } from '../../api/_lib/appAgent/prepare';
import type { AgentContext, SearchCriteria } from '../../src/lib/whatsappAgent/types';

const [exportDir, catalogFile, outDir, seedArg] = process.argv.slice(2);
// An optional seed draws another sample (a held-out check), written with the seed in its file names.
const tag = seedArg ? `-${seedArg}` : '';
if (!exportDir || !catalogFile || !outDir) throw new Error('usage: <export-dir> <records.json> <out-dir>');
mkdirSync(outDir, { recursive: true });

function* rows(t: string): Generator<string[]> {
  let f: string[] = []; let v = ''; let q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i]!;
    if (q) { if (c === '"') { if (t[i + 1] === '"') { v += '"'; i++; } else q = false; } else v += c; }
    else if (c === '"') q = true; else if (c === ',') { f.push(v); v = ''; } else if (c === '\n') { f.push(v); yield f; f = []; v = ''; } else if (c !== '\r') v += c;
  }
}
const mask = (s: string) => s.replace(/[\d٠-٩]{9,}/g, '#').replace(/\s+/g, ' ').slice(0, 220);

// ---- the real catalogue (records.json): the company's own projects, with name, city and district (neighbourhood)
type Rec = { id: string; model: string; data: Record<string, unknown> };
const records = JSON.parse(readFileSync(catalogFile, 'utf8')) as Rec[];
const ours = new Set(records.filter(r => r.model === 'our_projects').map(r => String(r.data.project)));
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const projects = records.filter(r => r.model === 'all_projects' && ours.has(r.id)).map(r => ({ id: r.id, name: str(r.data.project_name) ?? '',
  city: str(r.data.city_name), district: str(r.data.preferred_neighborhoods), readiness: null, handover: null, knowledge: {}, revision: '1' })) as unknown as AgentContext['projects'];
const nameOf = new Map(projects.map(p => [p.id, p.name]));

// ---- customer messages: texts and voice-note transcripts
const msgs: Array<{ id: string; text: string; voice: boolean }> = [];
{ const it = rows(readFileSync(`${exportDir}/chat_messages.csv`, 'utf8')); const head = it.next().value as string[]; const col = (n: string) => head.indexOf(n);
  for (const r of it) {
    if (r[col('flow')] !== 'in') continue;
    const body = r[col('body')] ?? ''; const tr = r[col('transcript')] ?? '';
    if (r[col('kind')] === 'text' && body.trim()) msgs.push({ id: r[col('id')]!, text: body, voice: false });
    else if (tr.trim()) msgs.push({ id: r[col('id')]!, text: tr, voice: true });
  } }

const ctxFor = (text: string) => ({ now: '2026-12-09T12:00:00Z', messages: [{ id: 'c', role: 'customer', text, at: '2026-12-09T11:00:00Z' }], projects, units: [], profiles: [] }) as unknown as AgentContext;
type Read = { budget: number | null; bedrooms: number | null; type: string | null; city: string | null; district: string | null; project: string | null; searched: boolean };
function read(text: string): Read {
  const c: SearchCriteria = readWishes(text, projects);
  return { budget: c.budget_max ?? null, bedrooms: c.bedrooms ?? null, type: c.unit_type ?? null, city: c.city ?? null, district: c.district ?? null,
    project: c.project_id ? nameOf.get(c.project_id) ?? c.project_id : null, searched: prepareSearch(ctxFor(text)) !== null };
}
const FIELDS = ['budget', 'bedrooms', 'type', 'city', 'district', 'project'] as const;

// ---- every message
const readings = msgs.map(m => ({ ...m, read: read(m.text) }));
const report = {
  source: { customer_messages: msgs.length, voice_note_transcripts: msgs.filter(m => m.voice).length, catalogue_projects: projects.length,
    with_city: projects.filter(p => p.city).length, with_district: projects.filter(p => p.district).length },
  search_ran: readings.filter(r => r.read.searched).length,
  fields: Object.fromEntries(FIELDS.map(f => {
    const hit = readings.filter(r => r.read[f] !== null);
    const values = new Map<string, number>(); for (const r of hit) values.set(String(r.read[f]), (values.get(String(r.read[f])) ?? 0) + 1);
    return [f, { messages: hit.length, top_values: [...values].sort((a, b) => b[1] - a[1]).slice(0, 15),
      samples: hit.slice(0, 400).filter((_, i) => i % 16 === 0).map(r => `${r.read[f]} <= ${mask(r.text)}`) }];
  })),
};
writeFileSync(`${outDir}/reading-report.json`, JSON.stringify(report, null, 2));
writeFileSync(`${outDir}/all-readings.jsonl`, readings.filter(r => FIELDS.some(f => r.read[f] !== null)).map(r => JSON.stringify({ id: r.id, text: mask(r.text), read: r.read })).join('\n'));

// ---- the review sample: a fixed random draw of messages that mention money, rooms, a type or a place
const MENTION = /ميزاني|مليون|ملايين|الف|ألف|ريال|budget|million|\d{3,}|[٠-٩]{3,}|غرف|غرفة|غرفه|غرفتين|نوم|bed|فيلا|فيله|فلل|شقة|شقه|شقق|دبلكس|دوبلكس|تاون|ارض|أرض|عمار|روف|استوديو|بنتهاوس|villa|apartment|flat|الرياض|رياض|جدة|جده|الدمام|الخبر|مكة|مكه|المدينة|حي |شمال|جنوب|شرق|غرب|riyadh|jeddah/i;
let seed = Number(seedArg ?? 20261209); const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const pool = readings.filter(r => MENTION.test(r.text) && r.text.length <= 400);
const picked = new Set<number>(); while (picked.size < Math.min(200, pool.length)) picked.add(Math.floor(rand() * pool.length));
const sample = [...picked].sort((a, b) => a - b).map(i => pool[i]!).map(r => ({ id: r.id, voice: r.voice, text: mask(r.text), read: r.read }));
writeFileSync(`${outDir}/review-sample${tag}.json`, JSON.stringify(sample, null, 1));

// ---- score against the hand marks, when present
const labelsFile = `${outDir}/review-labels${tag}.json`;
let score: Record<string, unknown> | null = null;
if (existsSync(labelsFile)) {
  type Want = string | number | null | Array<string | number | null>;
  const labels = JSON.parse(readFileSync(labelsFile, 'utf8')) as Record<string, Partial<Record<typeof FIELDS[number], Want>>>;
  const per: Record<string, { right: number; wrong: number; stated: number; read_right_when_stated: number; false_reads: number; wrong_ids: string[] }> = {};
  for (const f of FIELDS) per[f] = { right: 0, wrong: 0, stated: 0, read_right_when_stated: 0, false_reads: 0, wrong_ids: [] };
  for (const s of sample) {
    const want = labels[s.id]; if (!want) continue;
    for (const f of FIELDS) {
      const expect = want[f] ?? null; const got = s.read[f];
      const ok = (Array.isArray(expect) ? expect : [expect]).some(e => String(e) === String(got));
      const p = per[f]!; ok ? p.right++ : (p.wrong++, p.wrong_ids.push(s.id));
      if (!(expect === null || (Array.isArray(expect) && expect.includes(null)))) { p.stated++; if (ok) p.read_right_when_stated++; } else if (got !== null) p.false_reads++;
    }
  }
  score = Object.fromEntries(Object.entries(per).map(([f, p]) => [f, { accuracy: `${p.right}/${p.right + p.wrong} = ${((100 * p.right) / Math.max(1, p.right + p.wrong)).toFixed(1)}%`,
    stated: p.stated, read_right_when_stated: p.read_right_when_stated, false_reads: p.false_reads, wrong_ids: p.wrong_ids }]));
  writeFileSync(`${outDir}/review-score${tag}.json`, JSON.stringify(score, null, 2));
}
console.log(JSON.stringify({ ...report.source, search_ran: report.search_ran, read: Object.fromEntries(FIELDS.map(f => [f, report.fields[f]!.messages])), review_pool: pool.length,
  score: score && Object.fromEntries(Object.entries(score).map(([f, v]) => [f, (v as { accuracy: string }).accuracy])) }));
