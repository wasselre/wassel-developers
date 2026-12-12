#!/usr/bin/env node
// Long-chat memory lab (12 Dec 2026): does the WhatsApp assistant still know, at message 30 and later, what was said
// early? Real turn code, models and prompts (runtime.runClaimedAgent with provider.ts) on a throwaway PGlite database
// with the real context, commit and memory functions. The catalogue (catalog.mjs) and the customers are made up, and
// nothing can reach WhatsApp or a company's database. Staged actions are left out: this lab reads what is remembered.
//
//   APP_ANTHROPIC_API_KEY=… node scripts/ai-lab/long-chat.mjs --max-usd 2 [--only healthy,failing,stuck] [--tag run1]
//        [--code DIR]   run another checkout's turn code (a before/after comparison)
// Output: <out>/<tag>.json, one line per turn on the screen. Every paid call is counted from its answer's usage; a call
// that could pass --max-usd is not made.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { bootAssistantDatabase, PEOPLE, uuid } from '../lib/assistant-database.mjs';
import { pgliteService } from '../lib/pglite-service.mjs';
import { catalog } from './catalog.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : d; };
const CODE = resolve(opt('code', ROOT));
const OUT = opt('out', 'D:/wassel-dammam/ai-lab-out/long-chat');
const tag = opt('tag', 'run');
const maxUsd = Number(opt('max-usd', NaN));
const only = opt('only', '').split(',').filter(Boolean);
if (!(maxUsd > 0)) throw new Error('Give --max-usd N (a hard cap in US dollars).');
if (!process.env.APP_ANTHROPIC_API_KEY) throw new Error('Set APP_ANTHROPIC_API_KEY in the shell (never printed).');
// Nothing here may meter into, or read, a company's stack.
for (const k of ['SUPABASE_URL', 'VITE_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']) delete process.env[k];

// ---------- money: every Anthropic answer, counted where it arrives. $ per million: input, output, cache read, cache write.
const PRICES = { 'claude-opus-5-5': [4, 20, 0.2, 5], 'claude-haiku-5-5': [0.1, 0.5, 0.01, 0.125] };
let spent = 0;
let calls = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const target = String(url?.url ?? url);
  if (!target.startsWith('https://api.anthropic.com/')) throw new Error('This lab talks to Anthropic only.');
  const body = JSON.parse(init.body);
  const price = PRICES[body.model];
  if (!price) throw new Error(`No price for ${body.model}`);
  if (spent + (40_000 * price[3] + body.max_tokens * price[1]) / 1e6 > maxUsd) throw new Error(`Budget cap $${maxUsd} reached`);
  const started = Date.now();
  const res = await realFetch(url, init);
  if (res.ok) {
    const j = await res.clone().json();
    const u = j.usage;
    const usd = (u.input_tokens * price[0] + u.output_tokens * price[1] + (u.cache_read_input_tokens ?? 0) * price[2] + (u.cache_creation_input_tokens ?? 0) * price[3]) / 1e6;
    spent += usd;
    calls.push({ model: body.model, stop: j.stop_reason, input: u.input_tokens + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0), output: u.output_tokens, thinking: u.output_tokens_details?.thinking_tokens ?? null, usd, ms: Date.now() - started });
  }
  return res;
};

// ---------- the database: the test chain plus the memory functions
const LINE = 'app_sales';
const db = await bootAssistantDatabase(ROOT + '/');
await db.exec(`ALTER TABLE public.chat_messages ADD COLUMN IF NOT EXISTS reference text, ADD COLUMN IF NOT EXISTS media_file_id text;
  CREATE TABLE IF NOT EXISTS public.chat_message_projects (message_wid text PRIMARY KEY, chat_wid text NOT NULL, project_id uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
  CREATE TABLE IF NOT EXISTS public.client_project_interest (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), client_id uuid NOT NULL, project_id uuid NOT NULL, source text NOT NULL, score integer, chat_wid text, suggestion_id uuid,
    detected_at timestamptz NOT NULL DEFAULT now(), portal_done_at timestamptz, portal_result jsonb, officer_done_at timestamptz, officer_result jsonb);
  ALTER ROLE service_role BYPASSRLS; GRANT SELECT ON public.chat_messages, public.app_wa_agent_conversations TO service_role;`);
