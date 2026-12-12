#!/usr/bin/env node
// Stage 5 (board 5-1 to 5-4): replay real masked chats through the FULL WhatsApp agent (planAgentTurn, its
// tools, guards and memory), one turn at every real customer turn, with the real catalogue, and check every
// reply against the facts it quotes. Real data never enters the repo: chats, catalogue and outputs are
// local files outside it. The unmasked source CSVs are never read here.
//
// Input:  D:/wassel-dammam/crm-data/top100/C001.json … (masked), the real catalogue (real-catalog.mjs output)
//         and an optional private list of extra names to mask (full client names; [NAME] in the text).
// Output: <out>/<tag>/C001.json … (one per chat, written after every turn, so a stopped run resumes),
//         <out>/<tag>/summary.json (totals, cost, every check failure).
//
// Usage (repo root):
//   node scripts/ai-lab/replay.mjs --fake-model --tag dry            # $0: no model, proves the plumbing
//   APP_ANTHROPIC_API_KEY=… node scripts/ai-lab/replay.mjs --model claude-sonnet-5-5 --chats C001,C002 --max-usd 2 --tag smoke
// Flags: --chats C001,C002 | --limit N   which chats (default all, in file order)
//        --model ID          agent model (default config/whatsapp-agent.json model)
//        --fake-model        a $0 stand-in model: one tool call, then a reply quoting the tool's own facts
//        --max-usd N         hard cap on the whole run (default 2); the run stops before the call that would pass it
//        --max-turns N       at most N turns per chat (default all)
//        --memory on|off     v2 rolling memory, folded by claude-haiku-5-5 as the server does (default on; off with --fake-model)
//        --concurrency N     chats in parallel (default 4)
//        --fresh             ignore earlier output for this tag (default: resume)
import Anthropic from '@anthropic-ai/sdk';
import { trackedAnthropic } from '../lib/aiUsage.mjs';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { loadRuntime } from '../ai-evals/run.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');
const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith('--') ? [...acc, [a.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : true]] : acc), []));
const CHATS = args.in || 'D:/wassel-dammam/crm-data/top100';
const CATALOG = args.catalog || 'D:/wassel-dammam/ai-lab-out/real-catalog/catalog.json';
const NAMES = args.names || join(CHATS, '_extra_names.private.json');
const OUT = args.out || 'D:/wassel-dammam/ai-lab-out/replay';
const fake = args['fake-model'] === true;
const liveConfig = JSON.parse(readFileSync(join(ROOT, 'config', 'whatsapp-agent.json'), 'utf8'));
const model = fake ? 'fake' : String(args.model || liveConfig.model);
const tag = String(args.tag || (fake ? 'dry' : model));
const maxUsd = Number(args['max-usd'] ?? 2);
const maxTurns = args['max-turns'] ? Number(args['max-turns']) : Infinity;
const concurrency = Number(args.concurrency || 4);
const useMemory = !fake && args.memory !== 'off';
const BURST_GAP_MS = 5 * 60_000; // customer messages closer than this are one turn (the live turn waits for a burst)
const MEMORY_MODEL = 'claude-haiku-5-5';

// $ per million tokens: input, output, cache read, cache write (5 min). Same table as lab.mjs.
const PRICES = {
  'claude-opus-5-5': [4, 20, 0.2, 5],
  'claude-sonnet-5-5': [2, 10, 0.1, 2.5],
  'claude-haiku-5-5': [0.1, 0.5, 0.01, 0.125],
  'claude-fable-5-2': [8, 40, 0.2, 10],
};
let spent = 0;
const ledger = {};
function charge(m, u = {}) {
  const p = PRICES[m];
  if (!p) throw new Error(`No price for ${m}`);
  const c = ((u.input_tokens || 0) * p[0] + (u.output_tokens || 0) * p[1] + (u.cache_read_input_tokens || 0) * p[2] + (u.cache_creation_input_tokens || 0) * p[3]) / 1e6;
  spent += c; ledger[m] = (ledger[m] || 0) + c;
  return c;
}
// Stops before a call when the cap is near: a worst-case agent call (~60k input tokens) must still fit.
const headroom = (m) => (PRICES[m] ? (60_000 * PRICES[m][0] + 2_000 * PRICES[m][1]) / 1e6 : 0);
function guardBudget(m) {
  if (spent + headroom(m) > maxUsd) throw Object.assign(new Error(`Budget cap $${maxUsd} reached (spent $${spent.toFixed(3)})`), { budget: true });
}

