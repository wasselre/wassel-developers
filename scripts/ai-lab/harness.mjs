#!/usr/bin/env node
// The AI lab harness (board step 3-5, 9 Dec 2026), built the ICM way: the stages run in order, each with a
// written contract in scripts/ai-lab/harness/contracts/ (what it reads, what it writes, its pass rules), and a
// failed check stops the run. Real customer data stays on this PC: inputs and outputs are outside the repo.
//
//   node scripts/ai-lab/harness.mjs                    # every free stage ($0, no AI), in order
//   node scripts/ai-lab/harness.mjs --fail-test gold   # proves a failed check stops the run
//   APP_ANTHROPIC_API_KEY=… node scripts/ai-lab/harness.mjs --paid --max-usd 25 [--model claude-sonnet-5-5]
//
// Flags: --only rules,catalog   run just these stages (the stages they read from must already have output)
//        --paid --max-usd N      also run the paid replay, with a hard spending cap (both flags required)
//        --fail-test <stage>     add an impossible check to that stage (a deliberate failure)
//        --out DIR               harness output (default D:/wassel-dammam/ai-lab-out/harness)
// Writes: <out>/latest.json (the summary the lab screen reads), <out>/runs/<time>.json, <out>/stages/<id>/…
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadContracts, runStages } from './harness/core.mjs';
import { summarizeReplay } from './harness/replay-summary.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');
const argv = process.argv.slice(2);
const flag = (k) => argv.includes(`--${k}`);
const opt = (k, d) => { const i = argv.indexOf(`--${k}`); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d; };

const LAB = 'D:/wassel-dammam/ai-lab-out';
const OUT = opt('out', `${LAB}/harness`);
const paid = flag('paid');
const maxUsd = Number(opt('max-usd', NaN));
const model = opt('model', 'claude-sonnet-5-5');
if (paid && !(maxUsd > 0)) { console.error('--paid needs --max-usd N (a hard cap in US dollars).'); process.exit(2); }
if (paid && !process.env.APP_ANTHROPIC_API_KEY) { console.error('--paid needs APP_ANTHROPIC_API_KEY in the shell.'); process.exit(2); }

const stage = (id) => `${OUT}/stages/${id}`;
const paths = {
  // inputs: the old-CRM export and what was hand-checked on this PC (never in the repo)
  export: opt('export', 'D:/wassel-dammam/crm-data/export'),
  records: opt('records', `${LAB}/real-catalog/records.json`),
  picks: `${LAB}/gold/picks.json`,
  labels: `${LAB}/search-reading/review-labels.json`,
  labels777: `${LAB}/search-reading/review-labels-777.json`,
  chats: opt('chats', 'D:/wassel-dammam/crm-data/top100'),
  // each stage's own output folder
  rules: stage('rules'), catalog: stage('catalog'), gold: stage('gold'), scorecard: stage('scorecard'), reading: stage('reading'),
  'replay-dry': stage('replay-dry'), replay: `${stage('replay')}/harness-${model}`,
};

// ---------- step helpers
function node(args, { timeoutMin = 20 } = {}) {
  const r = spawnSync(process.execPath, ['--max-old-space-size=6144', ...args], { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, timeout: timeoutMin * 60_000, env: process.env });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`exit ${r.status}: ${(r.stderr || r.stdout || '').trim().split('\n').slice(-6).join(' | ')}`);
  return r.stdout;
}
/** The JSON block a script prints last (pretty or one line). */
function lastJson(stdout) {
  const lines = stdout.trimEnd().split('\n');
  for (let i = lines.length - 1; i >= 0; i--) if (lines[i].startsWith('{')) { try { return JSON.parse(lines.slice(i).join('\n')); } catch { /* keep looking */ } }
  throw new Error('no JSON summary in the step output');
}
function bundle(ts) {
  const out = `${OUT}/.build/${ts.replace(/\W+/g, '_')}.mjs`;
  node([join(ROOT, 'node_modules/esbuild/bin/esbuild'), ts, '--bundle', '--platform=node', '--format=esm', '--log-level=warning', `--outfile=${out}`]);
  return out;
}
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));
const dir = (p) => { mkdirSync(p, { recursive: true }); return p; };

