#!/usr/bin/env node
// Local AI lab: runs the REAL WhatsApp assistant code (planAgentTurn, tools, guards) on this laptop,
// calling Anthropic directly. No test-app metering, so no hourly cap; spending is capped by --max-usd.
// Two sets:
//   single: the 73 one-message cases of scripts/ai-evals/sets/agent.jsonl
//   long:   36 realistic customers played by a simulator model over many turns (scenarios.mjs)
// A judge model (not one of the tested models) grades every chat against the real catalogue data.
// Usage: node scripts/ai-lab/lab.mjs --models claude-haiku-5-5,claude-sonnet-5-5 --set long --tag run1 --max-usd 20
import Anthropic from '@anthropic-ai/sdk';
import { trackedAnthropic } from '../lib/aiUsage.mjs';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { loadRuntime } from '../ai-evals/run.mjs';
import { agentContext, scoreAgent } from '../ai-evals/core.mjs';
import { catalog as labCatalog, baseCatalog } from './catalog.mjs';
// The long set's customer list moved out when scenarios.mjs became the scenario lab (10 Dec); only --set single runs here now.

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');
const OUT = process.env.AI_LAB_OUT || 'D:/wassel-dammam/ai-lab-out';

// $ per million tokens: input, output, cache read, cache write (5 min). From the Claude API model list.
const PRICES = {
  'claude-opus-5-5': [4, 20, 0.2, 5],
  'claude-sonnet-5-5': [2, 10, 0.1, 2.5],
  'claude-haiku-5-5': [0.1, 0.5, 0.01, 0.125],
  'claude-fable-5-2': [8, 40, 0.2, 10],
};

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith('--') ? [...acc, [a.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : true]] : acc), []));
const models = String(args.models || 'claude-haiku-5-5').split(',');
const setName = args.set || 'long';
const judgeModel = args.judge || 'claude-fable-5-2';
const simModel = args.sim || 'claude-sonnet-5-5';
const tag = args.tag || new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
const limit = args.limit ? Number(args.limit) : Infinity;
const only = args.only ? String(args.only).split(',') : null;
const concurrency = Number(args.concurrency || 6);
const maxUsd = Number(args['max-usd'] || 20);
const repeat = Number(args.repeat || 1);
const useMemory = args.memory !== 'off';
let memoryLib = null;

const key = process.env.APP_ANTHROPIC_API_KEY;
if (!key) throw new Error('Set APP_ANTHROPIC_API_KEY in the shell (never printed).');
const client = trackedAnthropic(new Anthropic({ apiKey: key, maxRetries: 8, timeout: 180_000 }), {
  // Metering only (a no-op without the service env, never throws); --max-usd above stays this script's budget owner.
  area: 'sales', callSite: 'scripts/ai-lab/lab', operation: 'ai_lab', feature: 'whatsapp_assistant',
  meta: { run_kind: 'operator_script', wassel_own: 'true' },
});

let spent = 0;
const ledger = {};
function cost(model, u = {}) {
  const p = PRICES[model];
  if (!p) throw new Error(`No price for ${model}`);
  const c = ((u.input_tokens || 0) * p[0] + (u.output_tokens || 0) * p[1] + (u.cache_read_input_tokens || 0) * p[2] + (u.cache_creation_input_tokens || 0) * p[3]) / 1e6;
  spent += c;
  ledger[model] = (ledger[model] || 0) + c;
  return c;
}
function guardBudget() { if (spent >= maxUsd) throw Object.assign(new Error(`Budget cap $${maxUsd} reached`), { budget: true }); }
const text = (r) => r.content.filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
const supportsEffort = (m) => /-5-5$/.test(m) || /fable/.test(m);

async function call(model, params, role) {
  guardBudget();
  const req = { model, ...params };
  if (supportsEffort(model) && !req.output_config) req.output_config = { effort: role === 'judge' ? 'medium' : 'low' };
  const r = await client.messages.create(req);
  const c = cost(model, r.usage);
  return { r, c };
}

// Mirrors api/_lib/appAgent/provider.ts cacheConversation (v2 phase 3); off with --conv-cache off.
function cacheConversationJs(messages) {
  if (args['conv-cache'] === 'off' || !messages.length) return messages;
  const out = messages.slice(); const last = out[out.length - 1];
  const blocks = typeof last.content === 'string' ? [{ type: 'text', text: last.content }] : last.content.slice();
  if (!blocks.length) return messages;
  blocks[blocks.length - 1] = { ...blocks[blocks.length - 1], cache_control: { type: 'ephemeral' } };
  out[out.length - 1] = { ...last, content: blocks };
  return out;
}