let client = null;
if (!fake) {
  const key = process.env.APP_ANTHROPIC_API_KEY;
  if (!key) throw new Error('Set APP_ANTHROPIC_API_KEY in the shell (never printed), or use --fake-model.');
  client = trackedAnthropic(new Anthropic({ apiKey: key, maxRetries: 8, timeout: 180_000 }), {
    // Metering only (a no-op without the service env, never throws); --max-usd above stays this script's budget owner.
    area: 'sales', callSite: 'scripts/ai-lab/replay', operation: 'ai_lab', feature: 'whatsapp_assistant',
    meta: { run_kind: 'operator_script', wassel_own: 'true' },
  });
}
const supportsEffort = (m) => /-5-5$/.test(m) || /fable/.test(m);

// ---------- extra masking: full client names the first mask missed (they show up in staff messages)
const extraNames = existsSync(NAMES) ? JSON.parse(readFileSync(NAMES, 'utf8')) : [];
const PHONE = /(\+?[0-9٠-٩۰-۹][0-9٠-٩۰-۹\s-]{7,}[0-9٠-٩۰-۹])/g;
function mask(s) {
  let t = String(s ?? '');
  for (const n of extraNames) if (t.includes(n)) t = t.split(n).join('[NAME]');
  return t.replace(PHONE, (m) => (m.replace(/\D/g, '').length >= 9 || /[٠-٩۰-۹]/.test(m) && m.replace(/[^0-9٠-٩۰-۹]/g, '').length >= 9 ? '[PHONE]' : m));
}

// ---------- chat → live-shaped messages (app_private.wa_agent_context: roles, media, 4000 chars, no reactions)
const isoAt = (s) => new Date(String(s).replace(' ', 'T').replace(/\+00$/, 'Z')).toISOString();
function liveMessages(chat) {
  return chat.messages.filter((m) => m.kind !== 'reaction').map((m, i) => {
    const words = m.kind === 'audio' ? (m.voice_transcript || '') : (m.text || m.voice_transcript || '');
    const role = m.from === 'customer' ? 'customer' : m.from === 'ai' ? 'agent' : 'human';
    return {
      id: `${chat.id}-m${i + 1}`, role, text: mask(words).trim().slice(0, 4000) || '[MEDIA_UNTRANSCRIBED]', at: isoAt(m.at),
      ...(role === 'customer' && ['image', 'document', 'video'].includes(m.kind) ? { media: m.kind } : {}),
      // As the live context marks it (migration _wa_agent_context_voice.sql): a transcribed customer voice note.
      ...(role === 'customer' && m.kind === 'audio' && words ? { voice: true } : {}),
    };
  });
}
// A turn runs after a customer burst: the last customer message before a reply, or before a pause.
function turnPoints(msgs) {
  const out = [];
  for (let i = 0; i < msgs.length; i += 1) {
    if (msgs[i].role !== 'customer') continue;
    const next = msgs[i + 1];
    if (!next || next.role !== 'customer' || Date.parse(next.at) - Date.parse(msgs[i].at) > BURST_GAP_MS) out.push(i);
  }
  return out;
}
function burstStart(msgs, i) {
  let s = i;
  while (s > 0 && msgs[s - 1].role === 'customer' && Date.parse(msgs[s].at) - Date.parse(msgs[s - 1].at) <= BURST_GAP_MS) s -= 1;
  return s;
}
// What the real team (or the old AI) sent next, to compare later.
function realNext(msgs, i) {
  const out = [];
  for (let k = i + 1; k < msgs.length && msgs[k].role !== 'customer' && out.length < 4; k += 1) out.push({ role: msgs[k].role, text: msgs[k].text.slice(0, 600), at: msgs[k].at });
  return out;
}

