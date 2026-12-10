#!/usr/bin/env node
// Stage 7 (board 7-1): compare replay runs of the same chats on different models, turn by turn.
// Reads replay.mjs outputs (local, outside the repo) and prints a markdown report; real chat text is only
// written to the --sample file, which must also stay outside the repo.
//
// Usage: node scripts/ai-lab/compare-models.mjs --tags m-haiku,full-sonnet,m-opus --chats C002,C004
//          [--out D:/wassel-dammam/ai-lab-out/replay] [--max-turns 15] [--latency tag=file.jsonl] [--sample file.md]
//          [--per-month 1000]
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith('--') ? [...acc, [a.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : true]] : acc), []));
const OUT = args.out || 'D:/wassel-dammam/ai-lab-out/replay';
const tags = String(args.tags).split(',');
const chats = String(args.chats).split(',');
const maxTurns = Number(args['max-turns'] || 15);
const perMonth = Number(args['per-month'] || 1000);
// The replay checker does not see every source the brain gives the model (cards of projects already sent,
// the prepared search). So a flagged price that is a real catalogue price is counted apart from an invented one.
const CATALOG = args.catalog || 'D:/wassel-dammam/ai-lab-out/real-catalog/catalog.json';
const catalogPrices = new Set();
if (existsSync(CATALOG)) for (const u of JSON.parse(readFileSync(CATALOG, 'utf8')).units) if (typeof u.price === 'number') catalogPrices.add(Math.round(u.price));
const invented = (f) => f.type !== 'price' || !catalogPrices.has(Math.round(Number(f.quote)));

// What the customer asked, read from their words, and the tools that can answer it.
const INTENTS = {
  price: { re: /سعر|اسعار|أسعار|بكم|كم الفل|كم الشق|كم الدور|ريال|price|how much|cost/i, tools: ['search', 'get_project_facts', 'send_units', 'send_project', 'project_offers'] },
  location: { re: /موقع|لوكيشن|الوكيشن|وين|فين|location|where/i, tools: ['project_location', 'send_project', 'get_project_facts'] },
  payment: { re: /دفع|دفعات|تقسيط|اقساط|أقساط|تمويل|بنك|مقدم|payment|instal/i, tools: ['payment_plans', 'project_offers', 'ask_rep', 'get_project_facts'] },
  visit: { re: /زيار|ازور|أزور|معاين|اجي|أجي|اجيها|visit|come today/i, tools: ['book_visit', 'my_appointments', 'change_visit', 'record_visit', 'ask_rep', 'project_location'] },
  unit_code: { re: /\b[A-Za-z]{1,4}-\d{2,6}\b/, tools: ['search', 'get_project_facts', 'send_units'] },
};
const latin = (s) => (String(s).match(/[A-Za-z]/g) || []).length;
const arabic = (s) => (String(s).match(/[\u0600-\u06FF]/g) || []).length;
const isEnglish = (s) => latin(s.replace(/https?:\S+|[A-Za-z]{1,4}-\d+/g, '')) > 2 * arabic(s) && latin(s) > 8;
const qCount = (s) => (String(s).match(/[?؟]/g) || []).length;
const pct = (xs, p) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const median = (xs) => pct(xs, 0.5);
const money = (n) => `$${n.toFixed(n < 1 ? 4 : 2)}`;

// Optional per-turn latency for a run that did not record ms (a poll log of turn counts over time).
const latency = {};
if (args.latency) for (const spec of String(args.latency).split(',')) {
  const [tag, file] = spec.split('=');
  if (!existsSync(file)) continue;
  const rows = readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const last = {}; latency[tag] = {};
  for (const r of rows) { if (!r.first && last[r.id] && r.n === last[r.id].n + 1) latency[tag][`${r.id}#${r.n}`] = r.t - last[r.id].t; last[r.id] = r; }
}

const runs = Object.fromEntries(tags.map((tag) => [tag, Object.fromEntries(chats.map((id) => {
  const f = join(OUT, tag, `${id}.json`);
  return [id, existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null];
}))]));
const missing = tags.flatMap((t) => chats.filter((id) => !runs[t][id] || !runs[t][id].done).map((id) => `${t}:${id}`));