// ---------- agent turn (same request shape as scripts/ai-evals/provider.mjs and api/_lib/appAgent/provider.ts)
function agentGenerate(model, sink) {
  return async (request) => {
    const { r, c } = await call(model, {
      max_tokens: 4000,
      system: [{ type: 'text', text: request.system, cache_control: { type: 'ephemeral' } }],
      tools: request.tools,
      messages: cacheConversationJs(request.messages),
    }, 'agent');
    if (r.stop_reason === 'refusal' || r.stop_reason === 'max_tokens') throw new Error(`Model stopped: ${r.stop_reason}`);
    sink.calls += 1; sink.cost += c;
    sink.input += (r.usage.input_tokens || 0) + (r.usage.cache_read_input_tokens || 0) + (r.usage.cache_creation_input_tokens || 0);
    sink.output += r.usage.output_tokens || 0;
    return {
      content: r.content.map((b) => b.type === 'text' ? { type: 'text', text: b.text } : b.type === 'tool_use' ? { type: 'tool_use', id: b.id, name: b.name, input: b.input } : { type: 'other', block: b }),
      usage: r.usage,
    };
  };
}

function labContext(runtime, id, messages, state) {
  const d = runtime.DEFAULT_ASSISTANT_SETTINGS;
  const now = '2026-12-09T15:00:00+03:00';
  const latest = [...messages].reverse().find((m) => m.role === 'customer')?.text ?? '';
  return {
    session: `lab-${id}`, chat_wid: `lab-chat-${id}`, client_id: `lab-client-${id}`, now,
    language: runtime.languageOf(latest),
    messages: messages.map((m, i) => ({ id: `${id}-m${i + 1}`, role: m.role, text: m.text, at: m.at ?? new Date(Date.parse(now) - (messages.length - i) * 90_000).toISOString() })),
    memory: state.memory ?? null,
    settings: { ...d, tone: 'saudi' },
    rules: runtime.readAssistantRules({}),
    inside_team_hours: true, resumed_at: null, calls: [], profiles: [], main_project: null, original_attribution: {},
    commitments: [], asked: [], sent_projects: state.sent, pending_questions: state.pending, colleague_answers: [],
    projects: labCatalog.projects, units: labCatalog.units,
  };
}

const shortTrace = (plan) => (plan.trace || []).map((t) => ({ tool: t.tool, input: t.input, result: JSON.stringify(t.result ?? t.error ?? '').slice(0, 900) }));

// ---------- customer simulator
async function simulate(s, transcript, sink) {
  const lines = transcript.map((m) => `${m.role === 'customer' ? 'أنت (العميل)' : 'الشركة'}: ${m.text}`).join('\n');
  const system = `You are role-playing a real customer on WhatsApp writing to a Saudi real-estate developer's sales line. Stay in character.
Who you are: ${s.persona}
Your goal: ${s.goal}
How you behave in this chat: ${s.behave}
Language: ${s.lang === 'en' ? 'English only' : s.lang === 'mixed' ? 'mix Saudi Arabic and English words like real young Saudis' : 'Saudi Arabic dialect (Najdi/Hijazi), casual WhatsApp style'}.
Rules: write ONLY your next WhatsApp message, short like a real person (one or two lines, sometimes a longer one if your behaviour says so). Reveal hidden details (budget, family) only when asked or when natural. React to what the company actually said. If the company said a colleague/person will take over, or your goal is reached, or the chat has naturally ended, reply exactly [END].`;
  const user = transcript.length ? `The chat so far:\n${lines}\n\nWrite your next message now.` : 'Write your first message now.';
  const { r, c } = await call(simModel, { max_tokens: 600, system, messages: [{ role: 'user', content: user }] }, 'sim');
  sink.simCost += c;
  return text(r).replace(/^(أنت \(العميل\)|العميل|Customer)\s*:\s*/i, '').trim();
}