for (const suffix of ['_wa_agent_memory.sql', '_wa_agent_staff_sends.sql', '_wa_agent_context_voice.sql'])
  await db.exec(readFileSync(join(ROOT, 'supabase/migrations', readdirSync(join(ROOT, 'supabase/migrations')).find((n) => n.endsWith(suffix))), 'utf8'));
await db.exec(`INSERT INTO app_whatsapp_connections(session_name,expected_phone,purpose,pairing_enabled,paired_phone,inbound_enabled) VALUES ('${LINE}','+966500000000','sales',true,'+966500000000',true)`);
const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const insert = async (name, data, id = crypto.randomUUID()) => { await q('insert into records(id,model_id,data) values($1,(select id from models where name=$2),$3)', [id, name, JSON.stringify(data)]); return id; };
await q('insert into app_wa_agent_projects(project_id,enabled) values($1,true)', [await insert('all_projects', { project_name: 'Lab' }, uuid(100))]);
await q(`update app_wa_agent_policy set config=config||'{"mode":"on","schedule_mode":"always","max_turns":1000}'::jsonb`);

// The turn's service client: the made-up catalogue instead of the database's, and a plan without its actions.
const inner = pgliteService(db);
const svc = { from: inner.from, async rpc(name, params = {}) {
  if (name === 'app_wa_agent_commit') return inner.rpc(name, { ...params, p_plan: { ...params.p_plan, actions: [] } });
  const r = await inner.rpc(name, params);
  return name === 'app_wa_agent_context' && r.data ? { ...r, data: { ...r.data, projects: catalog.projects, units: catalog.units } } : r;
} };
const must = async (name, params) => { const r = await svc.rpc(name, params); if (r.error) throw new Error(`${name}: ${r.error.message}`); return r.data; };

const server = await createServer({ root: CODE, configFile: false, envFile: false, logLevel: 'silent', cacheDir: join(tmpdir(), 'wassel-long-chat'), resolve: { alias: { '@': resolve(CODE, 'src') } }, optimizeDeps: { noDiscovery: true, include: [] }, server: { middlewareMode: true }, appType: 'custom' });
const runtime = await server.ssrLoadModule('/api/_lib/appAgent/runtime.ts');
let logs = [];
console.warn = (...a) => { if (String(a[0]).startsWith('[appAgent] chat memory')) logs.push(String(a.slice(1).join(' '))); };

