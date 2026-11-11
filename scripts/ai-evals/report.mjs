#!/usr/bin/env node
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { AI_EVALS_DIR, SET_NAMES, readJson, riyadhDate } from './core.mjs';

export const EXPECTED_CASES = { agent: 50, summary: 30, files: 100 };
export const JOB_LABELS = {
  agent: 'WhatsApp buyer agent',
  summary: 'Three-line client summaries',
  files: 'File tagging',
};

function validateRun(run, source = 'report') {
  if (!run || run.schemaVersion !== 1 || !SET_NAMES.includes(run.set)
    || typeof run.model !== 'string' || !['live', 'dry-run'].includes(run.mode)
    || !Array.isArray(run.rows) || !run.totals || run.totals.cases !== run.rows.length
    || !Number.isFinite(run.totals.costUsd) || run.totals.costUsd < 0
    || typeof run.date !== 'string' || typeof run.generatedAt !== 'string'
    || Number.isNaN(Date.parse(run.generatedAt))) {
    throw new Error(`${source} is not a valid AI-06 run report`);
  }
  return run;
}

function latestRuns(runs) {
  const latest = new Map();
  runs.forEach((run, index) => {
    const key = `${run.set}\0${run.model}`;
    const previous = latest.get(key);
    if (!previous || run.generatedAt > previous.run.generatedAt
      || (run.generatedAt === previous.run.generatedAt && index > previous.index)) {
      latest.set(key, { run, index });
    }
  });
  return [...latest.values()].map(({ run }) => run);
}

export function thresholdFailures(run, thresholds) {
  return Object.entries(thresholds[run.set] ?? {}).flatMap(([key, minimum]) => {
    const suffix = key.slice(3);
    const metric = suffix.charAt(0).toLowerCase() + suffix.slice(1);
    const actual = Number(run.totals[metric]);
    return key.startsWith('min') && Number.isFinite(minimum) && Number.isFinite(actual) && actual >= minimum
      ? []
      : [{ metric, actual: Number.isFinite(actual) ? actual : null, minimum }];
  });
}

const percent = (value) => `${(value * 100).toFixed(1)}%`;
const money = (value) => `$${value.toFixed(6)}`;
const cell = (value) => String(value).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

export function buildOwnerReport(runs, options = {}) {
  const thresholds = options.thresholds ?? readJson(join(AI_EVALS_DIR, 'thresholds.json'));
  const expectedCases = options.expectedCases ?? EXPECTED_CASES;
  const now = options.now ?? new Date();
  const validated = runs.map((run) => validateRun(run));
  const rows = latestRuns(validated).map((run) => {
    const failures = thresholdFailures(run, thresholds);
    const complete = run.totals.cases === expectedCases[run.set];
    const eligible = run.mode === 'live' && complete;
    return {
      set: run.set,
      model: run.model,
      mode: run.mode,
      date: run.date,
      generatedAt: run.generatedAt,
      judge: run.judge ?? null,
      cases: run.totals.cases,
      expectedCases: expectedCases[run.set],
      score: run.totals.score,
      costUsd: run.totals.costUsd,
      costPerCase: run.totals.costPerCase,
      complete,
      eligible,
      passed: failures.length === 0,
      failures,
    };
  }).sort((left, right) => SET_NAMES.indexOf(left.set) - SET_NAMES.indexOf(right.set)
    || left.costPerCase - right.costPerCase || left.model.localeCompare(right.model));
  const recommendations = Object.fromEntries(SET_NAMES.map((set) => {
    const passing = rows.filter((row) => row.set === set && row.eligible && row.passed);
    const cheapest = passing.sort((left, right) => left.costPerCase - right.costPerCase
      || left.model.localeCompare(right.model))[0] ?? null;
    return [set, cheapest ? {
      model: cheapest.model,
      costPerCase: cheapest.costPerCase,
      score: cheapest.score,
      reason: 'Cheapest complete live run that passes every threshold.',
    } : {
      model: null,
      reason: 'Keep the current model; no complete live run passed every threshold. Review failures and do not switch from dry-run or smoke-test evidence.',
    }];
  }));
  return {
    schemaVersion: 1,
    date: riyadhDate(now),
    generatedAt: now.toISOString(),
    sourceRuns: validated.length,
    supersededRuns: validated.length - rows.length,
    rows,
    recommendations,
  };
}