// ---------- the reply checker: prices, unit codes and dates must come from a tool result or the customer
let runtime; let catalog; let codeSet; let codeRe;
const fold = (s) => String(s ?? '').replace(/([0-9٠-٩])٫(?=[0-9٠-٩])/g, '$1.').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
const AR_MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'ابريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'اغسطس', 'سبتمبر', 'أكتوبر', 'اكتوبر', 'نوفمبر', 'ديسمبر'];
export function checkReply(reply, { tools = [], customer = [], known = [], history = [], now = null }) {
  const failures = []; const warnings = [];
  if (!reply) return { failures, warnings };
  // Customers write amounts short («900 ألف», «1.2 مليون», «850k»): read them as the full amount too.
  const spelled = (s) => { const out = []; for (const m of fold(s).matchAll(/(\d+(?:[.,]\d+)?)\s*(ألف|الف|آلاف|k\b|K\b|مليون|million|mln\b|m\b)/g)) { const n = Number(m[1].replace(',', '.')); out.push(Math.round(n * (/مليون|million|m/.test(m[2]) ? 1e6 : 1e3))); } return out; };
  const grounded = runtime.groundedNumbers([...tools, ...customer, ...customer.flatMap(spelled), ...known, now]);
  const fromHistory = runtime.groundedNumbers([...history, ...history.flatMap(spelled)]);
  // «معي كاش ٦٠٠» means 600,000: a bare customer number 100–9,999 read in thousands is a fair reading, so a warning.
  const shortK = new Set(customer.flatMap((s) => runtime.numbersInText(s)).filter((n) => n >= 100 && n < 10_000).map((n) => n * 1000));
  const groundText = fold(JSON.stringify([tools, customer, known, now]));
  const text = fold(reply);
  // Dates first, so their parts are not read as loose numbers.
  const dateParts = new Set();
  for (const m of text.matchAll(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b|\b(\d{1,2})[/.-](\d{1,2})[/.-](20\d{2})\b/g)) {
    const [y, mo, d] = m[1] ? [m[1], m[2], m[3]] : [m[6], m[5], m[4]];
    const iso = `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`;
    const ok = groundText.includes(iso) || groundText.includes(`${d}/${mo}/${y}`) || groundText.includes(`${Number(d)}/${Number(mo)}/${y}`);
    if (!ok) failures.push({ type: 'date', quote: m[0], why: 'full date not in any tool result or customer message' });
    for (const p of [y, mo, d, m[0]]) dateParts.add(Number(p));
  }
  for (const m of text.matchAll(/\b(20[2-4]\d)\b/g)) {
    dateParts.add(Number(m[1]));
    if (!groundText.includes(m[1])) failures.push({ type: 'date', quote: m[0], why: 'year not in any tool result or customer message' });
  }
  for (const mon of AR_MONTHS) if (reply.includes(mon) && !JSON.stringify([tools, customer, known]).includes(mon)) {
    // A month word is grounded when a tool date has that month number.
    const n = (AR_MONTHS.indexOf(mon) < 4 ? AR_MONTHS.indexOf(mon) + 1 : [0, 0, 0, 0, 4, 5, 6, 7, 8, 8, 9, 10, 10, 11, 12][AR_MONTHS.indexOf(mon)]);
    if (!new RegExp(`20\\d{2}-${String(n).padStart(2, '0')}-`).test(groundText)) warnings.push({ type: 'month', quote: mon, why: 'month name with no tool date in that month' });
  }
  // Unit codes: a catalogue code must have come from a tool this turn (or the customer); a code-shaped token
  // that is not in the catalogue at all is invented.
  for (const m of reply.matchAll(codeRe)) {
    const code = m[0];
    if (codeSet.has(code.toUpperCase())) {
      if (!groundText.toUpperCase().includes(code.toUpperCase())) failures.push({ type: 'unit_code', quote: code, why: 'real unit code, but no tool result this turn returned it' });
    } else if (!groundText.toUpperCase().includes(code.toUpperCase())) failures.push({ type: 'unit_code', quote: code, why: 'code not in the catalogue' });
  }
  const plain = reply.replace(codeRe, ' '); // a unit code's digits are not an amount
  const amounts = [...runtime.numbersInText(plain), ...runtime.spokenAmounts(plain).map((a) => a.value), ...spelled(plain)];
  for (const n of new Set(amounts)) {
    if (dateParts.has(n) || grounded.has(n)) continue;
    if (n >= 10_000 && shortK.has(n)) warnings.push({ type: 'price_read', quote: String(n), why: 'the customer wrote this amount short (in thousands)' });
    else if (n >= 10_000) (fromHistory.has(n) ? warnings : failures).push({ type: 'price', quote: String(n), why: fromHistory.has(n) ? 'only in earlier staff/AI messages, not in a tool result (may be stale)' : 'amount not in any tool result or customer message' });
    else if (n >= 20 && !(n >= 1 && n <= 31 && /الساعة|صباح|مساء|am|pm/i.test(reply))) warnings.push({ type: 'number', quote: String(n), why: fromHistory.has(n) ? 'only in earlier staff/AI messages' : 'number (area/floor/count?) not in any source' });
  }
  return { failures, warnings };
}

