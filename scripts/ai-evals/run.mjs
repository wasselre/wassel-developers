#!/usr/bin/env node
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createServer } from 'vite';
import {
  AI_EVALS_DIR, REPO_ROOT, agentContext, assertLiveTestCompany, assertRunGuards, assertSetsReviewed,
  canonicalModel, costForUsage, createDryProvider, failedCaseResult, judgeRequest, readCases, readJson,
  renderRunMarkdown, riyadhDate, safeModel, scoreAgent, scoreFiles, scoreSummary, summarize,
} from './core.mjs';

export async function loadRuntime(server) {
  const [brain, guard, settings, summary, usage, capability, timeline, enrichment] = await Promise.all([
    server.ssrLoadModule('/api/_lib/appAgent/brain.ts'),
    server.ssrLoadModule('/api/_lib/salesAgent/guard.ts'),
    server.ssrLoadModule('/src/lib/whatsappAgent/settings.ts'),
    server.ssrLoadModule('/api/_lib/clientSummaryAi.ts'),
    server.ssrLoadModule('/api/_lib/aiUsage.ts'),
    server.ssrLoadModule('/src/lib/isolation/clientSummary.ts'),
    server.ssrLoadModule('/src/lib/clientSummary/timelineFacts.ts'),
    server.ssrLoadModule('/worker/src/fileAi/enrichmentRequest.ts'),
  ]);
  return {
    planAgentTurn: brain.planAgentTurn,
    languageOf: brain.languageOf,
    numbersInText: guard.numbersInText,
    groundedNumbers: guard.groundedNumbers,
    spokenAmounts: guard.spokenAmounts,
    DEFAULT_ASSISTANT_SETTINGS: settings.DEFAULT_ASSISTANT_SETTINGS,
    SYSTEM_PROMPT: summary.SYSTEM_PROMPT,
    summaryUserContent: summary.summaryUserContent,
    trackedAnthropic: usage.trackedAnthropic,
    trackOpenAiCompat: usage.trackOpenAiCompat,
    clientSummaryCapability: capability.clientSummaryCapability,
    fitFacts: timeline.fitFacts,
    buildEnrichmentRequest: enrichment.buildEnrichmentRequest,
  };
}

export function fileRequest(caseRow, config, runtime) {
  const vocabulary = config.metadata.proposedVocabularyValues;
  const rows = (field) => vocabulary[field].map((value) => ({ value, label_ar: value }));
  const applicable = config.metadata.proposedSceneSubjects.map((value) => ({ value, label_ar: value }));
  const evidence = [
    `بيانات الملف التقنية: ${JSON.stringify(caseRow.metadata)}`,
    `النص المستخرج: ${caseRow.synthetic_text}`,
    `النص المقروء داخل الملف: ${caseRow.ocr_text || 'لا يوجد'}`,
    caseRow.placeholder_description ? `وصف بصري نصي: ${caseRow.placeholder_description}` : null,
  ].filter(Boolean).join('\n');
  return runtime.buildEnrichmentRequest({
    kind: caseRow.metadata.kind,
    applicable,
    natureRows: rows('asset_nature'),
    acqRows: rows('acquisition_source'),
    rightsRows: rows('usage_rights'),
    stateRows: rows('production_state'),
    pcatRows: rows('primary_category'),
    transcript: evidence,
    blocks: [],
  });
}

export function summaryRequest(caseRow, runtime) {
  return {
    system: runtime.SYSTEM_PROMPT,
    user: runtime.summaryUserContent('ar', runtime.fitFacts(caseRow.history), 'full'),
  };
}

function costRows(model, events) {
  const costs = { modelCostUsd: 0, judgeCostUsd: 0 };
  for (const event of events) costs[event.role === 'judge' ? 'judgeCostUsd' : 'modelCostUsd'] += costForUsage(event.model ?? model, [event]);
  return costs;
}