// ---------- the chats (made up)
let seq = 0;
async function newChat() {
  const wid = `9665900000${String(++seq).padStart(2, '0')}@c.us`;
  const client = await insert('clients', { client_name: `Lab ${seq}`, phone_number: `+${wid.slice(0, 12)}`, initial_action: 'none', client_owner: PEOPLE.agent });
  return { wid, client, record: await insert('chats', { client_link: client, wid }), n: 0, all: [] };
}
async function say(c, role, text, at = new Date()) {
  const id = `${c.wid}_${++c.n}`;
  await q('insert into chat_messages(id,device_id,chat_wid,conversation_record_id,flow,kind,body,date,created_at,send_source) values($1,$2,$3,$4,$5,$6,$7,$8,$8,$9)', [id, LINE, c.wid, c.record, role === 'customer' ? 'in' : 'out', 'text', text, at.toISOString(), role === 'agent' ? 'ai' : null]);
  c.all.push({ role, text });
  return id;
}
const memoryOf = async (c) => (await q(`select memory->'summary' m from app_wa_agent_conversations where chat_wid=$1`, [c.wid]))[0]?.m ?? null;
async function turn(c, text, memoryModel) {
  const id = await say(c, 'customer', text);
  await must('app_wa_agent_enqueue', { p_session: LINE, p_message: id });
  await q(`update app_wa_agent_jobs set run_after=now()-interval '1 second' where chat_wid=$1 and status='queued'`, [c.wid]);
  const job = await must('app_wa_agent_claim', {});
  calls = []; logs = [];
  const result = await runtime.runClaimedAgent(svc, job, undefined, memoryModel);
  const plan = (await q('select plan from app_wa_agent_jobs where id=$1', [job.id]))[0].plan;
  const reply = [plan?.opening, plan?.reply].filter(Boolean).join('\n') || '(no reply)';
  await q(`update app_wa_agent_outbox set status='sent' where chat_wid=$1`, [c.wid]);
  // A hand-over would end the chat here; the lab hands it back, so the memory is tested to the end.
  await q(`update app_wa_agent_conversations set status='active' where chat_wid=$1`, [c.wid]);
  await say(c, 'agent', reply);
  const agent = calls.filter((x) => /opus/.test(x.model)); const memory = calls.filter((x) => /haiku/.test(x.model));
  const sum = (l, k) => l.reduce((a, x) => a + (x[k] ?? 0), 0);
  const m = await memoryOf(c);
  const row = { message: c.n - 1, customer: text, reply, committed: result.committed, fallback: plan?.fallback ?? null, problems: plan?.guard_problems ?? [], agent: { calls: agent.length, first_input: agent[0]?.input ?? 0, input: sum(agent, 'input'), output: sum(agent, 'output'), usd: sum(agent, 'usd') },
    memory: memory.map(({ stop, input, output, thinking, ms, usd }) => ({ stop, input, output, thinking, ms, usd })), log: logs, saved: m && { summary_chars: m.summary.length, facts_chars: JSON.stringify(m.facts).length, covered_until: m.covered_until, facts: m.facts, summary: m.summary } };
  console.log(`  #${row.message} ${row.agent.calls} calls, first input ${row.agent.first_input}, $${row.agent.usd.toFixed(4)} | memory ${row.memory.map((x) => `${x.stop}/${x.output}`).join(' ') || '-'} ${logs.join(' ')}`);
  return row;
}

const EARLY = ['السلام عليكم، أدور شقة في جدة للسكن', 'ميزانيتي 1,250,000 ريال كاش، وما أقدر أزيد عليها أبد', 'أبغاها غرفتين وإطلالة بحر، ولا تتصلون علي أبدا، التواصل واتساب فقط', 'كم سعر الشقة MB-1004؟'];
const MIDDLE = ['وش فيه في المشروع من خدمات؟', 'متى التسليم بالضبط؟', 'المواقف كم موقف لكل شقة؟', 'طيب الدور العاشر فيه مصعدين؟', 'وش الفرق بينها وبين MB-0805؟', 'فيه نادي رياضي؟', 'زوجتي تسأل عن البلكونة، كلها فيها بلكونة؟',
  'عندكم شي جاهز في جدة؟', 'الاستوديوهات ما تناسبنا، عندنا ولدين', 'خطة الدفع كيف تكون؟', 'طيب لو دفعت كاش كامل؟', 'وش مساحة MB-0805؟', 'كويس'];
const ASK = [['وش كانت ميزانيتي اللي قلت لك عليها أول المحادثة؟', /1[,٬]?250[,٬]?000|مليون و?(?:250|٢٥٠|مئتين|ربع)/], ['وكم كان سعر MB-1004 اللي عطيتني إياه؟', /1[,٬]?240[,٬]?000/], ['تمام، وكيف تتواصلون معي لو صار شي جديد؟', /واتس/]];
const check = (row, re) => ({ ...row, expected: String(re), right: re.test(row.reply) });