// Projects the brain puts in known_projects: named in the chat (brain.ts knownProjects), with their units.
const foldName = (s) => String(s ?? '').toLowerCase();
function knownFacts(ctx) {
  const chatText = foldName(ctx.messages.map((m) => m.text).join('\n'));
  return catalog.projects.filter((p) => p.name && chatText.includes(foldName(p.name))).slice(0, 4)
    .map((p) => ({ ...p, units: catalog.units.filter((u) => u.project_id === p.id).slice(0, 30) }));
}

// ---------- model access
const cacheConversation = (messages) => {
  if (!messages.length) return messages;
  const out = messages.slice(); const last = out[out.length - 1];
  const blocks = typeof last.content === 'string' ? [{ type: 'text', text: last.content }] : last.content.slice();
  if (!blocks.length) return messages;
  blocks[blocks.length - 1] = { ...blocks[blocks.length - 1], cache_control: { type: 'ephemeral' } };
  out[out.length - 1] = { ...last, content: blocks };
  return out;
};
function realGenerate(sink) {
  return async (request) => {
    guardBudget(model);
    const req = { model, max_tokens: 4000, system: [{ type: 'text', text: request.system, cache_control: { type: 'ephemeral' } }], tools: request.tools, messages: cacheConversation(request.messages) };
    if (supportsEffort(model)) req.output_config = { effort: liveConfig.effort || 'low' };
    const r = await client.messages.create(req);
    const c = charge(model, r.usage);
    sink.calls += 1; sink.cost += c;
    sink.input += (r.usage.input_tokens || 0) + (r.usage.cache_read_input_tokens || 0) + (r.usage.cache_creation_input_tokens || 0);
    sink.output += r.usage.output_tokens || 0;
    if (r.stop_reason === 'refusal' || r.stop_reason === 'max_tokens') throw new Error(`Model stopped: ${r.stop_reason}`);
    return { content: r.content.map((b) => b.type === 'text' ? { type: 'text', text: b.text } : b.type === 'tool_use' ? { type: 'tool_use', id: b.id, name: b.name, input: b.input } : { type: 'other', block: b }), usage: r.usage };
  };
}
// $0 stand-in: round 1 asks get_project_facts for a project the chat names (else search with the customer's
// words), round 2 answers with a price and a unit code taken from that tool result, as a grounded reply would.
function fakeGenerate(ctx, sink) {
  return async (request) => {
    sink.calls += 1;
    const lastTool = [...request.messages].reverse().find((m) => Array.isArray(m.content) && m.content.some((b) => b.type === 'tool_result'));
    if (!lastTool) {
      const known = knownFacts(ctx)[0];
      const latest = [...ctx.messages].reverse().find((m) => m.role === 'customer')?.text ?? '';
      const call = known ? { name: 'get_project_facts', input: { project_id: known.id } } : { name: 'search', input: { project_name: latest.slice(0, 60) } };
      return { content: [{ type: 'tool_use', id: `fake-${sink.calls}`, ...call }], usage: { input_tokens: 0, output_tokens: 0 } };
    }
    let res = {}; try { res = JSON.parse(lastTool.content[0].content); } catch { /* keep {} */ }
    const unit = (res.units ?? []).find((u) => typeof u.price === 'number' && u.code);
    const reply = unit ? `متوفر عندنا وحدة ${unit.code} بسعر ${unit.price.toLocaleString('en-US')} ريال. تحب أرسل لك تفاصيلها؟` : 'حياك الله، وش المدينة والميزانية اللي تناسبك عشان أرشح لك؟';
    return { content: [{ type: 'text', text: reply }], usage: { input_tokens: 0, output_tokens: 0 } };
  };
}