export function estimateRunCost({ set, model, cases, judge = null, evalRoot = AI_EVALS_DIR }) {
  const assumptions = readJson(join(evalRoot, 'token-assumptions.json'))[set];
  const count = typeof cases === 'number' ? cases : cases.length;
  const calls = count * assumptions.modelCallsPerCase;
  const outputPerCall = Math.max(assumptions.expectedOutputTokensPerCall, assumptions.outputTokenFloorPerCall ?? 0);
  const events = [{ inputTokens: Math.ceil(calls * assumptions.meanModelInputTokens), outputTokens: Math.ceil(calls * outputPerCall) }];
  const modelCostUsd = costForUsage(model, events);
  const judgeCostUsd = judge ? costForUsage(judge, [{ inputTokens: Math.ceil(count * assumptions.meanJudgeInputTokens), outputTokens: count * 500 }]) : 0;
  return { modelCostUsd, judgeCostUsd, costUsd: modelCostUsd + judgeCostUsd, cases: count, calls, outputTokensPerCall: outputPerCall, assumptions };
}

// Prints what a run would cost and returns without starting Vite or any provider.
export function estimateOnly({ set, model, judge = null, limit = null, live = false, evalRoot = AI_EVALS_DIR }) {
  assertRunGuards({ set, model, judge, limit, live: false, dryRun: true, env: {} });
  const available = readCases(set, evalRoot).length;
  const defaultLimit = live ? set === 'agent' ? 1 : 3 : available;
  const cases = Math.min(available, limit ?? defaultLimit);
  const estimate = estimateRunCost({ set, model, cases, judge, evalRoot });
  const text = `Estimate only, no provider call: ${set}/${canonicalModel(model)} ${cases} case(s), ${estimate.calls} model call(s) at ${estimate.assumptions.meanModelInputTokens} input + ${estimate.outputTokensPerCall} output tokens each: $${estimate.costUsd.toPrecision(4)} (model $${estimate.modelCostUsd.toPrecision(4)}; judge $${estimate.judgeCostUsd.toPrecision(4)}).`;
  return { ...estimate, text };
}

function stopError(message, reason) {
  return Object.assign(new Error(message), { evalStop: true, reason });
}

