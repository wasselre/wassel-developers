#!/usr/bin/env node
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createServer } from 'vite';
import { AI_EVALS_DIR, REPO_ROOT, agentContext, createDryProvider, judgeRequest, readCases, readJson } from './core.mjs';
import { fileRequest, loadRuntime, summaryRequest } from './run.mjs';

// Scripted fake replies are far shorter than a real model's: a real agent call writes
// reasoning, tool input and a reply. The estimate never assumes less output than this.
export const OUTPUT_TOKEN_FLOORS = { agent: 300, summary: 150, files: 120 };

export async function measureTokenAssumptions(root = REPO_ROOT) {
  const server = await createServer({
    root, configFile: false, envFile: false, logLevel: 'silent',
    resolve: { alias: { '@': resolve(root, 'src') } },
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true }, appType: 'custom',
  });
  try {
    const runtime = await loadRuntime(server);
    const catalog = readJson(`${AI_EVALS_DIR}/sets/catalog.json`);
    const fileConfig = readJson(`${root}/config/file-ai.json`);
    const result = {};
    for (const set of ['agent', 'summary', 'files']) {
      const provider = createDryProvider();
      const cases = readCases(set);
      const judgeCharacters = [];
      for (const caseRow of cases) {
        let output;
        if (set === 'agent') {
          const plan = await runtime.planAgentTurn(agentContext(caseRow, catalog, runtime), (request) => provider.agent(caseRow, request), { rounds: 7, deadlineMs: 85_000 });
          output = [plan.opening, plan.reply].filter(Boolean).join('\n');
        } else if (set === 'summary') {
          output = await provider.summary(caseRow, summaryRequest(caseRow, runtime));
        } else {
          output = await provider.files(caseRow, fileRequest(caseRow, fileConfig, runtime));
        }
        const judge = judgeRequest(set, caseRow, { output });
        judgeCharacters.push(judge.system.length + judge.user.length);
      }
      const mean = (values) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
      result[set] = {
        modelCallsPerCase: set === 'agent' ? 2 : 1,
        meanModelInputTokens: Math.ceil(mean(provider.events.map((event) => event.inputCharacters)) / 4),
        expectedOutputTokensPerCall: Math.ceil(mean(provider.events.map((event) => event.outputTokens))),
        meanJudgeInputTokens: Math.ceil(mean(judgeCharacters) / 4),
        measuredModelCalls: provider.events.length,
        measuredCases: cases.length,
        maxProductionOutputTokens: { agent: 4000, summary: 1500, files: 800 }[set],
        outputTokenFloorPerCall: OUTPUT_TOKEN_FLOORS[set],
      };
    }
    return {
      schemaVersion: 1,
      method: 'Measured fake-provider request/response character counts divided by 4 and rounded up. Inputs are measured on the revised fixtures and production builders. Agent cost assumes two model calls per case, including a tool round. Estimated output per call is the larger of the measured fake output and outputTokenFloorPerCall, because scripted replies understate real output. Estimates exclude caching and are not incurred spend.',
      summaryPromptCharacterBudget: 55000,
      ...result,
    };
  } finally {
    await server.close();
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const measurements = await measureTokenAssumptions();
  writeFileSync(`${AI_EVALS_DIR}/token-assumptions.json`, `${JSON.stringify(measurements, null, 2)}\n`);
  console.log('Offline token assumptions written from the production request builders; no provider calls made.');
}