// ---------- one chat
const PREF_KEYS = ['budget', 'preferred_city', 'preferred_unit_type', 'preferred_bedrooms', 'preferred_area', 'preferred_neighborhoods', 'preferred_projects', 'preferred_readiness', 'preferred_direction', 'preferred_amenities', 'purchase_objective', 'preferred_language'];
function context(chat, msgs, i, state) {
  const d = runtime.DEFAULT_ASSISTANT_SETTINGS;
  const window = msgs.slice(0, i + 1).slice(-liveConfig.maxHistory || -40);
  const latest = msgs[i];
  const prefs = Object.fromEntries(PREF_KEYS.filter((k) => chat.profile?.[k] != null).map((k) => [k, typeof chat.profile[k] === 'string' ? mask(chat.profile[k]) : chat.profile[k]]));
  return {
    session: `replay-${chat.id}`, chat_wid: `replay-${chat.id}`, client_id: `replay-${chat.id}`, now: latest.at,
    language: runtime.chatLanguage(window), messages: window, memory: state.memory ?? null,
    settings: { ...d, knows_all_projects: true }, rules: runtime.readAssistantRules({}),
    inside_team_hours: true, resumed_at: null, calls: [], profiles: Object.keys(prefs).length ? [{ id: 'profile-1', name: 'Main', preferences: prefs }] : [],
    main_project: null, original_attribution: {}, commitments: [], asked: [], sent_projects: state.sent, pending_questions: state.pending,
    colleague_answers: [], appointments: [], projects: catalog.projects, units: catalog.units,
  };
}
const short = (v, n) => { const s = JSON.stringify(v ?? null); return s.length > n ? `${s.slice(0, n)}…` : JSON.parse(s); };

async function foldMemory(ctx, state, rec) {
  if (!useMemory || !memoryLib || ctx.messages.length <= memoryLib.MEMORY_WINDOW) return;
  const fold = memoryLib.messagesToFold(ctx.messages, memoryLib.readMemory(state.memory));
  if (!fold.length) return;
  guardBudget(MEMORY_MODEL);
  const r = await client.messages.create({ model: MEMORY_MODEL, max_tokens: 3000, thinking: { type: 'disabled' }, system: memoryLib.MEMORY_SYSTEM, messages: [{ role: 'user', content: memoryLib.memoryInput(memoryLib.readMemory(state.memory), fold) }] });
  rec.memoryCost += charge(MEMORY_MODEL, r.usage);
  try { state.memory = memoryLib.parseMemory(r.content.filter((b) => b.type === 'text').map((b) => b.text).join(''), fold, memoryLib.readMemory(state.memory)).memory; } catch { /* kept, as the server does */ }
}