// Turns every run has, so all models are judged on the same customer turns.
const keys = chats.flatMap((id) => {
  const n = Math.min(maxTurns, ...tags.map((t) => runs[t][id]?.turns.length ?? 0));
  return Array.from({ length: n }, (_, k) => ({ id, n: k + 1 }));
});

function stats(tag) {
  const rows = keys.map(({ id, n }) => ({ id, ...runs[tag][id].turns[n - 1] }));
  const model = rows.filter((t) => t.model_used);
  const answered = model.filter((t) => t.reply && !t.fallback);
  const missingTool = []; const langMiss = [];
  for (const t of answered) {
    const used = new Set(t.tools.map((x) => x.tool));
    for (const [k, v] of Object.entries(INTENTS)) if (v.re.test(t.customer) && !v.tools.some((x) => used.has(x))) missingTool.push({ id: t.id, n: t.n, intent: k });
    if (isEnglish(t.customer) !== isEnglish(t.reply)) langMiss.push({ id: t.id, n: t.n });
  }
  const recs = chats.map((id) => runs[tag][id]);
  const memCost = recs.reduce((a, r) => a + (r.memoryCost || 0), 0);
  const agentCost = model.reduce((a, t) => a + (t.cost || 0), 0);
  // Memory is folded per chat, not per turn: spread it over the compared turns of that chat.
  const memShare = chats.reduce((a, id) => { const r = runs[tag][id]; const used = keys.filter((k) => k.id === id).length; return a + (r.memoryCost || 0) * (used / Math.max(1, r.turns.length)); }, 0);
  const ms = model.map((t) => t.ms ?? latency[tag]?.[`${t.id}#${t.n}`]).filter((x) => typeof x === 'number');
  const fails = model.flatMap((t) => t.check.failures.map((f) => ({ id: t.id, n: t.n, ...f })));
  const lens = answered.map((t) => t.reply.length);
  return {
    tag, model: recs[0].model, turns: rows.length, modelTurns: model.length, codeTurns: rows.length - model.length,
    replies: answered.length, fallbacks: model.filter((t) => t.fallback).length, noReply: model.filter((t) => !t.reply).length, silent: model.filter((t) => !t.reply && !t.fallback && !t.actions.length).length,
    errors: rows.filter((t) => t.error).length, guardTurns: model.filter((t) => t.guard.length).length,
    guardWhy: model.flatMap((t) => t.guard).reduce((o, g) => (o[g] = (o[g] || 0) + 1, o), {}),
    failTurns: model.filter((t) => t.check.failures.length).length, fails,
    invented: fails.filter(invented), realPrice: fails.filter((f) => !invented(f)),
    failByType: fails.reduce((o, f) => (o[f.type] = (o[f.type] || 0) + 1, o), {}),
    warnings: model.reduce((a, t) => a + t.check.warnings.length, 0),
    missingTool, langMiss, multiQ: answered.filter((t) => qCount(t.reply) > 1).length,
    noToolTurns: answered.filter((t) => !t.tools.length).length,
    toolsPerTurn: model.reduce((a, t) => a + t.tools.length, 0) / Math.max(1, model.length),
    lenMedian: median(lens), lenP90: pct(lens, 0.9), long: lens.filter((l) => l > 500).length,
    msMedian: median(ms), msP90: pct(ms, 0.9), msN: ms.length,
    agentCost, memShare, memCostAllTurns: memCost,
    perModelTurn: (agentCost + memShare) / Math.max(1, model.length),
  };
}