// ---------- the stages: how each runs, and the numbers its contract is checked on
const RUN = {
  async rules({ paths: p }) {
    node([bundle('scripts/ai-lab/rules-on-real-chats.ts'), p.export, dir(p.rules)]);
    const r = readJson(`${p.rules}/rules-report.json`);
    const caught = Object.fromEntries(Object.entries(r.rules).map(([k, v]) => [k, v.messages]));
    return { customer_messages: r.source.customer_messages, chats: r.source.chats, voice_notes: r.source.voice_note_transcripts,
      wrong_stops: caught.opt_out, greeting: caught.greeting, broker: caught.broker,
      handovers: Object.entries(caught).filter(([k]) => k.startsWith('handover_')).reduce((a, [, n]) => a + n, 0),
      greeting_like_not_caught: r.greeting_like_not_caught, caught };
  },
  async catalog({ paths: p }) {
    const s = lastJson(node(['scripts/ai-lab/real-catalog.mjs', p.records, dir(p.catalog), `${p.export}/files.csv`]));
    if (String(s.cap).startsWith('REFUSED')) throw new Error(`catalogue cap: ${s.cap}`);
    return { projects: s.catalog.projects, units: s.catalog.units, units_with_price: s.catalog.units_with.price,
      projects_with_city: s.catalog.projects_with.city, projects_with_district: s.catalog.projects_with.district,
      unavailable_units: Object.fromEntries(s.catalog.unavailable_units), json_mb: s.catalog.json_mb };
  },
  async gold({ paths: p }) {
    dir(p.gold); copyFileSync(p.picks, `${p.gold}/picks.json`);
    node(['scripts/ai-lab/gold-questions.mjs', 'candidates', p.export, p.records, p.gold]);
    const s = lastJson(node(['scripts/ai-lab/gold-questions.mjs', 'build', p.export, p.records, p.gold]));
    return { questions: s.questions, problems: s.problems.length, expect: s.expect, candidates: readJson(`${p.gold}/candidates.json`).length };
  },
  async scorecard({ paths: p }) {
    node([bundle('scripts/ai-lab/tool-scorecard.ts'), `${p.catalog}/catalog.json`, `${p.gold}/gold.json`, dir(p.scorecard)]);
    const s = readJson(`${p.scorecard}/scorecard.json`);
    const scored = s.rows.filter((r) => r.ok !== null);
    return { questions: s.rows.length, scored: scored.length, right: scored.filter((r) => r.ok).length, wrong: scored.filter((r) => !r.ok).length,
      model_step: s.rows.length - scored.length, byTool: s.byTool,
      wrongRows: scored.filter((r) => !r.ok).slice(0, 20).map((r) => ({ id: r.id, tool: r.tool, topic: r.topic, got: r.got, why: r.why })) };
  },
  async reading({ paths: p }) {
    dir(p.reading); copyFileSync(p.labels, `${p.reading}/review-labels.json`); copyFileSync(p.labels777, `${p.reading}/review-labels-777.json`);
    const s = bundle('scripts/ai-lab/search-reading-on-real-chats.ts');
    node([s, p.export, p.records, p.reading]); node([s, p.export, p.records, p.reading, '777']);
    const fields = (sc) => Object.fromEntries(Object.entries(sc).map(([k, v]) => [k, { stated: v.stated, right: v.read_right_when_stated, false_reads: v.false_reads }]));
    const sum = (f, k) => Object.values(f).reduce((a, v) => a + v[k], 0);
    const main = fields(readJson(`${p.reading}/review-score.json`)); const held = fields(readJson(`${p.reading}/review-score-777.json`));
    const report = readJson(`${p.reading}/reading-report.json`);
    return { messages: report.source.customer_messages, search_ran: report.search_ran,
      main: { ...main, right: sum(main, 'right'), stated: sum(main, 'stated'), false_reads: sum(main, 'false_reads') },
      heldout: { ...held, right: sum(held, 'right'), stated: sum(held, 'stated'), false_reads: sum(held, 'false_reads') } };
  },
  async 'replay-dry'({ paths: p }) {
    node(['scripts/ai-lab/replay.mjs', '--fake-model', '--fresh', '--tag', 'harness-dry', '--out', dir(p['replay-dry']), '--catalog', `${p.catalog}/catalog.json`, '--in', p.chats], { timeoutMin: 30 });
    const s = readJson(`${p['replay-dry']}/harness-dry/summary.json`);
    return { chats: s.chats, chatsDone: s.chatsDone, turns: s.turns, modelTurns: s.modelTurns, codeTurns: s.codeTurns, errors: s.errors,
      checkFailures: s.checkFailures, spentUsd: s.spentUsd, codeTurnReasons: s.codeTurnReasons };
  },
  async replay({ paths: p }) {
    const out = dir(stage('replay'));
    node(['scripts/ai-lab/replay.mjs', '--model', model, '--max-usd', String(maxUsd), '--tag', `harness-${model}`, '--out', out,
      '--catalog', `${p.catalog}/catalog.json`, '--in', p.chats, '--concurrency', '6'], { timeoutMin: 600 });
    const { failures, ...s } = summarizeReplay(p.replay);
    return s;
  },
};

// ---------- run
const only = opt('only', '') ? new Set(opt('only').split(',')) : null;
const contracts = loadContracts(join(HERE, 'harness', 'contracts')).filter((c) => !only || only.has(c.id));
for (const c of contracts) if (!RUN[c.id]) throw new Error(`contract ${c.file} has no step "${c.id}" in harness.mjs`);
const failTest = opt('fail-test', null);
const extraChecks = failTest ? { [failTest]: [{ metric: '__deliberate_failure__', op: '=', value: true, says: 'Deliberate failure test (--fail-test): this check can never pass' }] } : {};

const startedAt = new Date();
console.log(`AI lab harness: ${contracts.length} stages${paid ? `, paid replay on (cap $${maxUsd})` : ', free stages only ($0)'}${failTest ? `, deliberate failure in "${failTest}"` : ''}`);
const result = await runStages(contracts.map((c) => ({ contract: c, run: RUN[c.id] })), { paths, exists: existsSync, paid, extraChecks, log: (s) => console.log('  ' + s) });
const summary = { startedAt: startedAt.toISOString(), finishedAt: new Date().toISOString(), seconds: +((Date.now() - startedAt) / 1000).toFixed(1),
  args: argv, paid, maxUsd: paid ? maxUsd : null, failTest, ...result };
dir(`${OUT}/runs`);
writeFileSync(`${OUT}/runs/${startedAt.toISOString().replace(/[:.]/g, '-')}.json`, JSON.stringify(summary, null, 1));
writeFileSync(`${OUT}/latest.json`, JSON.stringify(summary, null, 1));
console.log(`${result.status.toUpperCase()}: ${result.counts.pass} pass, ${result.counts.warn} warn, ${result.counts.fail} fail, ${result.counts.not_run} not run${result.stoppedAt ? ` (stopped at "${result.stoppedAt}")` : ''} · ${summary.seconds}s · ${OUT}/latest.json`);
process.exit(result.status === 'fail' ? 1 : 0);