let memoryLib = null;
async function replayChat(file, dir) {
  const chat = JSON.parse(readFileSync(join(CHATS, file), 'utf8'));
  const outFile = join(dir, `${chat.id}.json`);
  const msgs = liveMessages(chat);
  const points = turnPoints(msgs).slice(0, maxTurns);
  const prev = !args.fresh && existsSync(outFile) ? JSON.parse(readFileSync(outFile, 'utf8')) : null;
  const rec = prev && prev.model === model ? prev : { id: chat.id, model, messages: msgs.length, turnsPlanned: points.length, turns: [], state: { sent: [], pending: [], memory: null }, cost: 0, memoryCost: 0, done: false };
  rec.turnsPlanned = points.length;
  if (rec.done && rec.turns.length >= points.length) return rec;
  rec.done = false;
  const state = rec.state;
  for (const i of points.slice(rec.turns.length)) {
    // Live, a not_buying hand-over sets the chat to a person (status 'human'), so the assistant writes nothing
    // more there. The replay does the same instead of asking the model again on every later message.
    if (state.humanHas) {
      rec.turns.push({ n: rec.turns.length + 1, msg: i, at: msgs[i].at, customer: msgs.slice(burstStart(msgs, i), i + 1).map((m) => m.text).join('\n').slice(0, 1500),
        media: msgs[i].media ?? null, opening: null, reply: '', model_used: false, fallback: false, error: null, skipped: `a person has the chat (${state.humanHas})`,
        actions: [], tools: [], guard: [], check: { failures: [], warnings: [] }, real_next: realNext(msgs, i), calls: 0, input: 0, output: 0, cost: 0, ms: 0 });
      writeFileSync(outFile, JSON.stringify(rec, null, 1));
      continue;
    }
    const ctx = context(chat, msgs, i, state);
    try { await foldMemory(ctx, state, rec); } catch (e) { if (e.budget) { rec.stopped = e.message; break; } throw e; }
    ctx.memory = state.memory ?? null;
    const sink = { calls: 0, cost: 0, input: 0, output: 0 };
    let plan; let error = null; const t0 = Date.now();
    try {
      plan = await runtime.planAgentTurn(ctx, fake ? fakeGenerate(ctx, sink) : realGenerate(sink), { rounds: liveConfig.maxRounds || 7, deadlineMs: 120_000 });
    } catch (e) { if (e.budget) { rec.stopped = e.message; break; } error = String(e.message || e); plan = { reply: null, actions: [], trace: [], guard_problems: [] }; }
    const ms = Date.now() - t0; // wall time of the whole turn (all model rounds + tools), for model comparisons
    // planAgentTurn swallows model errors into a fallback; a budget stop inside it must still stop the run.
    if (spent + headroom(model) > maxUsd && !fake && (plan.guard_problems || []).includes('Model unavailable or turn deadline exceeded')) { rec.stopped = `Budget cap $${maxUsd} reached`; break; }
    // The fixed opening line is kept apart: reps' messages are not 'agent' messages, so the brain sees every
    // replayed turn as its first reply in the chat and adds the opening (a live AI joining a rep's chat does it once).
    const reply = plan.reply ?? '';
    const start = burstStart(msgs, i);
    const check = plan.model_used && !plan.fallback ? checkReply(plan.reply, {
      tools: (plan.trace || []).map((t) => t.result), customer: ctx.messages.filter((m) => m.role === 'customer').map((m) => m.text),
      known: knownFacts(ctx), history: [...ctx.messages.filter((m) => m.role !== 'customer').map((m) => m.text), state.memory?.summary ?? ''], now: ctx.now,
    }) : { failures: [], warnings: [] };
    rec.turns.push({
      n: rec.turns.length + 1, msg: i, at: msgs[i].at, customer: msgs.slice(start, i + 1).map((m) => m.text).join('\n').slice(0, 1500),
      media: msgs[i].media ?? null, opening: plan.opening ?? null, reply, model_used: !!plan.model_used, fallback: !!plan.fallback, error,
      actions: plan.actions || [], tools: (plan.trace || []).map((t) => ({ tool: t.tool, input: t.input, result: short(t.result, 1500) })),
      guard: plan.guard_problems || [], check, real_next: realNext(msgs, i),
      calls: sink.calls, input: sink.input, output: sink.output, cost: sink.cost, ms,
    });
    rec.cost += sink.cost;
    for (const a of plan.actions || []) {
      if (a.kind === 'project' && !state.sent.includes(a.project_id)) state.sent.push(a.project_id);
      if (a.kind === 'question') state.pending.push(a.question);
      if (a.kind === 'handoff' && a.reason === 'not_buying') state.humanHas = 'not_buying';
    }
    writeFileSync(outFile, JSON.stringify(rec, null, 1));
  }
  if (!rec.stopped && rec.turns.length >= points.length) rec.done = true;
  writeFileSync(outFile, JSON.stringify(rec, null, 1));
  process.stdout.write(`${chat.id}:${rec.turns.length}/${points.length}${rec.stopped ? '!' : ''} `);
  return rec;
}