const S = tags.map(stats);
const line = (label, f) => `| ${label} | ${S.map(f).join(' | ')} |`;
const out = [];
out.push(`Compared turns: ${keys.length} (same customer turns for every model, ${chats.length} chats, first ${maxTurns} turns each)`);
if (missing.length) out.push(`NOT FINISHED: ${missing.join(', ')}`);
out.push('', `| | ${S.map((s) => `${s.model} (${s.tag})`).join(' | ')} |`, `|---|${S.map(() => '---').join('|')}|`);
out.push(line('Turns that reached the model', (s) => s.modelTurns));
out.push(line('Answered by the AI (not handed to a colleague)', (s) => `${s.replies} (${(100 * s.replies / s.modelTurns).toFixed(0)}%)`));
out.push(line('Chose silence (no reply, no action: a rep was active)', (s) => s.silent));
out.push(line('Handed to a person by code (media, person asked …)', (s) => s.noReply - s.silent));
out.push(line('Ask-colleague fallbacks', (s) => s.fallbacks));
out.push(line('Turns a guard stopped or changed', (s) => `${s.guardTurns}`));
out.push(line('Errors', (s) => s.errors));
out.push(line('Fact-check failures (turns)', (s) => `${s.fails.length} (${s.failTurns}) ${JSON.stringify(s.failByType)}`));
out.push(line('…of which not a catalogue price (read by hand)', (s) => s.invented.length));
out.push(line('…of which a real catalogue price the checker could not trace', (s) => s.realPrice.length));
out.push(line('Fact-check warnings', (s) => s.warnings));
out.push(line('Asked X, no tool that answers X', (s) => `${s.missingTool.length} ${JSON.stringify(s.missingTool.reduce((o, m) => (o[m.intent] = (o[m.intent] || 0) + 1, o), {}))}`));
out.push(line('Replies with no tool call at all', (s) => s.noToolTurns));
out.push(line('Tool calls per turn', (s) => s.toolsPerTurn.toFixed(2)));
out.push(line('Wrong language (English vs Arabic)', (s) => s.langMiss.length));
out.push(line('More than one question in a reply', (s) => s.multiQ));
out.push(line('Reply length, median / 90% (chars)', (s) => `${s.lenMedian} / ${s.lenP90}`));
out.push(line('Replies over 500 chars', (s) => s.long));
out.push(line('Time per turn, median / 90%', (s) => (s.msN ? `${(s.msMedian / 1000).toFixed(1)} s / ${(s.msP90 / 1000).toFixed(1)} s (n=${s.msN})` : 'not recorded')));
out.push(line('Cost of these turns (agent + memory share)', (s) => money(s.agentCost + s.memShare)));
out.push(line('Cost per AI turn', (s) => money(s.perModelTurn)));
out.push(line(`Projected per month at ${perMonth.toLocaleString('en-US')} turns`, (s) => `$${(s.perModelTurn * perMonth).toFixed(0)}`));
out.push('', 'Guard reasons:', ...S.map((s) => `- ${s.tag}: ${JSON.stringify(s.guardWhy)}`));
out.push('', 'Fact-check failures:', ...S.flatMap((s) => s.fails.map((f) => `- ${s.tag} ${f.id}#${f.n} ${f.type} "${f.quote}": ${f.why}${invented(f) ? ' [not a catalogue price]' : ' [real catalogue price]'}`)));
console.log(out.join('\n'));
writeFileSync(join(OUT, '..', 'models', 'compare-stats.json'), JSON.stringify(S, null, 1));

// Side-by-side sample for a human read (real masked text: keep this file outside the repo).
if (args.sample) {
  const md = [];
  for (const { id, n } of keys) {
    const t0 = runs[tags[0]][id].turns[n - 1];
    md.push(`\n## ${id} #${n}\nCUSTOMER: ${t0.customer.replace(/\n/g, ' / ')}\nREP: ${(t0.real_next || []).map((m) => m.text.replace(/\n/g, ' ')).join(' // ').slice(0, 500)}`);
    for (const tag of tags) {
      const t = runs[tag][id].turns[n - 1];
      const flags = [t.fallback && 'FALLBACK', t.guard.length && `GUARD:${t.guard.join(';')}`, t.check.failures.length && `FAIL:${t.check.failures.map((f) => f.quote).join(',')}`].filter(Boolean).join(' ');
      md.push(`- ${tag} [${t.tools.map((x) => x.tool).join(',')}] ${flags}\n  ${String(t.reply || '(no reply)').replace(/\n+/g, ' / ')}`);
    }
  }
  writeFileSync(String(args.sample), md.join('\n'));
}
