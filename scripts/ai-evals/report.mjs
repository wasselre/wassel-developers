#!/usr/bin/env node
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { AI_EVALS_DIR, SET_NAMES, canonicalModel, estimateRunCost, money, percent, readJson, riyadhDate } from './core.mjs';

export const EXPECTED_CASES = { agent: 73, summary: 30, files: 100 };
export const CURRENT_MODELS = { agent: 'claude-opus-5-5', summary: 'kimi-k3', files: 'claude-haiku-4-5' };
export const JOB_LABELS = {
  agent: 'WhatsApp buyer agent',
  summary: 'Three-line client summaries',
  files: 'File tagging',
};

function validateRun(run, source = 'report') {
  if (!run || ![1, 2].includes(run.schemaVersion) || !SET_NAMES.includes(run.set)
    || typeof run.model !== 'string' || !['live', 'dry-run'].includes(run.mode)
    || !Array.isArray(run.rows) || !run.totals || run.totals.cases !== run.rows.length
    || !Number.isFinite(run.totals.costUsd) || run.totals.costUsd < 0
    || typeof run.date !== 'string' || typeof run.generatedAt !== 'string'
    || Number.isNaN(Date.parse(run.generatedAt))
    || (run.mode === 'live' && (run.liveCompany !== 'test' || run.payer !== 'wassel'))) {
    throw new Error(`${source} is not a valid AI-06 run report`);
  }
  return { ...run, model: canonicalModel(run.model) ?? run.model, judge: run.judge ? canonicalModel(run.judge) ?? run.judge : null };
}