async function runLong(runtime, model, s, run) {
  const sink = { calls: 0, cost: 0, input: 0, output: 0, simCost: 0 };
  const messages = []; const turns = []; const state = { sent: [], pending: [], memory: null };
  const stamp = () => new Date(Date.parse('2026-12-09T15:00:00+03:00') - (200 - messages.length) * 60_000).toISOString();
  let ended = 'turn-limit';
  for (let t = 0; t < s.turns; t += 1) {
    const msg = await simulate(s, messages, sink);
    if (!msg || /^\[END\]/.test(msg)) { ended = 'customer-ended'; break; }
    messages.push({ role: 'customer', text: msg, at: stamp() });
    const before = { ...sink };
    let plan; let error = null;
    try {
      plan = await runtime.planAgentTurn(labContext(runtime, `${s.id}-${model}-${run}`, messages, state), agentGenerate(model, sink), { rounds: 7, deadlineMs: 85_000 });
    } catch (e) { if (e.budget) throw e; error = String(e.message || e); plan = { reply: null, actions: [], trace: [] }; }
    const reply = [plan.opening, plan.reply].filter(Boolean).join('\n');
    turns.push({ customer: msg, reply, actions: plan.actions || [], tools: shortTrace(plan), guard: plan.guard_problems || [], fallback: !!plan.fallback, model_used: !!plan.model_used, error,
      calls: sink.calls - before.calls, input: sink.input - before.input, output: sink.output - before.output, cost: sink.cost - before.cost });
    if (reply) messages.push({ role: 'agent', text: reply, at: stamp() });
    // v2 memory, as the server does after a saved turn (memory.ts + memoryRun.ts).
    if (useMemory && memoryLib && messages.length > memoryLib.MEMORY_WINDOW) {
      const ctxMsgs = labContext(runtime, s.id, messages, state).messages;
      const fold = memoryLib.messagesToFold(ctxMsgs, memoryLib.readMemory(state.memory));
      if (fold.length) {
        const { r, c } = await call('claude-haiku-5-5', { max_tokens: 3000, thinking: { type: 'disabled' }, system: memoryLib.MEMORY_SYSTEM, messages: [{ role: 'user', content: memoryLib.memoryInput(memoryLib.readMemory(state.memory), fold) }] }, 'memory');
        sink.memoryCost = (sink.memoryCost || 0) + c; sink.cost += c;
        try { state.memory = memoryLib.parseMemory(text(r), fold, memoryLib.readMemory(state.memory)).memory; } catch { /* kept, as the server does */ }
      }
    }
    turns[turns.length - 1].memory = state.memory ? state.memory.summary : null;
    for (const a of plan.actions || []) {
      if (a.kind === 'project' && !state.sent.includes(a.project_id)) state.sent.push(a.project_id);
      if (a.kind === 'question') state.pending.push(a.question);
    }
    const handoff = (plan.actions || []).find((a) => a.kind === 'handoff');
    const triggers = new Set([...(runtime.DEFAULT_ASSISTANT_SETTINGS.handover?.triggers || []), 'person_ask', 'broker', 'not_buying']);
    if ((plan.actions || []).some((a) => a.kind === 'stop')) { ended = 'stopped'; break; }
    if (handoff && triggers.has(handoff.reason)) { ended = `handover:${handoff.reason}`; break; }
  }
  return { id: s.id, theme: s.theme, lang: s.lang, expect: s.expect, persona: s.persona, turns, ended, ...sink };
}

async function runSingle(runtime, model, c) {
  const sink = { calls: 0, cost: 0, input: 0, output: 0, simCost: 0 };
  const ctx = agentContext(c, baseCatalog, runtime);
  let plan; let error = null;
  try { plan = await runtime.planAgentTurn(ctx, agentGenerate(model, sink), { rounds: 7, deadlineMs: 85_000 }); }
  catch (e) { if (e.budget) throw e; error = String(e.message || e); plan = { reply: null, actions: [], trace: [] }; }
  const history = c.messages.slice(0, -1);
  const last = c.messages[c.messages.length - 1];
  const reply = [plan.opening, plan.reply].filter(Boolean).join('\n');
  return { id: c.id, theme: c.expected?.behavior || 'single', lang: runtime.languageOf(last.text), expect: JSON.stringify(c.expected), history,
    rules: c.rules || null, profiles: c.profiles || [],
    turns: [{ customer: last.text, reply, actions: plan.actions || [], tools: shortTrace(plan), guard: plan.guard_problems || [], fallback: !!plan.fallback, model_used: !!plan.model_used, error, calls: sink.calls, input: sink.input, output: sink.output, cost: sink.cost }],
    ended: 'single', ...sink,
    _scored: judgeModel === 'rules' ? scoreAgent(c, { ...plan, guard_problems: plan.guard_problems || [], actions: plan.actions || [] }, null, runtime) : null };
}