export async function runEvaluation(options = {}) {
  const {
    set, model, judge = null, limit = null, live = false, dryRun = !live,
    allowPaid = false, maxUsd = null, env = process.env, root = REPO_ROOT, evalRoot = AI_EVALS_DIR,
    outDir = join(evalRoot, 'out'), now = new Date(), providerFactory = null, onEstimate = null,
  } = options;
  const canonical = canonicalModel(model);
  assertRunGuards({ set, model, judge, limit, live, dryRun, allowPaid, maxUsd, env });
  if (live) {
    assertLiveTestCompany(env, root);
    assertSetsReviewed(evalRoot);
  }

  const allCases = readCases(set, evalRoot);
  const defaultLimit = live ? set === 'agent' ? 1 : 3 : allCases.length;
  const selected = allCases.slice(0, limit ?? defaultLimit);
  const estimate = estimateRunCost({ set, model, cases: selected.length, judge, evalRoot });
  if (live) onEstimate?.(estimate);
  if (live && maxUsd !== null && estimate.costUsd > maxUsd) {
    onEstimate?.({ ...estimate, warning: 'The conservative estimate exceeds --max-usd; the run will stop before a call that crosses the ceiling.' });
  }
  const catalog = set === 'agent' ? readJson(join(evalRoot, 'sets', 'catalog.json')) : null;
  const fileConfig = set === 'files' ? readJson(join(root, 'config', 'file-ai.json')) : null;
  const server = await createServer({
    root,
    configFile: false,
    envFile: false,
    logLevel: 'silent',
    resolve: { alias: { '@': resolve(root, 'src') } },
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true },
    appType: 'custom',
  });
  let attempts = 0;
  let stopReason = null;
  let halted = null;
  try {
    const runtime = await loadRuntime(server);
    const halt = (error) => {
      stopReason = error.reason;
      halted = error;
      throw error;
    };
    const canCall = ({ servedModel = model, inputCharacters = 0, maxOutputTokens = 1500 } = {}) => {
      if (!allowPaid && attempts >= 3) halt(stopError('Live provider-attempt cap reached (3). Claude may run only the approved smoke test; larger paid work requires --allow-paid.', 'attempt-cap'));
      const reserved = costForUsage(servedModel, [{ inputTokens: Math.max(1, Math.ceil(inputCharacters / 2)), outputTokens: maxOutputTokens }]);
      if (live && maxUsd !== null && costRows(model, provider.events).modelCostUsd + costRows(model, provider.events).judgeCostUsd + reserved > maxUsd) {
        halt(stopError(`Estimated next call would exceed --max-usd ${maxUsd}; stopped before that call.`, 'budget-cap'));
      }
      attempts += 1;
    };
    const provider = providerFactory
      ? providerFactory({ set, model: canonical, runtime, env, canCall })
      : live
        ? (await import('./provider.mjs')).createLiveProvider({ set, model: canonical, runtime, env, canCall })
        : createDryProvider();
    const rows = [];
    for (const caseRow of selected) {
      const before = provider.events.length;
      let result;
      let plan = null;
      let output = null;
      let request = null;
      try {
        if (set === 'agent') {
          const context = agentContext(caseRow, catalog, runtime);
          plan = await runtime.planAgentTurn(context, (agentRequest) => {
            request = agentRequest;
            return provider.agent(caseRow, agentRequest);
          }, { rounds: 7, deadlineMs: 85_000 });
          result = scoreAgent(caseRow, plan, null, runtime);
        } else if (set === 'summary') {
          request = summaryRequest(caseRow, runtime);
          output = await provider.summary(caseRow, request);
          if (typeof output !== 'string' || !output.trim()) throw new Error('Summary returned an empty or non-text response');
          result = scoreSummary(caseRow, output, null, runtime);
        } else {
          request = fileRequest(caseRow, fileConfig, runtime);
          output = await provider.files(caseRow, request);
          if (!output || typeof output !== 'object' || Array.isArray(output)) throw new Error('File response is not a metadata object');
          result = scoreFiles(caseRow, output, null);
        }
        if (halted) throw halted;
        if (judge) {
          const verdict = await provider.judge(judge, caseRow, judgeRequest(set, caseRow, result));
          if (!verdict || typeof verdict.pass !== 'boolean') throw new Error('Judge returned a malformed verdict');
          if (set === 'agent') result = scoreAgent(caseRow, plan, verdict, runtime);
          else if (set === 'summary') result = scoreSummary(caseRow, output, verdict, runtime);
          else result = scoreFiles(caseRow, output, verdict);
        }
      } catch (error) {
        if (error?.evalStop) {
          stopReason = error.reason;
          break;
        }
        result = failedCaseResult(set, caseRow, error, plan ?? output);
      }
      const usage = provider.events.slice(before).map((event) => ({ model: event.role === 'judge' ? event.model : canonical, role: 'model', ...event }));
      const serializableRequest = request ? JSON.parse(JSON.stringify(request, (key, value) => key === 'signal' ? undefined : value)) : null;
      rows.push({ id: caseRow.id, result, request: serializableRequest, usage, ...costRows(model, usage) });
      const spent = costRows(model, provider.events);
      if (live && maxUsd !== null && spent.modelCostUsd + spent.judgeCostUsd >= maxUsd) stopReason = 'budget-cap';
      if (stopReason) break;
    }
    const allUsage = rows.flatMap((row) => row.usage);
    const totals = summarize(set, rows, costRows(model, allUsage));
    const date = riyadhDate(now);
    const complete = !stopReason && selected.length === allCases.length && rows.length === allCases.length;
    const report = {
      schemaVersion: 2,
      set,
      model: canonical,
      requestedModel: model,
      mode: live ? 'live' : 'dry-run',
      date,
      generatedAt: now.toISOString(),
      judge: judge ? canonicalModel(judge) : null,
      liveCompany: live ? 'test' : null,
      payer: live ? 'wassel' : null,
      thresholds: readJson(join(evalRoot, 'thresholds.json'))[set],
      selection: { available: allCases.length, selected: selected.length, attempted: rows.length },
      complete,
      stopReason,
      providerAttempts: attempts,
      estimatedCostUsd: estimate.costUsd,
      maxUsd,
      evidenceKind: set === 'files' ? 'text-only' : 'synthetic-conversations',
      eligibleForRecommendation: set !== 'files' && live && complete,
      totals,
      rows,
    };
    const markdown = renderRunMarkdown(report);
    mkdirSync(outDir, { recursive: true });
    const timestamp = now.toISOString().replace(/[:.]/g, '-');
    const base = join(outDir, `${set}-${safeModel(canonical)}-${report.mode}-${date}-${timestamp}`);
    const paths = { markdown: `${base}.md`, json: `${base}.json` };
    writeFileSync(paths.markdown, markdown, { flag: 'wx' });
    writeFileSync(paths.json, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
    return { report, markdown, paths, providerAttempts: attempts, estimate };
  } finally {
    await server.close();
  }
}

