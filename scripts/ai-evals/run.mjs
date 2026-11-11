#!/usr/bin/env node
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createServer } from 'vite';
import {
  AI_EVALS_DIR, REPO_ROOT, agentContext, assertLiveTestCompany, assertRunGuards, costForUsage,
  createDryProvider, judgeRequest, readCases, readJson, renderRunMarkdown, riyadhDate,
  safeModel, scoreAgent, scoreFiles, scoreSummary, summarize,
} from './core.mjs';

async function loadRuntime(server) {
  const [brain, guard, settings, summary, usage, capability] = await Promise.all([
    server.ssrLoadModule('/api/_lib/appAgent/brain.ts'),
    server.ssrLoadModule('/api/_lib/salesAgent/guard.ts'),
    server.ssrLoadModule('/src/lib/whatsappAgent/settings.ts'),
    server.ssrLoadModule('/api/_lib/clientSummaryAi.ts'),
    server.ssrLoadModule('/api/_lib/aiUsage.ts'),
    server.ssrLoadModule('/src/lib/isolation/clientSummary.ts'),
  ]);
  return {
    planAgentTurn: brain.planAgentTurn,
    languageOf: brain.languageOf,
    numbersInText: guard.numbersInText,
    groundedNumbers: guard.groundedNumbers,
    DEFAULT_ASSISTANT_SETTINGS: settings.DEFAULT_ASSISTANT_SETTINGS,
    SYSTEM_PROMPT: summary.SYSTEM_PROMPT,
    summaryUserContent: summary.summaryUserContent,
    trackedAnthropic: usage.trackedAnthropic,
    trackOpenAiCompat: usage.trackOpenAiCompat,
    clientSummaryCapability: capability.clientSummaryCapability,
  };
}

function fileRequest(caseRow, config) {
  const vocabulary = config.metadata.proposedVocabularyValues;
  const properties = {
    description: { type: 'string', description: 'جملة عربية قصيرة تصف الملف دون اختراع معلومات.' },
    primary_category: { type: 'string', enum: vocabulary.primary_category },
    asset_nature: { type: 'string', enum: vocabulary.asset_nature },
    acquisition_source: { type: 'string', enum: vocabulary.acquisition_source },
    usage_rights: { type: 'string', enum: vocabulary.usage_rights },
    production_state: { type: 'string', enum: vocabulary.production_state },
    subjects: { type: 'array', items: { type: 'string', enum: config.metadata.proposedSceneSubjects } },
  };
  return {
    tool: {
      name: 'propose_metadata',
      description: 'Propose metadata for a synthetic real-estate file evaluation.',
      input_schema: {
        type: 'object',
        properties,
        required: ['description', 'primary_category', 'asset_nature', 'acquisition_source', 'usage_rights', 'production_state', 'subjects'],
        additionalProperties: false,
      },
    },
    user: [
      'صنّف حالة التقييم التوليدية التالية واستدعِ propose_metadata فقط. كل المحتوى وصفي نصي؛ لا يوجد ملف ثنائي ولا بيانات شركة حقيقية.',
      'الصورة أو الرندر النظيف بلا نص أو شعار = raw_photo، والتصميم الذي يحمل نصاً أو شعاراً = design، والمخطط الهندسي = unit_plan، والمستند متعدد الصفحات = brochure.',
      'اختر فقط من القوائم المغلقة. لا تخمّن حقوق الاستخدام؛ عند الشك needs_review. subjects تصف المشهد وقد تكون مصفوفة فارغة.',
      JSON.stringify({ metadata: caseRow.metadata, synthetic_text: caseRow.synthetic_text, ocr_text: caseRow.ocr_text, placeholder_description: caseRow.placeholder_description }),
    ].join('\n'),
  };
}

function costRows(model, events) {
  return events.reduce((sum, event) => sum + costForUsage(event.model ?? model, [event]), 0);
}