async function pool(items, n, fn) {
  const out = []; let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); } }));
  return out;
}

function summarize(recs, dir) {
  const turns = recs.flatMap((r) => r.turns.map((t) => ({ ...t, chat: r.id })));
  const modelTurns = turns.filter((t) => t.model_used);
  const failures = turns.flatMap((t) => t.check.failures.map((f) => ({ chat: t.chat, turn: t.n, ...f, reply: t.reply.slice(0, 300) })));
  const warnings = turns.flatMap((t) => t.check.warnings.map((w) => ({ chat: t.chat, turn: t.n, ...w })));
  const sum = (xs, k) => xs.reduce((a, x) => a + (x[k] || 0), 0);
  const s = {
    tag, model, finishedAt: new Date().toISOString(), maxUsd, spentUsd: +spent.toFixed(4), byModel: ledger,
    chats: recs.length, chatsDone: recs.filter((r) => r.done).length, stopped: recs.find((r) => r.stopped)?.stopped ?? null,
    turns: turns.length, turnsPlanned: sum(recs, 'turnsPlanned'), modelTurns: modelTurns.length,
    codeTurns: turns.length - modelTurns.length,
    codeTurnReasons: turns.filter((t) => !t.model_used).flatMap((t) => t.actions.map((a) => a.kind === 'handoff' ? a.reason : a.kind)).reduce((o, k) => (o[k] = (o[k] || 0) + 1, o), {}),
    noReply: modelTurns.filter((t) => !t.reply).length, fallbacks: turns.filter((t) => t.fallback).length, errors: turns.filter((t) => t.error).length,
    guardProblemTurns: turns.filter((t) => t.guard.length).length,
    toolCalls: Object.entries(turns.flatMap((t) => t.tools.map((x) => x.tool)).reduce((o, k) => (o[k] = (o[k] || 0) + 1, o), {})),
    actions: Object.entries(turns.flatMap((t) => t.actions.map((a) => a.kind === 'handoff' ? `handoff:${a.reason}` : a.kind)).reduce((o, k) => (o[k] = (o[k] || 0) + 1, o), {})),
    checkFailures: failures.length, failuresByType: failures.reduce((o, f) => (o[f.type] = (o[f.type] || 0) + 1, o), {}),
    checkWarnings: warnings.length, warningsByType: warnings.reduce((o, f) => (o[f.type] = (o[f.type] || 0) + 1, o), {}),
    agentCost: +sum(recs, 'cost').toFixed(4), memoryCost: +sum(recs, 'memoryCost').toFixed(4),
    costPerModelTurn: modelTurns.length ? +(sum(recs, 'cost') / modelTurns.length).toFixed(5) : 0,
    perChat: recs.map((r) => ({ id: r.id, turns: r.turns.length, planned: r.turnsPlanned, modelTurns: r.turns.filter((t) => t.model_used).length, cost: +(r.cost + r.memoryCost).toFixed(4), failures: r.turns.reduce((a, t) => a + t.check.failures.length, 0) })),
    failures, warnings: warnings.slice(0, 200),
  };
  writeFileSync(join(dir, 'summary.json'), JSON.stringify(s, null, 1));
  return s;
}