export function latestRuns(runs, { completeLiveOnly = false } = {}) {
  const latest = new Map();
  runs.forEach((run, index) => {
    if (completeLiveOnly && (run.mode !== 'live' || run.complete !== true)) return;
    const key = `${run.set}\0${run.model}\0${completeLiveOnly ? 'live' : run.mode}`;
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

const cell = (value) => String(value).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
const signedMoney = (value) => `${value >= 0 ? '+' : '−'}${money(Math.abs(value))}`;

export function buildOwnerReport(runs, options = {}) {
  const thresholds = options.thresholds ?? readJson(join(AI_EVALS_DIR, 'thresholds.json'));
  const expectedCases = options.expectedCases ?? EXPECTED_CASES;
  const now = options.now ?? new Date();
  const validated = runs.map((run) => validateRun(run));
  const decisionRuns = latestRuns(validated, { completeLiveOnly: true });
  const displayRuns = latestRuns(validated);
  const comparedRuns = [...displayRuns, ...decisionRuns.filter((run) => !displayRuns.includes(run))];
  const rows = comparedRuns.map((run) => {
    const failures = thresholdFailures(run, thresholds);
    const complete = run.complete === true;
    const eligible = run.mode === 'live' && complete && run.set !== 'files'
      && decisionRuns.includes(run);
    const modelCostUsd = run.totals.modelCostUsd ?? run.totals.costUsd;
    const judgeCostUsd = run.totals.judgeCostUsd ?? 0;
    const dryEstimate = run.mode === 'dry-run' ? estimateRunCost({ set: run.set, model: run.model, cases: run.totals.cases, judge: run.judge ?? null }) : null;
    const baseline = decisionRuns.find((candidate) => candidate.set === run.set && candidate.model === CURRENT_MODELS[run.set]);
    const baselineCost = baseline ? (baseline.totals.modelCostUsd ?? baseline.totals.costUsd) / baseline.totals.cases : null;
    return {
      set: run.set,
      model: run.model,
      currentModel: CURRENT_MODELS[run.set],
      mode: run.mode,
      date: run.date,
      generatedAt: run.generatedAt,
      judge: run.judge ?? null,
      cases: run.totals.cases,
      expectedCases: expectedCases[run.set],
      score: run.totals.score,
      modelOnlyScore: run.totals.modelOnlyScore ?? null,
      ruleDecidedCases: run.totals.ruleDecidedCases ?? null,
      costUsd: run.mode === 'dry-run' ? 0 : modelCostUsd,
      // A dry run's scripted replies are short, so its estimate uses the same floors as --estimate-only.
      estimatedCostUsd: run.mode === 'dry-run' ? dryEstimate.modelCostUsd : modelCostUsd,
      judgeCostUsd: run.mode === 'dry-run' ? 0 : judgeCostUsd,
      estimatedJudgeCostUsd: judgeCostUsd,
      costPerCase: run.mode === 'dry-run' ? 0 : modelCostUsd / run.totals.cases,
      estimatedCostPerCase: (run.mode === 'dry-run' ? dryEstimate.modelCostUsd : modelCostUsd) / run.totals.cases,
      judgeCostPerCase: run.mode === 'dry-run' ? 0 : judgeCostUsd / run.totals.cases,
      baselineCostPerCase: baselineCost,
      differencePerCase: baselineCost === null ? null : modelCostUsd / run.totals.cases - baselineCost,
      differencePercent: baselineCost ? (modelCostUsd / run.totals.cases / baselineCost - 1) * 100 : null,
      complete,
      eligible,
      retainedForDecision: !displayRuns.includes(run),
      evidenceKind: run.evidenceKind ?? (run.set === 'files' ? 'text-only' : 'synthetic-conversations'),
      stopReason: run.stopReason ?? null,
      passed: failures.length === 0,
      failures,
    };
  }).sort((left, right) => SET_NAMES.indexOf(left.set) - SET_NAMES.indexOf(right.set)
    || left.estimatedCostPerCase - right.estimatedCostPerCase || left.model.localeCompare(right.model));
  for (const set of SET_NAMES) {
    if (!rows.some((row) => row.set === set)) rows.push({
      set, model: CURRENT_MODELS[set], currentModel: CURRENT_MODELS[set], noRuns: true,
      mode: null, cases: 0, expectedCases: expectedCases[set], score: null, eligible: false,
    });
  }
  const recommendations = Object.fromEntries(SET_NAMES.map((set) => {
    if (set === 'files') return [set, { model: null, reason: 'text-only — not eligible for a recommendation', evidenceKind: 'text-only' }];
    const live = decisionRuns.filter((run) => run.set === set);
    const judgeSettings = new Set(live.map((run) => run.judge ?? 'off'));
    if (judgeSettings.size > 1) return [set, { model: null, reason: 'Keep the current model; complete live runs used different judge settings, so no recommendation is allowed.' }];
    const passing = rows.filter((row) => row.set === set && row.eligible && row.passed);
    const cheapest = passing.sort((left, right) => left.estimatedCostPerCase - right.estimatedCostPerCase
      || left.model.localeCompare(right.model))[0] ?? null;
    return [set, cheapest ? {
      model: cheapest.model,
      costPerCase: cheapest.costPerCase,
      score: cheapest.score,
      reason: 'Cheapest latest complete live run that passes every threshold; model cost only, judge cost excluded.',
    } : {
      model: null,
      reason: live.length
        ? 'Keep the current model; no complete live run passed every threshold. Review failures and do not switch from dry-run or smoke-test evidence.'
        : 'No live runs yet. Keep the current model; dry runs and smoke tests are not recommendation evidence.',
    }];
  }));
  const summary = SET_NAMES.map((set) => `${JOB_LABELS[set]}: ${recommendations[set].model ?? `keep ${CURRENT_MODELS[set]}`}`).join('; ') + '.';
  return {
    schemaVersion: 2,
    date: riyadhDate(now),
    generatedAt: now.toISOString(),
    sourceRuns: validated.length,
    supersededRuns: validated.length - latestRuns(validated).length,
    rows,
    recommendations,
    summary,
  };
}

export function renderOwnerMarkdown(report) {
  const lines = [
    '# AI model evaluation — owner report',
    '',
    report.summary,
    '',
    `Date: ${report.date}`,
    '',
    '**No model change ships without this report.** Recommendations use only the latest complete live run per job and model. Later dry runs, partial live runs and smoke tests never replace that evidence. Judge cost is reported separately and excluded from the cheapest-model comparison.',
    '',
    '## Recommendations and today’s models',
    '',
  ];
  for (const set of SET_NAMES) {
    const recommendation = report.recommendations[set];
    lines.push(`- **${JOB_LABELS[set]} — today’s model: \`${CURRENT_MODELS[set]}\`.** ${recommendation.model ? `Recommend \`${recommendation.model}\` — ${recommendation.reason} Score ${percent(recommendation.score)}; ${money(recommendation.costPerCase)} per case.` : recommendation.reason}`);
  }
  lines.push(
    '',
    '## Latest run per job, model and mode',
    '',
    `${report.sourceRuns} runs read; ${report.supersededRuns} superseded runs omitted from this comparison. Their JSON and Markdown files remain available. “No live runs yet” means no complete live evidence supports a change.`,
    '',
    '| Job | Model | Date | Mode | Judge | Cases | Score | Model-only | Rule-decided | Model cost | Judge cost | USD / case | Difference vs today | Thresholds | Eligible for recommendation |',
    '| --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- | --- |',
  );
  for (const row of report.rows) {
    if (row.noRuns) {
      lines.push(`| ${JOB_LABELS[row.set]} | ${cell(row.model)} (today) | — | no runs yet | — | 0/${row.expectedCases} | — | — | — | — | — | — | — | — | No |`);
      continue;
    }
    const eligibility = row.set === 'files'
      ? 'text-only — not eligible for a recommendation'
      : !row.eligible
        ? row.mode !== 'live' ? 'No — dry run' : `No — partial live (${row.cases}/${row.expectedCases})`
        : 'Yes';
    const cost = row.mode === 'dry-run' ? `$0 (estimate ${money(row.estimatedCostUsd)})` : money(row.costUsd);
    const judge = row.mode === 'dry-run' ? `$0 (estimate ${money(row.estimatedJudgeCostUsd)})` : money(row.judgeCostUsd);
    const perCase = row.mode === 'dry-run' ? `$0 (estimate ${money(row.estimatedCostPerCase)})` : money(row.costPerCase);
    const difference = row.differencePerCase === null ? 'No live comparison' : `${signedMoney(row.differencePerCase)} / case (${row.differencePercent >= 0 ? '+' : ''}${row.differencePercent.toPrecision(4)}%)`;
    lines.push(`| ${JOB_LABELS[row.set]} | ${cell(row.model)}${row.model === row.currentModel ? ' (today)' : ''} | ${cell(row.date)} | ${row.mode} | ${cell(row.judge ?? 'off')} | ${row.cases}/${row.expectedCases} | ${percent(row.score)} | ${row.modelOnlyScore === null ? '—' : percent(row.modelOnlyScore)} | ${row.ruleDecidedCases ?? '—'} | ${cost} | ${judge} | ${perCase} | ${difference} | ${row.passed ? 'Pass' : 'Fail'} | ${eligibility} |`);
  }
  lines.push('', '## Threshold findings', '');
  const failed = report.rows.filter((row) => !row.noRuns && !row.passed);
  if (!failed.length) lines.push('Every listed run passed its thresholds. Eligibility still requires a complete live run and consistent judge settings.');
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
  const path = join(outDir, `owner-report-${report.date}-${now.toISOString().replace(/[:.]/g, '-')}.md`);
  writeFileSync(path, markdown, { flag: 'wx' });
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