export async function runEvaluation(options = {}) {
  const {
    set, model, judge = null, limit = null, live = false, dryRun = !live,
    allowPaid = false, env = process.env, root = REPO_ROOT, evalRoot = AI_EVALS_DIR,
    outDir = join(evalRoot, 'out'), now = new Date(),
  } = options;
  assertRunGuards({ set, model, judge, limit, live, dryRun, allowPaid, env });
  if (live) assertLiveTestCompany(env, root);

  const allCases = readCases(set, evalRoot);
  const selected = allCases.slice(0, limit ?? (live ? 3 : allCases.length));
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
  try {
    const runtime = await loadRuntime(server);
    const canCall = () => {
      if (!allowPaid && attempts >= 3) throw new Error('Live provider-attempt cap reached (3). Claude may run only the approved smoke test; larger paid work requires --allow-paid.');
      attempts += 1;
    };
    const provider = live
      ? (await import('./provider.mjs')).createLiveProvider({ set, model, runtime, env, canCall })
      : createDryProvider();
    const rows = [];
    for (const caseRow of selected) {
      const before = provider.events.length;
      let result;
      let plan = null;
      let output = null;
      if (set === 'agent') {
        const context = agentContext(caseRow, catalog, runtime);
        plan = await runtime.planAgentTurn(context, (request) => provider.agent(caseRow, request), { rounds: 7, deadlineMs: 85_000 });
        result = scoreAgent(caseRow, plan, null, runtime);
      } else if (set === 'summary') {
        const request = {
          system: runtime.SYSTEM_PROMPT,
          user: runtime.summaryUserContent('ar', caseRow.history, 'full'),
        };
        output = await provider.summary(caseRow, request);
        result = scoreSummary(caseRow, output, null, runtime);
      } else {
        output = await provider.files(caseRow, fileRequest(caseRow, fileConfig));
        result = scoreFiles(caseRow, output, null);
      }
      if (judge) {
        const verdict = await provider.judge(judge, caseRow, judgeRequest(set, caseRow, result));
        if (set === 'agent') result = scoreAgent(caseRow, plan, verdict, runtime);
        else if (set === 'summary') result = scoreSummary(caseRow, output, verdict, runtime);
        else result = scoreFiles(caseRow, output, verdict);
      }
      const usage = provider.events.slice(before).map((event) => ({ model, ...event }));
      const costUsd = costRows(model, usage);
      rows.push({ id: caseRow.id, result, usage, costUsd });
    }
    const totals = summarize(set, rows, rows.reduce((sum, row) => sum + row.costUsd, 0));
    const date = riyadhDate(now);
    const report = {
      schemaVersion: 1,
      set,
      model,
      mode: live ? 'live' : 'dry-run',
      date,
      generatedAt: now.toISOString(),
      judge,
      liveCompany: live ? 'test' : null,
      payer: live ? 'wassel' : null,
      thresholds: readJson(join(evalRoot, 'thresholds.json'))[set],
      totals,
      rows,
    };
    const markdown = renderRunMarkdown(report);
    mkdirSync(outDir, { recursive: true });
    const base = join(outDir, `${set}-${safeModel(model)}-${date}`);
    const paths = { markdown: `${base}.md`, json: `${base}.json` };
    writeFileSync(paths.markdown, markdown);
    writeFileSync(paths.json, `${JSON.stringify(report, null, 2)}\n`);
    return { report, markdown, paths, providerAttempts: attempts };
  } finally {
    await server.close();
  }
}

export function parseArgs(argv) {
  const options = { live: false, dryRun: true, allowPaid: false, judge: null, limit: null };
  let liveFlag = false;
  let dryFlag = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--live') { options.live = true; options.dryRun = false; liveFlag = true; }
    else if (arg === '--dry-run') { options.dryRun = true; dryFlag = true; }
    else if (arg === '--allow-paid') options.allowPaid = true;
    else if (arg === '--help' || arg === '-h') options.help = true;
    else if (['--set', '--model', '--judge', '--limit', '--out'].includes(arg)) {
      const value = argv[++index];
      if (!value || value.startsWith('--')) throw new Error(`${arg} requires a value`);
      if (arg === '--set') options.set = value;
      if (arg === '--model') options.model = value;
      if (arg === '--judge') options.judge = value;
      if (arg === '--limit') options.limit = Number(value);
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
    'Optional: --judge <model> (off by default); --allow-paid is required above 5 cases and to lift the 3-attempt smoke cap.',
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
  const { report, paths, providerAttempts } = await runEvaluation(options);
  console.log(`${paths.markdown}\n${report.set}/${report.model}: ${(report.totals.score * 100).toFixed(1)}% over ${report.totals.cases} cases; ${report.mode}; provider attempts=${providerAttempts}`);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(safeMessage(error, process.env));
    process.exitCode = 1;
  });
}