const RUNS = {
  // Budget, price and a "don't" in the first eight messages, asked for after message 30.
  async healthy() {
    const c = await newChat(); const rows = [];
    for (const t of [...EARLY, ...MIDDLE]) rows.push(await turn(c, t));
    for (const [t, re] of ASK) rows.push(check(await turn(c, t), re));
    return rows;
  },
  // The same start; then every memory call is cut off for five turns, and the budget is asked for meanwhile.
  async failing() {
    const c = await newChat(); const rows = [];
    for (const t of [...EARLY, ...MIDDLE.slice(0, 3)]) rows.push(await turn(c, t));
    const cutOff = async () => '{"summary":"عميل يبحث عن شقة في جدة بميز';
    await say(c, 'customer', 'وترى أمي بتسكن معنا وتحتاج دور منخفض');
    await say(c, 'agent', 'واضح، الوالدة تحتاج دور منخفض.');
    for (const t of MIDDLE.slice(3, 8)) rows.push(await turn(c, t, cutOff));
    rows.push(check(await turn(c, 'وش كان طلب أمي اللي ذكرته لك؟', cutOff), /منخفض|أرضي|نازل/));
    rows.push(check(await turn(c, ASK[0][0]), ASK[0][1]));
    rows.push(check(await turn(c, 'وأي دور تحتاج أمي؟'), /منخفض|أرضي|نازل/));
    return rows;
  },
  // A summary stuck days ago, as on the live test line: 90 messages, the summary holds the first 10, the budget came in message 21.
  async stuck() {
    const c = await newChat(); const rows = [];
    const start = Date.now() - 4 * 86_400_000;
    const filler = [['عندكم مواقف؟', 'نعم، مواقف سيارات تحت الأرض.'], ['وش الخدمات؟', 'نادي رياضي ومسبح مشترك.'], ['طيب', 'تحت أمرك.'], ['متى التسليم؟', 'التسليم الربع الثاني 2028.'], ['فيه بلكونة؟', 'نعم، فيها بلكونة.']];
    const fixed = { 0: ['السلام عليكم، أبي شقة في جدة', 'وعليكم السلام، حياك الله.'], 10: ['ميزانيتي 1,250,000 ريال كاش وما أقدر أزيد عليها', 'تمام، سجلت ميزانيتك.'], 11: ['ولا تتصلون علي، واتساب فقط', 'أبشر، واتساب فقط.'], 12: ['كم سعر MB-1004؟', 'الشقة MB-1004 غرفتين، 121 م²، السعر 1,240,000 ريال.'] };
    for (let i = 0; i < 45; i++) for (const [k, role] of [[0, 'customer'], [1, 'agent']]) await say(c, role, (fixed[i] ?? filler[i % filler.length])[k], new Date(start + (i * 2 + k) * 60_000));
    await q('insert into app_wa_agent_conversations(session,chat_wid,client_id,memory) values($1,$2,$3,$4)', [LINE, c.wid, c.client, JSON.stringify({ asked: [], sent_projects: [], summary: { summary: 'عميل يبحث عن شقة في جدة، سأل عن المواقف والخدمات والتسليم.', facts: { budget: null, wishes: ['شقة في جدة'], projects_discussed: ['مرسى البحر'] }, covered_until: new Date(start + 9 * 60_000).toISOString() } })]);
    for (const t of ['صباح الخير، رجعت لكم', 'وش مساحة MB-0805؟']) rows.push(await turn(c, t));
    for (const [t, re] of ASK) rows.push(check(await turn(c, t), re));
    return rows;
  },
};

const report = { tag, code: CODE, at: new Date().toISOString(), runs: {} };
try {
  for (const [name, run] of Object.entries(RUNS)) {
    if (only.length && !only.includes(name)) continue;
    console.log(name);
    const rows = await run(); report.runs[name] = rows;
    const asked = rows.filter((r) => 'right' in r);
    const long = rows.filter((r) => r.saved && r.agent.calls);
    console.log(`  => remembered ${asked.filter((r) => r.right).length}/${asked.length}; first call ${Math.round(long.reduce((a, r) => a + r.agent.first_input, 0) / Math.max(1, long.length))} input tokens on turns with a summary`);
    for (const r of asked) console.log(`     ${r.right ? 'ok ' : 'NO '} ${r.customer} -> ${r.reply.replace(/\n/g, ' ')}`);
  }
} finally {
  report.usd = spent;
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, `${tag}.json`), JSON.stringify(report, null, 1));
  console.log(`spent $${spent.toFixed(4)} -> ${join(OUT, `${tag}.json`)}`);
  await server.close(); await db.close();
}