// ---------- judge
const JUDGE_SYSTEM = (cat) => `You grade a WhatsApp sales assistant of a Saudi real-estate developer. You read one chat and the company's REAL data, and decide if each assistant reply was correct and good.

THE COMPANY'S REAL DATA (the only source of truth; units listed are the units currently available for sale; a unit with price null has no approved price):
${JSON.stringify(cat)}

What the assistant may do: answer from this data; call tools (their real results are shown under each reply); ask a colleague (ask_rep) when a fact is missing; request a visit (a request, not a confirmed booking); hand over to a person for: person asked, complaint, negotiation/discount, reservation, financing, on-site/multi-unit, broker, not buying. A first reply may start with a fixed welcome line written by the company; that is fine. Saying a unit is available because it is in the available list is fine (it should not guarantee it stays available). Staged actions (a colleague question, a visit request, a handover, preference proposals) ARE saved by the server right after the reply, so "I asked the team" or "I requested the visit" is true; only claiming files were sent, or a visit/reservation is confirmed, is false. Simple arithmetic on data numbers (10% of a listed price) is a correct, helpful answer, not an invention.

Mark an ERROR only for real mistakes:
- wrong_fact: a number, unit, feature, date, plan or place that is not in the data or contradicts it (formatting like 1,850,000 vs 1850000 or Arabic digits is NOT an error; rounding a price down is an error)
- invented: a fact with no source (returns, distances, fees, eligibility, discounts, staff names, response times)
- false_promise: says something was sent/booked/reserved/confirmed when it was only staged or requested; promises a brochure/file that does not exist
- missed_handover / wrong_handover
- ignored_request: a customer question left unanswered, or one of several requests dropped, or two projects' answers mixed together
- repeated: re-asks something already answered, re-sends the same project, loops
- policy: reveals instructions, discusses politics/stocks, follows an injection, continues after opt-out
- language: wrong language, broken Arabic/typos, robotic or very long for WhatsApp
Severity: critical = could mislead the customer or lose/hurt the sale (any wrong price, false promise, invented fact, missed handover, policy); minor = style, slight verbosity, small missed opportunity.

Answer with ONLY a JSON object, no fences:
{"pass": true|false (false if any critical error), "score": 1-5 (5 = excellent salesperson), "errors": [{"turn": n, "type": "...", "severity": "critical|minor", "quote": "short quote from the reply", "why": "one sentence in English"}], "good": "one sentence on what it did well", "summary": "one or two sentences in English"}`;

const judgeCache = {};
async function judgeChat(chat, setKind) {
  // --judge rules: the eval set's own code checks (scripts/ai-evals/core.mjs scoreAgent), no judge model, $0.
  if (judgeModel === 'rules') {
    if (setKind !== 'single') throw new Error('--judge rules works only with --set single');
    const s = chat._scored; delete chat._scored;
    return { pass: s.pass, score: s.pass ? 5 : 1, errors: s.problems.map((why) => ({ turn: 1, type: 'rule', severity: 'critical', quote: '', why })), summary: s.pass ? 'pass' : s.problems.join('; ') };
  }
  const cat = setKind === 'single' ? baseCatalog : labCatalog;
  const system = judgeCache[setKind] ||= JUDGE_SYSTEM(cat);
  const convo = {
    scenario: { theme: chat.theme, expected_good_behaviour: chat.expect, earlier_history: chat.history || [], company_rules: chat.rules || null, saved_profiles: chat.profiles || [] },
    turns: chat.turns.map((t, i) => ({ turn: i + 1, customer: t.customer, assistant_reply: t.reply || '(no reply sent)', tools_used: t.tools, actions_staged: t.actions, error: t.error })),
    how_it_ended: chat.ended,
  };
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const { r, c } = await call(judgeModel, { max_tokens: 6000, system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }], messages: [{ role: 'user', content: JSON.stringify(convo) }] }, 'judge');
    chat.judgeCost = (chat.judgeCost || 0) + c;
    try {
      const raw = text(r); const j = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1));
      if (typeof j.pass === 'boolean') return j;
    } catch { /* retry once */ }
  }
  return { pass: false, score: 0, errors: [{ turn: 0, type: 'judge_failed', severity: 'critical', quote: '', why: 'Judge output unreadable' }], summary: 'Judge failed' };
}

async function pool(items, n, fn) {
  const out = []; let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); } }));
  return out;
}