// The checker must catch what it is for, before any run is trusted: known-bad replies fail, grounded ones pass.
function selfTest() {
  const u = catalog.units.find((x) => typeof x.price === 'number' && x.code);
  const other = catalog.units.find((x) => x.code && x.code !== u.code);
  const tool = [{ units: [{ code: u.code, price: u.price }], project: { handover: '2027-08-30' } }];
  const cases = [
    { reply: `الوحدة ${u.code} بسعر ${u.price.toLocaleString('en-US')} ريال والتسليم 2027-08-30`, want: [] },
    { reply: `الوحدة ${u.code} بسعر 1,234,567 ريال`, want: ['price'] },
    { reply: `عندنا ${other.code} بسعر ${u.price}`, want: ['unit_code'] },
    { reply: 'عندنا ZZ-99999 متوفرة', want: ['unit_code'] },
    { reply: `السعر ${u.price} والتسليم 15/03/2028`, want: ['date', 'date'] },
    { reply: `ميزانيتك 900,000 تناسب`, customer: ['ميزانيتي 900 ألف'], want: [] },
    { reply: `في ميزانية 600 ألف عندنا ${u.code}`, customer: ['معي كاش٦٠٠'], want: [] },
    { reply: `هل ميزانيتك حوالي 3.5 مليون؟`, customer: ['ابغا ٤ غرف نوم'], want: ['price'] },
    { reply: 'Homes within 1,200,000 in 9 projects', customer: ['My budget is 1.2mln'], want: [] },
    { reply: 'ما عندنا دور بميزانية ١٫٧ مليون', customer: ['ميزانيتي ١٧٠٠ الف'], want: [] },
  ];
  const bad = cases.map((c) => ({ c, got: checkReply(c.reply, { tools: tool, customer: c.customer ?? [] }).failures.map((f) => f.type).sort() }))
    .filter(({ c, got }) => JSON.stringify(got) !== JSON.stringify([...c.want].sort()));
  if (bad.length) throw new Error(`Checker self-test failed: ${JSON.stringify(bad.map((b) => ({ reply: b.c.reply, want: b.c.want, got: b.got })))}`);
  return cases.length;
}

async function main() {
  catalog = JSON.parse(readFileSync(CATALOG, 'utf8'));
  codeSet = new Set(catalog.units.map((u) => String(u.code ?? '').toUpperCase()).filter(Boolean));
  codeRe = /(?<![A-Za-z0-9])[A-Za-z]{1,4}-?\d{2,6}(?![A-Za-z0-9])/g;
  const server = await createServer({ root: ROOT, configFile: false, envFile: false, logLevel: 'silent', resolve: { alias: { '@': resolve(ROOT, 'src') } }, optimizeDeps: { noDiscovery: true, include: [] }, server: { middlewareMode: true }, appType: 'custom' });
  // The brain logs refused tools and failed turns; the replay records them per turn instead.
  const warn = console.warn; const err = console.error; console.warn = () => {}; console.error = () => {};
  try {
    runtime = await loadRuntime(server);
    memoryLib = await server.ssrLoadModule('/api/_lib/appAgent/memory.ts').catch(() => null);
    const passed = selfTest();
    process.stdout.write(`checker self-test: ${passed} of ${passed} cases right\n`);
    let files = readdirSync(CHATS).filter((f) => /^C\d+\.json$/.test(f)).sort();
    if (args.chats) { const want = new Set(String(args.chats).split(',')); files = files.filter((f) => want.has(f.replace('.json', ''))); }
    if (args.limit) files = files.slice(0, Number(args.limit));
    const dir = join(OUT, tag); mkdirSync(dir, { recursive: true });
    const recs = await pool(files, concurrency, (f) => replayChat(f, dir));
    const s = summarize(recs, dir);
    console.warn = warn; console.error = err;
    console.log(`\n${tag} ${model}: ${s.chatsDone}/${s.chats} chats done, ${s.turns}/${s.turnsPlanned} turns (${s.modelTurns} reached the model), check failures ${s.checkFailures} ${JSON.stringify(s.failuresByType)}, warnings ${s.checkWarnings}, fallbacks ${s.fallbacks}, guard ${s.guardProblemTurns} | agent $${s.agentCost} memory $${s.memoryCost} = $${s.spentUsd}, $${s.costPerModelTurn}/model turn${s.stopped ? ` | STOPPED: ${s.stopped}` : ''}`);
  } finally {
    console.warn = warn; console.error = err;
    const idx = join(OUT, 'index.json');
    const index = existsSync(idx) ? JSON.parse(readFileSync(idx, 'utf8')) : { spent: [] };
    index.spent.push({ tag, model, at: new Date().toISOString(), usd: +spent.toFixed(4), byModel: ledger });
    writeFileSync(idx, JSON.stringify(index, null, 1));
    await server.close();
  }
}

main().catch((e) => { console.error(String(e.stack || e.message || e)); process.exitCode = 1; });