export function parseArgs(argv) {
  const options = { live: false, dryRun: true, allowPaid: false, judge: null, limit: null, maxUsd: null };
  let liveFlag = false;
  let dryFlag = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--live') { options.live = true; options.dryRun = false; liveFlag = true; }
    else if (arg === '--dry-run') { options.dryRun = true; dryFlag = true; }
    else if (arg === '--allow-paid') options.allowPaid = true;
    else if (arg === '--estimate-only') options.estimateOnly = true;
    else if (arg === '--help' || arg === '-h') options.help = true;
    else if (['--set', '--model', '--judge', '--limit', '--max-usd', '--out'].includes(arg)) {
      const value = argv[++index];
      if (!value || value.startsWith('--')) throw new Error(`${arg} requires a value`);
      if (arg === '--set') options.set = value;
      if (arg === '--model') options.model = value;
      if (arg === '--judge') options.judge = value;
      if (arg === '--limit') options.limit = Number(value);
      if (arg === '--max-usd') options.maxUsd = Number(value);
      if (arg === '--out') options.outDir = resolve(value);
    } else throw new Error(`Unknown argument: ${arg}`);
  }
  if (liveFlag && dryFlag) throw new Error('Choose --live or --dry-run, not both');
  if (options.live) options.dryRun = false;
  return options;
}

function usage() {
  return [
    'node scripts/ai-evals/run.mjs --set agent|summary|files --model <id> [--limit n] [--dry-run]',
    'Live (approved smoke only): AI_EVALS_LIVE=1 node scripts/ai-evals/run.mjs --set agent --model claude-opus-5-5 --live --limit 1',
    'Live defaults: agent 1 case (normally 2 attempts), summary/files 3 cases. Three attempts maximum without --allow-paid.',
    'Estimate without any call: --estimate-only (with --live, the live default case count).',
    'Optional: --judge <different model>; --allow-paid requires --max-usd N and --limit above 5; --files-dir is not implemented.',
  ].join('\n');
}

function safeMessage(error, env) {
  let message = error instanceof Error ? error.message : String(error);
  for (const [key, value] of Object.entries(env)) {
    if (/(?:KEY|TOKEN|SECRET|PASSWORD)/.test(key) && typeof value === 'string' && value.length >= 8) message = message.split(value).join('[redacted]');
  }
  return message;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) { console.log(usage()); return; }
  if (!options.set || !options.model) throw new Error(`--set and --model are required\n${usage()}`);
  if (options.estimateOnly) { console.log(estimateOnly(options).text); return; }
  const { report, paths, providerAttempts } = await runEvaluation({
    ...options,
    onEstimate: (estimate) => console.log(`Estimated cost before live calls: $${estimate.costUsd.toPrecision(4)} (model $${estimate.modelCostUsd.toPrecision(4)}; judge $${estimate.judgeCostUsd.toPrecision(4)}). Actual cost is capped by returned usage and any --max-usd guard.`),
  });
  console.log(`${paths.markdown}\n${report.set}/${report.model}: ${(report.totals.score * 100).toFixed(1)}% over ${report.totals.cases} cases; ${report.mode}; provider attempts=${providerAttempts}; ${report.complete ? 'complete' : 'partial'}`);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(safeMessage(error, process.env));
    process.exitCode = 1;
  });
}