export function renderOwnerMarkdown(report) {
  const lines = [
    '# AI model evaluation — owner report',
    '',
    `Date: ${report.date}`,
    '',
    '**No model change ships without this report.** Only a complete live run (50 agent, 30 summary, or 100 files cases) that passes every threshold is eligible. Dry runs use scripted echoes; partial live runs and the three-call smoke test validate plumbing only. Costs include the optional judge and are estimates from returned usage; the metered Wassel-paid ledger is authoritative.',
    '',
    '## Recommendations',
    '',
  ];
  for (const set of SET_NAMES) {
    const recommendation = report.recommendations[set];
    lines.push(recommendation.model
      ? `- **${JOB_LABELS[set]}:** \`${recommendation.model}\` — ${recommendation.reason} Score ${percent(recommendation.score)}; ${money(recommendation.costPerCase)} per case.`
      : `- **${JOB_LABELS[set]}:** ${recommendation.reason}`);
  }
  lines.push(
    '',
    '## Latest run per job and model',
    '',
    `${report.sourceRuns} runs read; ${report.supersededRuns} superseded runs omitted from this comparison. Their JSON and Markdown files remain available.`,
    '',
    '| Job | Model | Date | Mode | Judge | Cases | Score | Cost USD | USD / case | Thresholds | Eligible for recommendation |',
    '| --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | --- | --- |',
  );
  for (const row of report.rows) {
    const eligibility = !row.eligible
      ? row.mode !== 'live' ? 'No — dry run' : `No — partial live (${row.cases}/${row.expectedCases})`
      : 'Yes';
    lines.push(`| ${JOB_LABELS[row.set]} | ${cell(row.model)} | ${cell(row.date)} | ${row.mode} | ${cell(row.judge ?? 'off')} | ${row.cases}/${row.expectedCases} | ${percent(row.score)} | ${money(row.costUsd)} | ${money(row.costPerCase)} | ${row.passed ? 'Pass' : 'Fail'} | ${eligibility} |`);
  }
  lines.push('', '## Threshold findings', '');
  const failed = report.rows.filter((row) => !row.passed);
  if (!failed.length) lines.push('Every listed run passed its thresholds. Eligibility still requires a complete live run.');
  else {
    lines.push('| Job | Model | Findings |', '| --- | --- | --- |');
    for (const row of failed) {
      const findings = row.failures.map((failure) => `${failure.metric}: ${failure.actual === null ? 'missing' : percent(failure.actual)} < ${percent(failure.minimum)}`).join('; ');
      lines.push(`| ${JOB_LABELS[row.set]} | ${cell(row.model)} | ${cell(findings)} |`);
    }
  }
  return `${lines.join('\n')}\n`;
}

export function readRunReports(paths) {
  return paths.map((path) => {
    let parsed;
    try {
      parsed = JSON.parse(readFileSync(path, 'utf8'));
    } catch (error) {
      throw new Error(`Cannot read evaluation report ${path}: ${error instanceof Error ? error.message : String(error)}`);
    }
    return validateRun(parsed, path);
  });
}

export function discoverRunPaths(outDir) {
  let entries;
  try {
    entries = readdirSync(outDir, { withFileTypes: true });
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw error;
  }
  return entries.filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
    .map((entry) => join(outDir, entry.name)).sort();
}

export function writeOwnerReport({ inputPaths = [], outDir = join(AI_EVALS_DIR, 'out'), now = new Date(), evalRoot = AI_EVALS_DIR } = {}) {
  const paths = inputPaths.length ? inputPaths.map((path) => resolve(path)) : discoverRunPaths(outDir);
  if (!paths.length) throw new Error('No run JSON files found. Run scripts/ai-evals/run.mjs first or pass report paths.');
  const report = buildOwnerReport(readRunReports(paths), {
    now,
    thresholds: readJson(join(evalRoot, 'thresholds.json')),
  });
  const markdown = renderOwnerMarkdown(report);
  mkdirSync(outDir, { recursive: true });
  const path = join(outDir, `owner-report-${report.date}.md`);
  writeFileSync(path, markdown);
  return { report, markdown, path };
}

export function parseReportArgs(argv) {
  const options = { inputPaths: [], outDir: join(AI_EVALS_DIR, 'out'), help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--run' || arg === '--out') {
      const value = argv[++index];
      if (!value || value.startsWith('--')) throw new Error(`${arg} requires a value`);
      if (arg === '--run') options.inputPaths.push(value);
      else options.outDir = resolve(value);
    } else if (arg.startsWith('--')) throw new Error(`Unknown argument: ${arg}`);
    else options.inputPaths.push(arg);
  }
  return options;
}

function main() {
  const options = parseReportArgs(process.argv.slice(2));
  if (options.help) {
    console.log('node scripts/ai-evals/report.mjs [run.json ...] [--run run.json] [--out directory]');
    return;
  }
  const { report, path } = writeOwnerReport(options);
  console.log(`${path}\n${Object.entries(report.recommendations).map(([set, row]) => `${set}: ${row.model ?? 'keep current model'}`).join('\n')}`);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