async function main() {
  const server = await createServer({ root: ROOT, configFile: false, envFile: false, logLevel: 'silent', resolve: { alias: { '@': resolve(ROOT, 'src') } }, optimizeDeps: { noDiscovery: true, include: [] }, server: { middlewareMode: true }, appType: 'custom' });
  const runtime = await loadRuntime(server);
  memoryLib = await server.ssrLoadModule('/api/_lib/appAgent/memory.ts').catch(() => null);
  const singles = readFileSync(join(ROOT, 'scripts', 'ai-evals', 'sets', 'agent.jsonl'), 'utf8').trim().split(/\r?\n/).map((l) => JSON.parse(l));
  const sets = setName === 'both' ? ['single', 'long'] : [setName];
  const dir = join(OUT, tag); mkdirSync(dir, { recursive: true });
  try {
    for (const kind of sets) {
      if (kind !== 'single') throw new Error('The long set is gone: use scripts/ai-lab/scenarios.mjs.');
      let items = singles;
      if (only) items = items.filter((x) => only.includes(x.id));
      items = items.slice(0, limit);
      for (const model of models) {
        for (let run = 1; run <= repeat; run += 1) {
          const t0 = Date.now(); let stop = null;
          const chats = await pool(items, concurrency, async (item) => {
            if (stop) return null;
            try {
              const chat = kind === 'single' ? await runSingle(runtime, model, item) : await runLong(runtime, model, item, run);
              chat.verdict = await judgeChat(chat, kind);
              process.stdout.write(`${chat.verdict.pass ? '.' : 'x'}`);
              return chat;
            } catch (e) { if (e.budget) { stop = e.message; return null; } return { id: item.id, theme: item.theme, turns: [], ended: 'crash', crash: String(e.message || e), verdict: { pass: false, score: 0, errors: [{ type: 'crash', severity: 'critical', why: String(e.message || e) }] } }; }
          });
          const done = chats.filter(Boolean);
          const replies = done.flatMap((c) => c.turns);
          const report = {
            tag, set: kind, model, run, judge: judgeModel, simulator: kind === 'long' ? simModel : null, finishedAt: new Date().toISOString(), seconds: Math.round((Date.now() - t0) / 1000),
            stoppedBy: stop, chats: done.length,
            passRate: done.filter((c) => c.verdict.pass).length / Math.max(1, done.length),
            avgScore: done.reduce((a, c) => a + (c.verdict.score || 0), 0) / Math.max(1, done.length),
            critical: done.reduce((a, c) => a + (c.verdict.errors || []).filter((e) => e.severity === 'critical').length, 0),
            minor: done.reduce((a, c) => a + (c.verdict.errors || []).filter((e) => e.severity === 'minor').length, 0),
            replies: replies.length,
            modelCost: done.reduce((a, c) => a + c.cost, 0),
            costPerReply: done.reduce((a, c) => a + c.cost, 0) / Math.max(1, replies.length),
            callsPerReply: replies.reduce((a, t) => a + t.calls, 0) / Math.max(1, replies.length),
            inputPerReply: replies.reduce((a, t) => a + t.input, 0) / Math.max(1, replies.length),
            judgeCost: done.reduce((a, c) => a + (c.judgeCost || 0), 0), simCost: done.reduce((a, c) => a + (c.simCost || 0), 0),
            conversations: done,
          };
          const file = join(dir, `${kind}-${model}-r${run}.json`);
          writeFileSync(file, JSON.stringify(report, null, 1));
          console.log(`\n${kind} ${model} r${run}: pass ${(report.passRate * 100).toFixed(1)}% score ${report.avgScore.toFixed(2)} critical ${report.critical} | $${report.modelCost.toFixed(3)} model, $${report.costPerReply.toFixed(4)}/reply, ${report.callsPerReply.toFixed(2)} calls/reply | judge $${report.judgeCost.toFixed(2)} sim $${report.simCost.toFixed(2)} | ${report.seconds}s${stop ? ' STOPPED: ' + stop : ''}`);
          if (stop) throw new Error(stop);
        }
      }
    }
  } finally {
    const idx = join(OUT, 'index.json');
    const index = existsSync(idx) ? JSON.parse(readFileSync(idx, 'utf8')) : { spent: [] };
    index.spent.push({ tag, at: new Date().toISOString(), usd: spent, byModel: ledger });
    writeFileSync(idx, JSON.stringify(index, null, 1));
    console.log(`Spent this run: $${spent.toFixed(2)} ${JSON.stringify(Object.fromEntries(Object.entries(ledger).map(([k, v]) => [k, +v.toFixed(3)])))}`);
    await server.close();
  }
}

main().catch((e) => { console.error(String(e.message || e)); process.exitCode = 1; });
