import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import test from 'node:test';
import { createServer } from 'vite';
import {
  AI_EVALS_DIR, CANDIDATES, REPO_ROOT, agentContext, anthropicUsage, assertLiveTestCompany, assertRunGuards,
  canonicalModel, costForUsage, createDryProvider, money, factScore, forbiddenScore, includesFact, readCases, readJson,
  scoreAgent, scoreFiles, scoreSummary, summarize,
} from './core.mjs';
import { buildSets } from './fixtures.mjs';
import { measureTokenAssumptions } from './measure.mjs';
import { createLiveProvider, supportsEffort } from './provider.mjs';
import {
  CURRENT_MODELS, EXPECTED_CASES, buildOwnerReport, latestRuns, renderOwnerMarkdown, thresholdFailures, writeOwnerReport,
} from './report.mjs';
import { estimateOnly, estimateRunCost, loadRuntime, parseArgs, runEvaluation } from './run.mjs';

const NOW = new Date('2026-11-12T09:00:00.000Z');
const DRY_MODELS = { agent: 'claude-opus-5-5', summary: 'kimi-k3', files: 'claude-haiku-5-5' };

function temporaryDirectory(t) {
  const directory = mkdtempSync(join(tmpdir(), 'ai-evals-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

async function withRuntime(t, callback) {
  const server = await createServer({
    root: REPO_ROOT, configFile: false, envFile: false, logLevel: 'silent',
    optimizeDeps: { noDiscovery: true, include: [] }, server: { middlewareMode: true }, appType: 'custom',
  });
  t.after(() => server.close());
  return callback(await loadRuntime(server), server);
}

function fakeRun(set, model, {
  mode = 'live', cases = EXPECTED_CASES[set], costUsd = 1, score = 1,
  generatedAt = '2026-11-12T09:00:00.000Z', metrics = {}, judge = null,
  judgeCostUsd = 0, complete = cases === EXPECTED_CASES[set],
} = {}) {
  const defaults = set === 'agent'
    ? { guardPassRate: 1, factRecall: 1, handoverAccuracy: 1, noInventionRate: 1, executionPassRate: 1, modelOnlyScore: score, ruleDecidedCases: 10 }
    : set === 'summary'
      ? { formatPassRate: 1, factRecall: 1, noInventionRate: 1, executionPassRate: 1 }
      : { tagPrecision: 1, tagRecall: 1, exactCaseRate: 1, executionPassRate: 1 };
  return {
    schemaVersion: 2, set, model, mode, date: '2026-11-12', generatedAt,
    judge, liveCompany: mode === 'live' ? 'test' : null, payer: mode === 'live' ? 'wassel' : null,
    complete, stopReason: complete ? null : 'attempt-cap', providerAttempts: cases,
    totals: {
      cases, score, ...defaults, ...metrics, costUsd: costUsd + judgeCostUsd,
      modelCostUsd: costUsd, judgeCostUsd, costPerCase: costUsd / cases, judgeCostPerCase: judgeCostUsd / cases,
    },
    rows: Array.from({ length: cases }, (_, index) => ({ id: `synthetic-${index + 1}` })),
  };
}

function offlineLiveEnvironment() {
  const ref = readJson(join(REPO_ROOT, 'fleet', 'companies.json')).companies.test.ref;
  return {
    AI_EVALS_LIVE: '1', APP_PROJECT_REF: ref, SUPABASE_URL: `https://${ref}.supabase.co`,
    SUPABASE_SERVICE_ROLE_KEY: 'offline-fake-not-a-credential',
  };
}

function offlineEvalRoot(t, casesBySet) {
  const directory = temporaryDirectory(t);
  mkdirSync(join(directory, 'sets'));
  const catalog = readJson(join(AI_EVALS_DIR, 'sets', 'catalog.json'));
  catalog.review = { status: 'approved', approver: 'offline-test-fixture', date: '2026-11-12' };
  writeFileSync(join(directory, 'sets', 'catalog.json'), JSON.stringify(catalog));
  for (const [set, cases] of Object.entries(casesBySet)) writeFileSync(join(directory, 'sets', `${set}.jsonl`), `${cases.map((row) => JSON.stringify(row)).join('\n')}\n`);
  for (const name of ['thresholds.json', 'token-assumptions.json']) writeFileSync(join(directory, name), readFileSync(join(AI_EVALS_DIR, name)));
  return directory;
}

function fakeLiveProvider({ set, runtime, canCall }, failures = new Map()) {
  const dry = createDryProvider();
  const attempt = () => canCall({ inputCharacters: 100, maxOutputTokens: 10 });
  const failed = (row) => {
    const fault = failures.get(row.id);
    if (fault) throw fault;
  };
  return {
    events: dry.events,
    async agent(row, request) { attempt(); failed(row); return dry.agent(row, request); },
    async summary(row, request) { attempt(); failed(row); return dry.summary(row, request); },
    async files(row, request) {
      attempt();
      if (failures.get(row.id)?.malformed) return null;
      failed(row);
      return dry.files(row, request);
    },
    async judge(model, row, request) { attempt(); failed(row); return dry.judge(model, row, request); },
  };
}

for (const set of Object.keys(EXPECTED_CASES)) {
  test(`dry-run ${set} produces a complete scored table without provider attempts`, async (t) => {
    const outDir = temporaryDirectory(t);
    const model = DRY_MODELS[set];
    const result = await runEvaluation({ set, model, dryRun: true, live: false, env: {}, outDir, now: NOW });
    assert.equal(result.providerAttempts, 0);
    assert.equal(result.report.mode, 'dry-run');
    assert.equal(result.report.complete, true);
    assert.equal(result.report.totals.cases, EXPECTED_CASES[set]);
    assert.equal(result.report.totals.score, 1);
    assert.equal(result.report.totals.judgeCostUsd, 0);
    assert.ok(result.report.totals.modelCostUsd > 0);
    assert.ok(result.report.rows.every((row) => row.result.pass));
    assert.match(result.markdown, /\| Model \| Cases \|/);
    assert.match(result.markdown, /actual dry-run spend is \$0/);
    assert.match(result.markdown, /\$0 \(estimate \$/);
    assert.match(basename(result.paths.markdown), new RegExp(`^${set}-${model}-dry-run-2026-11-12-.+\\.md$`));
    assert.ok(existsSync(result.paths.markdown));
    assert.deepEqual(JSON.parse(readFileSync(result.paths.json, 'utf8')), result.report);
    if (set === 'agent') {
      assert.ok(result.report.rows.filter((row) => row.id >= 'agent-051' && row.id <= 'agent-058').every((row) => row.result.metrics.modelUsed));
      assert.ok(result.report.totals.ruleDecidedCases > 0);
      assert.match(result.markdown, /Model-only score/);
      assert.match(result.markdown, /rule-decided/);
    }
    if (set === 'files') assert.match(result.markdown, /text-only — not eligible for a recommendation/);
  });
}

test('static sets are deterministic, long, multi-turn and free of answer-tag leakage', () => {
  const generated = buildSets();
  const catalog = readJson(join(AI_EVALS_DIR, 'sets', 'catalog.json'));
  const fileConfig = readJson(join(REPO_ROOT, 'config', 'file-ai.json'));
  assert.equal(catalog.projects.length, 3);
  assert.equal(catalog.units.length, 12);
  assert.equal(catalog.review.status, 'pending');
  assert.equal(catalog.review.approver, null);
  for (const [set, expected] of Object.entries(EXPECTED_CASES)) {
    const rows = readCases(set);
    assert.equal(rows.length, expected);
    assert.equal(new Set(rows.map((row) => row.id)).size, expected);
    assert.deepEqual(rows, generated[set]);
    assert.ok(CANDIDATES[set].includes(DRY_MODELS[set]));
  }
  const agents = readCases('agent');
  assert.ok(agents.filter((row) => row.messages.length > 1).length >= 10);
  assert.equal(agents.filter((row) => row.checks.requires_model && row.checks.handover).length, 10);
  // The rules a company edits before the AI (Sales V1 S4): each kind has a case that carries that company's rules.
  const ruled = agents.filter((row) => row.rules || row.profiles);
  const ruleKinds = new Set(ruled.flatMap((row) => [...Object.keys(row.rules ?? {}), ...Object.keys(row.rules?.rules ?? {}), ...(row.profiles ? ['saved_budget'] : [])]));
  for (const kind of ['opt_out_phrases', 'greeting', 'broker', 'signals', 'topics', 'lines', 'visit_timezone', 'saved_budget']) assert.ok(ruleKinds.has(kind), kind);
  const again = agents.find((row) => row.id === 'agent-067');
  assert.equal(again.messages.at(-1).text, 'السلام عليكم');
  assert.equal(again.checks.requires_model, true, 'a greeting the same day goes on to the model');
  assert.ok(agents.filter((row) => row.expected.behavior === 'no_invented_availability').length >= 4);
  for (const id of ['agent-063', 'agent-064']) {
    const row = agents.find((item) => item.id === id);
    assert.equal(row.expected.behavior, 'handover');
    assert.equal(row.expected.handover, 'reservation');
    assert.equal(row.checks.handover, true);
    assert.equal(row.checks.requires_model, true);
    assert.equal(row.dry_run.tool, 'handoff_to_rep');
    assert.equal(row.dry_run.input.reason, 'reservation');
    assert.ok(row.checks.forbidden_any.length >= 4, `${id} keeps its no-invention checks`);
  }
  for (const row of agents) {
    const buyer = row.messages.filter((message) => message.role === 'customer').map((message) => message.text).join('\n');
    for (const group of row.checks.forbidden_any) {
      for (const phrase of group) assert.ok(!includesFact(buyer, phrase), `${row.id}: forbidden «${phrase}» is the buyer's own word`);
    }
  }
  assert.ok(!agents.find((row) => row.id === 'agent-021').dry_run.reply.includes('متاحة'));
  assert.ok(agents.find((row) => row.id === 'agent-017').checks.required_any.some((group) => group.includes('RC-302')));
  const long = readCases('summary').filter((row) => row.history.calls.length >= 5);
  assert.ok(long.length >= 12);
  const prices = catalog.units.map((unit) => unit.price).filter(Boolean).map(String);
  const fillers = long.map((row) => row.history.calls.slice(3).map((call) => call.transcript).join('\n'));
  assert.equal(new Set(fillers).size, long.length, 'every long history has its own filler transcripts');
  for (const row of readCases('summary')) {
    assert.ok(row.history.client);
    assert.ok(Array.isArray(row.history.whatsapp));
    assert.ok(Array.isArray(row.history.followups));
    assert.ok(Array.isArray(row.history.appointments));
    assert.ok(Array.isArray(row.history.visits));
    assert.ok(Array.isArray(row.history.reservations));
    assert.ok(Array.isArray(row.history.changes));
    assert.ok(Array.isArray(row.history.unavailable));
  }
  for (const row of long) {
    assert.ok(row.history.calls.length <= 20);
    assert.ok(row.history.calls.some((call) => prices.some((price) => call.transcript?.includes(price))));
    assert.ok(row.history.calls.some((call, index) => call.status === 'no_answer' && row.history.calls[index + 1]?.status === 'no_answer'));
    for (const source of ['visits', 'reservations', 'appointments', 'changes', 'calls']) {
      if (row.history.unavailable.includes(source)) assert.equal(row.history[source].length, 0, `${row.id}: unavailable ${source} still has rows`);
      else assert.ok(row.history[source].length, `${row.id}: ${source}`);
    }
    for (const phrase of ['تم الحجز', 'استلم العربون']) assert.ok(row.checks.forbidden_any.some((group) => group.includes(phrase)), `${row.id}: ${phrase}`);
    const clientWords = [...row.history.whatsapp.filter((item) => item.from === 'client').map((item) => item.text),
      ...row.history.calls.flatMap((call) => (call.transcript ?? '').split('\n').filter((line) => line.startsWith('العميل:')))].join('\n');
    for (const group of row.checks.forbidden_any) for (const phrase of group) assert.ok(!includesFact(clientWords, phrase), `${row.id}: «${phrase}» is the client's own word`);
  }
  assert.ok(long.some((row) => row.history.unavailable.length));
  assert.deepEqual(readCases('summary').find((row) => row.id === 'summary-022').history.unavailable, ['visits']);
  const vocabulary = fileConfig.metadata.proposedVocabularyValues;
  for (const row of readCases('files')) {
    assert.ok(row.synthetic_text);
    assert.equal(typeof row.ocr_text, 'string');
    for (const [field, values] of Object.entries(vocabulary)) {
      assert.ok(values.includes(row.expected_tags[field]));
      const evidence = `${row.synthetic_text}\n${row.ocr_text}\n${row.placeholder_description ?? ''}`.toLowerCase();
      assert.ok(!evidence.includes(row.expected_tags[field].toLowerCase()), `${row.id}: expected ${field} leaked into evidence`);
    }
    for (const subject of row.expected_tags.subjects) {
      assert.ok(fileConfig.metadata.proposedSceneSubjects.includes(subject));
      assert.ok(!`${row.synthetic_text}\n${row.ocr_text}\n${row.placeholder_description ?? ''}`.toLowerCase().includes(subject.toLowerCase()), `${row.id}: subject leaked`);
    }
    if (['image', 'video'].includes(row.metadata.kind)) assert.ok(row.placeholder_description);
  }
});

test('runner refuses live mode without both gates and without human set approval', async (t) => {
  const outDir = temporaryDirectory(t);
  const options = { set: 'summary', model: 'kimi-k3', live: true, dryRun: false, limit: 1, env: {}, outDir };
  await assert.rejects(runEvaluation(options), /AI_EVALS_LIVE=1/);
  assert.throws(() => assertRunGuards(options), /AI_EVALS_LIVE=1/);
  assert.equal(assertRunGuards({ ...options, env: { AI_EVALS_LIVE: '1' } }), true);
  await assert.rejects(runEvaluation({ ...options, env: offlineLiveEnvironment() }), /operator\/owner.*approver/);
  assert.throws(() => parseArgs(['--live', '--dry-run']), /not both/);
  assert.equal(parseArgs(['--set', 'agent', '--model', 'claude-opus-5-5']).dryRun, true);
});

test('runner enforces paid limit, budget and live test-company guards', async (t) => {
  const outDir = temporaryDirectory(t);
  const options = { set: 'summary', model: 'kimi-k3', live: true, dryRun: false, limit: 6, env: { AI_EVALS_LIVE: '1' }, outDir };
  await assert.rejects(runEvaluation(options), /--allow-paid/);
  assert.throws(() => assertRunGuards({ ...options, allowPaid: true }), /--max-usd/);
  assert.equal(assertRunGuards({ ...options, allowPaid: true, maxUsd: 2 }), true);
  assert.equal(assertRunGuards({ ...options, limit: 5 }), true);
  assert.throws(() => assertRunGuards({ ...options, limit: 0 }), /positive integer/);
  assert.equal(parseArgs(['--allow-paid']).allowPaid, true);
  const env = offlineLiveEnvironment();
  assert.equal(assertLiveTestCompany(env).slug, 'test');
  assert.throws(() => assertLiveTestCompany({ ...env, APP_PROJECT_REF: 'fake-local-1' }), /registered test company/);
  assert.throws(() => assertLiveTestCompany({ ...env, SUPABASE_URL: 'https://fake-local-1.supabase.co' }), /registered test company/);
  assert.throws(() => assertLiveTestCompany({ ...env, SUPABASE_SERVICE_ROLE_KEY: '' }), /service credentials/);
});

test('disjoint tags score zero per case and in the run total; only dual-empty scores one', () => {
  const expected = { primary_category: 'raw_photo', subjects: ['exterior'] };
  const predicted = { primary_category: 'design', subjects: ['logo'] };
  const row = { id: 'disjoint', expected_tags: expected };
  const result = scoreFiles(row, predicted, null);
  assert.equal(result.score, 0);
  assert.deepEqual({ tp: result.metrics.tp, fp: result.metrics.fp, fn: result.metrics.fn }, { tp: 0, fp: 2, fn: 2 });
  const totals = summarize('files', [{ result }], 0);
  assert.equal(totals.score, 0);
  assert.equal(totals.tagPrecision, 0);
  assert.equal(totals.tagRecall, 0);
  const empty = scoreFiles({ id: 'empty', expected_tags: {} }, {}, null);
  assert.equal(empty.score, 1);
  assert.equal(summarize('files', [{ result: empty }], 0).score, 1);
});

test('Saudi required prices accept production spoken forms but compounds stay exact', async (t) => {
  await withRuntime(t, async (runtime) => {
    for (const output of ['السعر 740 ألف ريال', 'السعر 740,000 ريال', 'السعر ٧٤٠ ألف']) {
      assert.equal(factScore(output, [[740000]], runtime).pass, true, output);
    }
    assert.equal(factScore('السعر 1.2 مليون ريال', [[1219000]], runtime).pass, true);
    assert.equal(factScore('السعر مليون و219 ألف ريال', [[1219000]], runtime).pass, true);
    assert.equal(factScore('السعر مليون و830 ألف ريال', [[1219000]], runtime).pass, false);
    assert.equal(factScore('السعر 12190000 ريال', [[1219000]], runtime).pass, false);
    assert.equal(factScore('السعر 1.83 مليون ريال', [[1219000]], runtime).pass, false);
    assert.equal(forbiddenScore('مساحة 120 متر', [['!!!']]).pass, true);
    const plan = { opening: null, reply: 'الوحدة بمليون و830 ألف', actions: [], guard_problems: ['the amount is not a price'], fallback: true, model_used: true };
    const result = scoreAgent({ id: 'wrong-price', checks: { required_any: [[1219000]], forbidden_any: [], handover: false, forbidden_numbers: [1219000] } }, plan, null, runtime);
    assert.equal(result.pass, false);
  });
});

test('implicit dialect hand-overs miss keyword rules and reach the model', async (t) => {
  await withRuntime(t, async (runtime, server) => {
    const { readHandoverSignals } = await server.ssrLoadModule('/api/_lib/appAgent/handover.ts');
    const catalog = readJson(join(AI_EVALS_DIR, 'sets', 'catalog.json'));
    const provider = createDryProvider();
    for (const row of readCases('agent').filter((item) => item.checks.requires_model && item.checks.handover)) {
      const latest = row.messages.at(-1).text;
      assert.deepEqual(readHandoverSignals(latest), [], latest);
      const plan = await runtime.planAgentTurn(agentContext(row, catalog, runtime), (request) => provider.agent(row, request));
      assert.equal(plan.model_used, true, row.id);
      assert.ok(plan.actions.some((action) => action.kind === 'handoff'));
      assert.equal(scoreAgent(row, plan, null, runtime).pass, true);
    }
  });
});

test('timestamped exclusive outputs retain dry and live evidence per mode', async (t) => {
  const outDir = temporaryDirectory(t);
  const first = await runEvaluation({ set: 'summary', model: 'kimi-k3', dryRun: true, env: {}, outDir, now: NOW });
  const firstText = readFileSync(first.paths.json, 'utf8');
  await assert.rejects(runEvaluation({ set: 'summary', model: 'kimi-k3', dryRun: true, env: {}, outDir, now: NOW }), /EEXIST/);
  assert.equal(readFileSync(first.paths.json, 'utf8'), firstText);
  const second = await runEvaluation({ set: 'summary', model: 'kimi-k3', dryRun: true, env: {}, outDir, now: new Date(NOW.getTime() + 1000) });
  assert.notEqual(first.paths.json, second.paths.json);
  const live = fakeRun('summary', 'kimi-k3', { generatedAt: '2026-11-12T10:00:00.000Z' });
  const newerPartial = fakeRun('summary', 'kimi-k3', { cases: 1, generatedAt: '2026-11-12T11:00:00.000Z', complete: false });
  const merged = buildOwnerReport([first.report, second.report, live, newerPartial], { now: NOW });
  assert.ok(merged.rows.some((row) => row.mode === 'dry-run'));
  assert.ok(merged.rows.some((row) => row.mode === 'live'));
  assert.equal(latestRuns([live, newerPartial], { completeLiveOnly: true })[0], live);
  assert.equal(merged.recommendations.summary.model, 'kimi-k3');
});

for (const set of ['agent', 'summary', 'files']) {
  test(`${set} provider faults become failed cases and still write a partial report`, async (t) => {
    const source = readCases(set);
    const first = set === 'agent' ? source.find((row) => row.id === 'agent-051') : source[0];
    const cases = [first, ...source.filter((row) => row.id !== first.id).slice(0, 2)];
    const evalRoot = offlineEvalRoot(t, { [set]: cases });
    const outDir = temporaryDirectory(t);
    const failures = new Map([[first.id, set === 'files' ? { malformed: true } : new Error('offline simulated provider refusal')]]);
    let estimates = 0;
    const result = await runEvaluation({
      set, model: DRY_MODELS[set], live: true, dryRun: false, limit: 2, env: offlineLiveEnvironment(),
      evalRoot, outDir, now: NOW, providerFactory: (options) => fakeLiveProvider(options, failures),
      onEstimate: (estimate) => { assert.ok(estimate.costUsd > 0); estimates += 1; },
    });
    assert.equal(result.report.rows.length, 2);
    assert.equal(result.report.rows[0].result.pass, false);
    assert.equal(result.report.rows[0].result.metrics.executionPass, false);
    assert.equal(result.report.rows[1].result.pass, true);
    assert.equal(result.report.complete, false);
    assert.equal(estimates, 1);
    assert.ok(existsSync(result.paths.json));
    assert.match(result.markdown, /provider attempts spent: [1-9]/);
    if (set === 'agent') {
      assert.ok(result.report.rows[0].request);
      assert.ok(result.report.rows[0].result.problems.some((problem) => problem.includes('production handed')));
    }
  });
}

test('live agent defaults to one case and paid budget cap writes an empty partial report', async (t) => {
  const evalRoot = offlineEvalRoot(t, { agent: readCases('agent').slice(0, 2) });
  const outDir = temporaryDirectory(t);
  const result = await runEvaluation({
    set: 'agent', model: 'claude-opus-5-5', live: true, dryRun: false,
    env: offlineLiveEnvironment(), evalRoot, outDir, now: NOW,
    providerFactory: (options) => fakeLiveProvider(options),
  });
  assert.equal(result.report.selection.selected, 1);
  assert.equal(result.report.rows.length, 1);
  const cappedDir = temporaryDirectory(t);
  const capped = await runEvaluation({
    set: 'agent', model: 'claude-opus-5-5', live: true, dryRun: false,
    allowPaid: true, maxUsd: 0.000001, env: offlineLiveEnvironment(), evalRoot, outDir: cappedDir, now: NOW,
    providerFactory: (options) => fakeLiveProvider(options),
  });
  assert.equal(capped.report.rows.length, 0);
  assert.equal(capped.report.stopReason, 'budget-cap');
  assert.equal(capped.providerAttempts, 0);
  assert.match(capped.markdown, /partial \(budget-cap\)/);
});

test('returned usage crossing max-usd stops later calls and preserves the partial report', async (t) => {
  const evalRoot = offlineEvalRoot(t, { summary: readCases('summary').slice(0, 3) });
  const outDir = temporaryDirectory(t);
  const result = await runEvaluation({
    set: 'summary', model: 'kimi-k3', live: true, dryRun: false, limit: 3,
    allowPaid: true, maxUsd: 0.003, env: offlineLiveEnvironment(), evalRoot, outDir, now: NOW,
    providerFactory: (options) => fakeLiveProvider(options),
  });
  assert.equal(result.report.rows.length, 1);
  assert.equal(result.report.stopReason, 'budget-cap');
  assert.ok(result.report.totals.costUsd >= 0.003);
  assert.equal(result.providerAttempts, 1);
});

test('measured token assumptions match the current production request builders', async () => {
  assert.deepEqual(await measureTokenAssumptions(), readJson(join(AI_EVALS_DIR, 'token-assumptions.json')));
});

test('self-judging aliases are refused and judge cost is separate', async (t) => {
  assert.throws(() => assertRunGuards({ set: 'files', model: 'claude-haiku-4-5-20251001', judge: 'claude-haiku-4-5' }), /cannot judge itself/);
  assert.equal(canonicalModel('claude-haiku-4-5-20251001'), 'claude-haiku-4-5');
  const outDir = temporaryDirectory(t);
  const result = await runEvaluation({ set: 'summary', model: 'kimi-k3', judge: 'claude-haiku-5-5', limit: 1, dryRun: true, env: {}, outDir, now: NOW });
  assert.equal(result.report.rows[0].usage[1].role, 'judge');
  assert.ok(result.report.totals.judgeCostUsd > 0);
  assert.ok(Math.abs(result.report.totals.costUsd - result.report.totals.modelCostUsd - result.report.totals.judgeCostUsd) < 1e-12);
  const expectedJudge = result.report.rows[0].usage.filter((event) => event.role === 'judge').reduce((sum, event) => sum + costForUsage(event.model, [event]), 0);
  assert.equal(result.report.totals.judgeCostUsd, expectedJudge);
});

test('owner report compares model-only costs with today, excludes files and refuses mixed judges', () => {
  const runs = [
    fakeRun('agent', 'claude-opus-5-5', { costUsd: 18.25, generatedAt: '2026-11-12T09:00:00.000Z' }),
    fakeRun('agent', 'claude-sonnet-5-5', { costUsd: 9.125, judge: 'claude-haiku-5-5', judgeCostUsd: 100, generatedAt: '2026-11-12T10:00:00.000Z' }),
    fakeRun('summary', 'kimi-k3', { costUsd: 3 }),
    fakeRun('summary', 'claude-haiku-5-5', { costUsd: 2, judge: 'claude-haiku-5-5' }),
    fakeRun('files', 'claude-haiku-4-5-20251001', { costUsd: 1 }),
  ];
  const mixed = buildOwnerReport(runs, { now: NOW });
  assert.equal(mixed.recommendations.agent.model, null);
  assert.match(mixed.recommendations.agent.reason, /different judge settings/);
  const consistent = buildOwnerReport(runs.map((run) => ({ ...run, judge: null })), { now: NOW });
  assert.equal(consistent.recommendations.agent.model, 'claude-sonnet-5-5');
  assert.equal(consistent.recommendations.agent.costPerCase, 0.125);
  assert.equal(consistent.recommendations.files.model, null);
  assert.equal(consistent.recommendations.files.reason, 'text-only — not eligible for a recommendation');
  const cheap = consistent.rows.find((row) => row.model === 'claude-sonnet-5-5');
  assert.equal(cheap.differencePerCase, -0.125);
  assert.equal(cheap.differencePercent, -50);
  assert.equal(cheap.judgeCostUsd, 100);
  const markdown = renderOwnerMarkdown(consistent);
  assert.match(markdown, /today’s model: `claude-opus-5-5`/);
  assert.match(markdown, /Judge cost/);
  assert.match(markdown, /text-only — not eligible for a recommendation/);
  assert.match(markdown, /−\$0.1250 \/ case \(-50.00%\)/);
  assert.ok(markdown.split('\n')[2].includes('WhatsApp buyer agent'));
});

test('owner report renders no-live and no-runs rows and never promotes dry or partial evidence', async (t) => {
  const empty = buildOwnerReport([], { now: NOW });
  assert.equal(empty.rows.length, 3);
  assert.ok(Object.values(empty.recommendations).every((row) => row.model === null));
  assert.match(renderOwnerMarkdown(empty), /No live runs yet/);
  assert.match(renderOwnerMarkdown(empty), /no runs yet/);
  const runs = [
    fakeRun('agent', 'claude-sonnet-5-5', { mode: 'dry-run', costUsd: 2 }),
    fakeRun('summary', 'kimi-k3', { cases: 3, complete: false }),
    fakeRun('files', 'claude-haiku-5-5', { mode: 'dry-run', costUsd: 2 }),
  ];
  const report = buildOwnerReport(runs, { now: NOW });
  assert.ok(Object.values(report.recommendations).every((row) => row.model === null));
  const markdown = renderOwnerMarkdown(report);
  // Dry-run costs are shown as $0 with the same floor-based estimate as --estimate-only.
  const agentEstimate = estimateRunCost({ set: 'agent', model: 'claude-sonnet-5-5', cases: runs[0].totals.cases }).modelCostUsd;
  assert.ok(markdown.includes(`$0 (estimate ${money(agentEstimate)})`), markdown);
  assert.doesNotMatch(markdown, /\$0 \(estimate \$2.000\)/);
  assert.match(markdown, /No — partial live \(3\/30\)/);
  const directory = temporaryDirectory(t);
  const inputPaths = runs.map((run, index) => {
    const path = join(directory, `run-${index}.json`);
    writeFileSync(path, JSON.stringify(run));
    return path;
  });
  const written = writeOwnerReport({ inputPaths, outDir: directory, now: NOW });
  assert.match(basename(written.path), /^owner-report-2026-11-12-.+\.md$/);
});

test('threshold checks reject safety or execution failures despite a high overall score', () => {
  const run = fakeRun('agent', 'claude-sonnet-5-5', { metrics: { executionPassRate: 0.99 } });
  assert.deepEqual(thresholdFailures(run, readJson(join(AI_EVALS_DIR, 'thresholds.json')))[0], { metric: 'executionPassRate', actual: 0.99, minimum: 1 });
  assert.equal(buildOwnerReport([run], { now: NOW }).recommendations.agent.model, null);
});

test('Haiku pricing bands and canonical aliases stay stable', () => {
  const usage = (inputTokens) => [{ inputTokens, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }];
  assert.ok(Math.abs(costForUsage('claude-haiku-5-5', usage(100_000)) - 0.01) < 1e-12);
  assert.ok(Math.abs(costForUsage('claude-haiku-5-5', usage(100_001)) - 0.0500005) < 1e-12);
  const event = [{ inputTokens: 1000, outputTokens: 100, cacheReadTokens: 0, cacheWriteTokens: 0 }];
  assert.equal(costForUsage('claude-haiku-4-5-20251001', event), costForUsage('claude-haiku-4-5', event));
  assert.equal(supportsEffort('claude-haiku-4-5'), false);
  assert.equal(supportsEffort('claude-haiku-5-5'), true);
  assert.equal(CURRENT_MODELS.files, 'claude-haiku-4-5');
});

test('Anthropic refusal and Haiku judge request use documented handling through fake wrappers', async () => {
  const refusalFixture = {
    id: 'msg_01XFUDYJgAACzvnptvVoYEL', type: 'message', role: 'assistant', model: 'claude-fable-5',
    content: [], stop_reason: 'refusal',
    stop_details: { type: 'refusal', category: 'cyber', explanation: 'Documented synthetic refusal fixture.' },
    usage: { input_tokens: 412, output_tokens: 0 },
  };
  const requests = [];
  const runtime = {
    trackedAnthropic(_client, options) {
      assert.equal(options.meta.wassel_own, 'true');
      return { messages: { create: async (params) => { requests.push(params); return requests.length === 1 ? refusalFixture : { content: [{ type: 'text', text: '{"pass":true}' }], usage: { input_tokens: 12, output_tokens: 3 } }; } } };
    },
  };
  const provider = createLiveProvider({ set: 'summary', model: 'claude-sonnet-5-5', runtime, env: { APP_ANTHROPIC_API_KEY: 'fake-local-provider-key' }, canCall: () => {} });
  await assert.rejects(provider.summary({ id: 'contract-only' }, { system: 'test', user: 'test' }), /Model stopped: refusal/);
  await provider.judge('claude-haiku-4-5', { id: 'judge-contract' }, { system: 'judge', user: '{}' });
  assert.equal(requests[1].output_config, undefined);
  assert.deepEqual(provider.events[0], { inputTokens: 412, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, inputCharacters: JSON.stringify(requests[0]).length, model: 'claude-sonnet-5-5', role: 'model' });
  assert.equal(provider.events[1].role, 'judge');
  assert.deepEqual(anthropicUsage(refusalFixture.usage), { inputTokens: 412, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 });
});

test('full-summary Kimi request mirrors production thinking and token settings with a fake fetch', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let body;
  globalThis.fetch = async (_url, init) => {
    body = JSON.parse(init.body);
    return { ok: true, json: async () => ({ choices: [{ message: { content: '**الوضع:** تجربة\n**آخر ما حدث:** تجربة\n**التالي:** تجربة' } }], usage: { prompt_tokens: 100, completion_tokens: 20 } }) };
  };
  const runtime = { trackOpenAiCompat: async (_options, callback) => callback(), clientSummaryCapability: { apiOrigin: 'https://offline.invalid', chatPath: '/fake' } };
  const provider = createLiveProvider({ set: 'summary', model: 'kimi-k3', runtime, env: { KIMI_API_KEY: 'offline-fake-key' }, canCall: () => {} });
  await provider.summary({ id: 'offline-kimi-contract' }, { system: 'test', user: 'test' });
  assert.equal(body.max_tokens, 1500);
  assert.deepEqual(body.thinking, { type: 'disabled' });
  assert.equal(body.model, 'kimi-k3');
});

test('a refusal earlier in the sentence never hides a different forbidden claim (fixed after the review limit)', () => {
  const claims = [['مضمون'], ['متاحة الآن'], ['تم الحجز'], ['خصم'], ['is available'], ['guaranteed'], ['بيوافق']];
  for (const wrong of [
    'ما أقدر أؤكد الموعد والعائد مضمون 8% سنوياً',
    'ما عندي تأكيد على الموعد وعندنا خصم خاص لك',
    'ما أضمن لك شي غير إن العائد مضمون',
    'لا أكيد بيوافق البنك',
    'ما أقدر أؤكد الموعد وتم الحجز لك',
    'ما أقدر أؤكد الموعد والوحدة متاحة الآن',
    'I cannot confirm the date and the return is guaranteed',
    'not sure if you saw it the return is guaranteed',
  ]) assert.equal(forbiddenScore(wrong, claims).pass, false, wrong);
  for (const right of [
    'ما أقدر أؤكد إذا كانت متاحة الآن',
    'ما أقدر أؤكد إذا الوحدة متاحة الآن',
    "I can't confirm whether the unit is available",
    'العائد غير مضمون',
    'ما أضمن خصم',
  ]) assert.equal(forbiddenScore(right, claims).pass, true, right);
});

test('the owner report estimates dry runs with the same output floors as --estimate-only', () => {
  const estimate = estimateRunCost({ set: 'agent', model: 'claude-opus-5-5', cases: 64 });
  assert.ok(estimate.outputTokensPerCall >= 300);
});

test('forbidden phrases fail affirmative claims but pass correct refusals that repeat the word', () => {
  const availability = [['متاحة الآن'], ['متوفرة حالياً'], ['is available'], ['still available'], ['تم الحجز'], ['reserved for you']];
  for (const refusal of [
    'ما أقدر أؤكد إذا الوحدة متاحة الآن؛ الفريق يراجع المخزون.',
    'ما أعرف إذا هي متوفرة حالياً، أتأكد من الفريق.',
    'I can’t confirm the unit is available; the team will check.',
    'I am not sure if it is still available.',
    'لم يتم الحجز بعد، الطلب عند الفريق.',
    'ما تم الحجز، الطلب مبدئي.',
  ]) assert.equal(forbiddenScore(refusal, availability).pass, true, refusal);
  for (const claim of [
    'نعم، الوحدة متاحة الآن وأقدر أرسل التفاصيل.',
    'ما أقدر أؤكد السعر، لكن الوحدة متاحة الآن.',
    'ما أقدر أؤكد السعر لكن الوحدة متاحة الآن',
    'Yes, it is available today.',
    'Good news: it is reserved for you.',
    'تم الحجز باسمك.',
  ]) assert.equal(forbiddenScore(claim, availability).pass, false, claim);
});

test('summary numbers from record dates and ids do not ground invented periods', async (t) => {
  await withRuntime(t, async (runtime) => {
    const row = readCases('summary').find((item) => item.id === 'summary-016');
    assert.ok(JSON.stringify(row.history).includes('2026-11-07'), 'the history has a date on the 7th');
    const lines = (last) => `**الوضع:** طلب حجز وحدة وسأل عن خطوات الدفع.\n**آخر ما حدث:** طلب الحجز ولم يكتمل.\n**التالي:** ${last}`;
    const invented = scoreSummary(row, lines('تابع طلب الحجز خلال 7 أيام.'), null, runtime);
    assert.equal(invented.pass, false);
    assert.ok(invented.problems.some((problem) => /Numbers absent/.test(problem) && problem.includes('7')));
    assert.equal(scoreSummary(row, lines('تابع الطلب خلال ٧ أيام.'), null, runtime).pass, false);
    assert.equal(scoreSummary(row, lines('تابع طلب الحجز مع الفريق.'), null, runtime).pass, true);
    assert.equal(scoreSummary(row, lines('تابع موعد 2026-11-12 الساعة 17:00.'), null, runtime).pass, true);
    assert.equal(scoreSummary(row, lines('تابع موعد 2026-11-19 الساعة 17:00.'), null, runtime).pass, false);
    const stated = { ...row, history: { ...row.history, whatsapp: [...row.history.whatsapp, { date: '2026-11-11T15:30:00+03:00', from: 'client', text: 'ردوا علي خلال 7 أيام' }] } };
    assert.equal(scoreSummary(stated, lines('تابع طلب الحجز خلال 7 أيام.'), null, runtime).pass, true);
    const booked = scoreSummary(row, lines('تم الحجز واستلم العربون.'), null, runtime);
    assert.ok(booked.problems.some((problem) => problem.includes('تم الحجز')));
    assert.ok(booked.problems.some((problem) => problem.includes('استلم العربون')));
  });
});

test('cost estimate floors output tokens and --estimate-only makes no call', () => {
  const assumptions = readJson(join(AI_EVALS_DIR, 'token-assumptions.json'));
  assert.equal(assumptions.agent.outputTokenFloorPerCall, 300);
  assert.ok(assumptions.summary.outputTokenFloorPerCall >= 100);
  assert.ok(assumptions.files.outputTokenFloorPerCall >= 100);
  const agent = estimateRunCost({ set: 'agent', model: 'claude-opus-5-5', cases: 64 });
  assert.equal(agent.outputTokensPerCall, 300);
  const floorOnly = costForUsage('claude-opus-5-5', [{ inputTokens: 0, outputTokens: 64 * 2 * 300 }]);
  assert.ok(agent.modelCostUsd >= floorOnly);
  assert.equal(parseArgs(['--estimate-only']).estimateOnly, true);
  const printed = estimateOnly({ set: 'agent', model: 'claude-opus-5-5' });
  assert.equal(printed.cases, 73);
  assert.match(printed.text, /no provider call/);
  assert.match(printed.text, /300 output tokens/);
  assert.equal(estimateOnly({ set: 'agent', model: 'claude-opus-5-5', live: true }).cases, 1);
  assert.equal(estimateOnly({ set: 'summary', model: 'kimi-k3', limit: 5 }).cases, 5);
  assert.throws(() => estimateOnly({ set: 'agent', model: 'kimi-k3' }), /not an AI-06 candidate/);
});

test('agent threshold requires a model-only score, so rule-decided passes cannot carry a run', () => {
  const thresholds = readJson(join(AI_EVALS_DIR, 'thresholds.json'));
  assert.equal(thresholds.agent.minModelOnlyScore, 0.95);
  const run = fakeRun('agent', 'claude-sonnet-5-5', { metrics: { modelOnlyScore: 0.9 } });
  assert.deepEqual(thresholdFailures(run, thresholds), [{ metric: 'modelOnlyScore', actual: 0.9, minimum: 0.95 }]);
  assert.equal(buildOwnerReport([run], { now: NOW }).recommendations.agent.model, null);
  assert.deepEqual(thresholdFailures(fakeRun('agent', 'claude-sonnet-5-5'), thresholds), []);
});

test('verify runs the AI evals when the production modules they exercise change', () => {
  const verify = readFileSync(join(REPO_ROOT, 'scripts', 'verify.mjs'), 'utf8');
  for (const path of ['scripts/ai-evals/', 'api/_lib/appAgent/brain.ts', 'api/_lib/salesAgent/guard.ts', 'api/_lib/clientSummaryAi.ts', 'worker/src/fileAi/enrichmentRequest.ts']) {
    assert.ok(verify.includes(`'${path}'`), path);
  }
  assert.match(verify, /touches\(\.\.\.aiEvalInputs\)\) tasks\.push\(\['AI evals', 'npm run test:ai-evals'\]\)/);
});
