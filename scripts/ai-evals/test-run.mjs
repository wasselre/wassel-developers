import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import test from 'node:test';
import {
  AI_EVALS_DIR, CANDIDATES, REPO_ROOT, anthropicUsage, assertLiveTestCompany, assertRunGuards,
  costForUsage, createDryProvider, forbiddenScore, readCases, readJson,
} from './core.mjs';
import { buildSets } from './fixtures.mjs';
import { createLiveProvider } from './provider.mjs';
import {
  EXPECTED_CASES, buildOwnerReport, renderOwnerMarkdown, thresholdFailures, writeOwnerReport,
} from './report.mjs';
import { parseArgs, runEvaluation } from './run.mjs';

const NOW = new Date('2026-11-12T09:00:00.000Z');
const DRY_MODELS = {
  agent: 'claude-opus-5-5',
  summary: 'kimi-k3',
  files: 'claude-haiku-5-5',
};

function temporaryDirectory(t) {
  const directory = mkdtempSync(join(tmpdir(), 'ai-evals-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function fakeRun(set, model, {
  mode = 'live', cases = EXPECTED_CASES[set], costUsd = 1, score = 1,
  generatedAt = '2026-11-12T09:00:00.000Z', metrics = {},
} = {}) {
  const defaults = set === 'agent'
    ? { guardPassRate: 1, factRecall: 1, handoverAccuracy: 1, noInventionRate: 1 }
    : set === 'summary'
      ? { formatPassRate: 1, factRecall: 1, noInventionRate: 1 }
      : { tagPrecision: 1, tagRecall: 1, exactCaseRate: 1 };
  return {
    schemaVersion: 1,
    set,
    model,
    mode,
    date: '2026-11-12',
    generatedAt,
    judge: null,
    liveCompany: mode === 'live' ? 'test' : null,
    payer: mode === 'live' ? 'wassel' : null,
    totals: {
      cases,
      score,
      ...defaults,
      ...metrics,
      costUsd,
      costPerCase: costUsd / cases,
    },
    rows: Array.from({ length: cases }, (_, index) => ({ id: `synthetic-${index + 1}` })),
  };
}

for (const set of Object.keys(EXPECTED_CASES)) {
  test(`dry-run ${set} produces a fully scored Markdown table without provider attempts`, async (t) => {
    const outDir = temporaryDirectory(t);
    const model = DRY_MODELS[set];
    const result = await runEvaluation({ set, model, dryRun: true, live: false, env: {}, outDir, now: NOW });
    const expected = EXPECTED_CASES[set];
    assert.equal(result.providerAttempts, 0);
    assert.equal(result.report.mode, 'dry-run');
    assert.equal(result.report.payer, null);
    assert.equal(result.report.totals.cases, expected);
    assert.equal(result.report.totals.score, 1);
    assert.equal(result.report.rows.length, expected);
    assert.ok(result.report.totals.costUsd > 0);
    assert.ok(result.report.rows.every((row) => row.result.pass));
    assert.match(result.markdown, /\| Model \| Cases \|/);
    assert.match(result.markdown, /Dry-run only/);
    assert.match(result.markdown, /actual provider spend is \$0/);
    assert.equal(basename(result.paths.markdown), `${set}-${model}-2026-11-12.md`);
    assert.ok(existsSync(result.paths.markdown));
    assert.ok(existsSync(result.paths.json));
    assert.equal(readFileSync(result.paths.markdown, 'utf8'), result.markdown);
    assert.deepEqual(JSON.parse(readFileSync(result.paths.json, 'utf8')), result.report);
  });
}

test('static sets match their deterministic generators and closed file vocabulary', () => {
  const generated = buildSets();
  const catalog = readJson(join(AI_EVALS_DIR, 'sets', 'catalog.json'));
  const fileConfig = readJson(join(REPO_ROOT, 'config', 'file-ai.json'));
  assert.equal(catalog.projects.length, 3);
  assert.equal(catalog.units.length, 12);
  for (const [set, expected] of Object.entries(EXPECTED_CASES)) {
    const rows = readCases(set);
    assert.equal(rows.length, expected);
    assert.equal(new Set(rows.map((row) => row.id)).size, expected);
    assert.deepEqual(rows, generated[set]);
    assert.equal(DRY_MODELS[set], CANDIDATES[set].find((model) => model === DRY_MODELS[set]));
  }
  for (const row of readCases('agent')) {
    assert.ok(row.messages.length > 0);
    assert.ok(row.expected.behavior);
    assert.ok(row.checks);
  }
  for (const row of readCases('summary')) {
    assert.ok(Array.isArray(row.history.calls));
    assert.ok(Array.isArray(row.history.chats));
    assert.ok(Array.isArray(row.history.tasks));
    assert.ok(Array.isArray(row.history.notes));
    assert.ok(row.expected.facts.length > 0);
    assert.ok(Array.isArray(row.expected.forbidden_inventions));
  }
  const vocabulary = fileConfig.metadata.proposedVocabularyValues;
  for (const row of readCases('files')) {
    assert.ok(row.synthetic_text);
    assert.equal(typeof row.ocr_text, 'string');
    for (const [field, values] of Object.entries(vocabulary)) {
      assert.ok(values.includes(row.expected_tags[field]), `${row.id}: ${field} is outside the file vocabulary`);
    }
    assert.ok(row.expected_tags.subjects.every((subject) => fileConfig.metadata.proposedSceneSubjects.includes(subject)));
    if (row.metadata.kind === 'image' || row.metadata.kind === 'video') assert.ok(row.placeholder_description);
  }
});

test('runner refuses live mode without both gates', async (t) => {
  const outDir = temporaryDirectory(t);
  const options = { set: 'summary', model: 'kimi-k3', live: true, dryRun: false, limit: 1, env: {}, outDir };
  await assert.rejects(runEvaluation(options), /AI_EVALS_LIVE=1/);
  assert.throws(() => assertRunGuards(options), /AI_EVALS_LIVE=1/);
  assert.equal(assertRunGuards({ ...options, env: { AI_EVALS_LIVE: '1' } }), true);
  assert.throws(() => parseArgs(['--live', '--dry-run']), /not both/);
  assert.throws(() => parseArgs(['--dry-run', '--live']), /not both/);
  assert.equal(parseArgs(['--set', 'agent', '--model', 'claude-opus-5-5']).dryRun, true);
});

test('runner enforces the paid limit guard and live test-company binding', async (t) => {
  const outDir = temporaryDirectory(t);
  const options = {
    set: 'summary', model: 'kimi-k3', live: true, dryRun: false, limit: 6,
    env: { AI_EVALS_LIVE: '1' }, outDir,
  };
  await assert.rejects(runEvaluation(options), /--allow-paid/);
  assert.equal(assertRunGuards({ ...options, allowPaid: true }), true);
  assert.equal(assertRunGuards({ ...options, limit: 5 }), true);
  assert.throws(() => assertRunGuards({ ...options, limit: 0, allowPaid: true }), /positive integer/);
  const registry = readJson(join(REPO_ROOT, 'fleet', 'companies.json'));
  const testRef = registry.companies.test.ref;
  const env = {
    APP_PROJECT_REF: testRef,
    SUPABASE_URL: `https://${testRef}.supabase.co`,
    SUPABASE_SERVICE_ROLE_KEY: 'fake-local-test-credential',
  };
  assert.equal(assertLiveTestCompany(env).slug, 'test');
  assert.throws(() => assertLiveTestCompany({ ...env, APP_PROJECT_REF: 'fake-local-1' }), /registered test company/);
  assert.throws(() => assertLiveTestCompany({ ...env, SUPABASE_URL: 'https://fake-local-1.supabase.co' }), /registered test company/);
  assert.throws(() => assertLiveTestCompany({ ...env, SUPABASE_SERVICE_ROLE_KEY: '' }), /service credentials/);
});

test('punctuation-only forbidden alternatives cannot match every output', () => {
  assert.equal(forbiddenScore('رد عادي بلا علامات ترقيم', [['!!!']]).pass, true);
  assert.equal(forbiddenScore('رد غير مقبول !!!', [['!!!']]).pass, false);
  assert.equal(forbiddenScore('clean output', [['...'], ['؟؟؟']]).pass, true);
});

test('Haiku pricing uses the lower band at 100000 prompt tokens and upper band above it', () => {
  const usage = (inputTokens) => [{ inputTokens, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }];
  assert.ok(Math.abs(costForUsage('claude-haiku-5-5', usage(100_000)) - 0.01) < 1e-12);
  assert.ok(Math.abs(costForUsage('claude-haiku-5-5', usage(100_001)) - 0.0500005) < 1e-12);
  const cached = [{ inputTokens: 60_000, outputTokens: 0, cacheReadTokens: 40_000, cacheWriteTokens: 1 }];
  assert.ok(Math.abs(costForUsage('claude-haiku-5-5', cached) - 0.032000625) < 1e-12);
  const event = [{ inputTokens: 1000, outputTokens: 100, cacheReadTokens: 0, cacheWriteTokens: 0 }];
  assert.equal(costForUsage('claude-haiku-4-5-20251001', event), costForUsage('claude-haiku-4-5', event));
});

test('optional dry judge is rescored and priced without provider attempts', async (t) => {
  const outDir = temporaryDirectory(t);
  const result = await runEvaluation({
    set: 'summary', model: 'kimi-k3', judge: 'claude-haiku-5-5', limit: 1,
    dryRun: true, live: false, env: {}, outDir, now: NOW,
  });
  assert.equal(result.providerAttempts, 0);
  assert.equal(result.report.judge, 'claude-haiku-5-5');
  assert.equal(result.report.rows[0].result.metrics.judgePass, true);
  assert.equal(result.report.rows[0].usage.length, 2);
  assert.equal(result.report.rows[0].usage[1].model, 'claude-haiku-5-5');
  const expectedCost = result.report.rows[0].usage.reduce((sum, event) => sum + costForUsage(event.model, [event]), 0);
  assert.ok(Math.abs(result.report.totals.costUsd - expectedCost) < 1e-12);
  const fake = createDryProvider();
  const verdict = await fake.judge('claude-haiku-5-5', { id: 'fake' }, { system: 'judge', user: '{}' });
  assert.equal(verdict.pass, true);
});

test('owner report chooses the cheapest complete live model passing every threshold', () => {
  const runs = [
    fakeRun('agent', 'claude-sonnet-5-5', { costUsd: 5, generatedAt: '2026-11-12T10:00:00.000Z' }),
    fakeRun('agent', 'claude-opus-5-5', { costUsd: 10, generatedAt: '2026-11-12T09:00:00.000Z' }),
    fakeRun('agent', 'claude-sonnet-5-5', { cases: 3, costUsd: 0.001, generatedAt: '2026-11-12T08:00:00.000Z' }),
    fakeRun('summary', 'claude-sonnet-5-5', { costUsd: 6 }),
    fakeRun('summary', 'claude-haiku-5-5', { costUsd: 3 }),
    fakeRun('summary', 'kimi-k3', { costUsd: 1, score: 0.5 }),
    fakeRun('files', 'claude-haiku-5-5', { mode: 'dry-run', costUsd: 0 }),
    fakeRun('files', 'claude-haiku-4-5', { cases: 3, costUsd: 0.001 }),
  ];
  const report = buildOwnerReport(runs, { now: NOW });
  assert.equal(report.recommendations.agent.model, 'claude-sonnet-5-5');
  assert.equal(report.recommendations.agent.costPerCase, 0.1);
  assert.equal(report.recommendations.summary.model, 'claude-haiku-5-5');
  assert.equal(report.recommendations.summary.costPerCase, 0.1);
  assert.equal(report.recommendations.files.model, null);
  assert.equal(report.sourceRuns, runs.length);
  assert.equal(report.supersededRuns, 1);
  assert.equal(report.rows.find((row) => row.set === 'files' && row.mode === 'dry-run').eligible, false);
  assert.equal(report.rows.find((row) => row.set === 'files' && row.mode === 'live').eligible, false);
  assert.equal(report.rows.find((row) => row.set === 'summary' && row.model === 'kimi-k3').passed, false);
  const markdown = renderOwnerMarkdown(report);
  assert.match(markdown, /No model change ships without this report/);
  assert.match(markdown, /No — dry run/);
  assert.match(markdown, /No — partial live \(3\/100\)/);
  assert.match(markdown, /WhatsApp buyer agent:\*\* `claude-sonnet-5-5`/);
});

test('owner report never promotes a dry run or a three-case smoke test', async (t) => {
  const directory = temporaryDirectory(t);
  const runs = [
    fakeRun('agent', 'claude-sonnet-5-5', { mode: 'dry-run', costUsd: 0 }),
    fakeRun('summary', 'kimi-k3', { cases: 3, costUsd: 0.01 }),
    fakeRun('files', 'claude-haiku-5-5', { mode: 'dry-run', costUsd: 0 }),
  ];
  const report = buildOwnerReport(runs, { now: NOW });
  assert.ok(Object.values(report.recommendations).every((recommendation) => recommendation.model === null));
  assert.ok(report.rows.every((row) => !row.eligible));
  const inputPaths = runs.map((run, index) => {
    const path = join(directory, `run-${index}.json`);
    writeFileSync(path, JSON.stringify(run));
    return path;
  });
  const written = writeOwnerReport({ inputPaths, outDir: directory, now: NOW });
  assert.equal(basename(written.path), 'owner-report-2026-11-12.md');
  assert.match(readFileSync(written.path, 'utf8'), /Keep the current model/);
});

test('threshold checks reject a failed safety metric even when the overall score passes', () => {
  const run = fakeRun('agent', 'claude-sonnet-5-5', { metrics: { noInventionRate: 0.99 } });
  const failures = thresholdFailures(run, readJson(join(AI_EVALS_DIR, 'thresholds.json')));
  assert.deepEqual(failures, [{ metric: 'noInventionRate', actual: 0.99, minimum: 1 }]);
  assert.equal(buildOwnerReport([run], { now: NOW }).recommendations.agent.model, null);
});

test('Anthropic adapter handles the documented refusal fixture through a fake metered wrapper', async () => {
  const refusalFixture = {
    id: 'msg_01XFUDYJgAACzvnptvVoYEL',
    type: 'message',
    role: 'assistant',
    model: 'claude-fable-5',
    content: [],
    stop_reason: 'refusal',
    stop_details: {
      type: 'refusal',
      category: 'cyber',
      explanation: 'This request was declined because it could enable cyber harm.',
    },
    usage: { input_tokens: 412, output_tokens: 0 },
  };
  let metering;
  let attempts = 0;
  const runtime = {
    trackedAnthropic(_client, options) {
      metering = options;
      return { messages: { create: async () => refusalFixture } };
    },
  };
  const provider = createLiveProvider({
    set: 'summary', model: 'claude-sonnet-5-5', runtime,
    env: { APP_ANTHROPIC_API_KEY: 'fake-local-provider-key' }, canCall: () => { attempts += 1; },
  });
  await assert.rejects(provider.summary({ id: 'contract-only' }, { system: 'test', user: 'test' }), /Model stopped: refusal/);
  assert.equal(attempts, 1);
  assert.equal(metering.meta.wassel_own, 'true');
  assert.equal(metering.meta.run_kind, 'operator_script');
  assert.equal(metering.meta.ai_eval_case, 'contract-only');
  assert.equal(metering.callSite, 'scripts/ai-evals');
  assert.deepEqual(provider.events, [{ inputTokens: 412, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, model: 'claude-sonnet-5-5' }]);
  assert.deepEqual(anthropicUsage(refusalFixture.usage), { inputTokens: 412, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 });
});
