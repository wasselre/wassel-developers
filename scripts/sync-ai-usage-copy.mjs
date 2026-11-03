#!/usr/bin/env node
// Writes worker/src/lib/aiUsage.ts from api/_lib/aiUsage.ts: the worker is a standalone package
// and cannot import api/_lib, so it keeps a copy that differs only in its header. With --check it
// changes nothing and fails when the copy has drifted.
import { readFileSync, writeFileSync } from 'node:fs';

const API = 'api/_lib/aiUsage.ts';
const WORKER = 'worker/src/lib/aiUsage.ts';
const API_HEADER_LINES = 6;
const WORKER_HEADER = `/**
 * aiUsage — the single recorder for every AI call the app makes.
 *
 * ⚠ THIS FILE IS GENERATED FROM \`api/_lib/aiUsage.ts\` by
 * scripts/sync-ai-usage-copy.mjs. DO NOT EDIT IT DIRECTLY — edit the api copy
 * and re-run the script. The worker is a standalone npm package and cannot
 * import from api/_lib; same posture as worker/src/imageGen.ts.
 *
 * WHY: an audit on 2026-09-14 found only 9 of ~44 AI call sites recorded a
 * cost, all of them in Marketing. The whole Sales side, every translation call
 * and both Opus agents ran with no telemetry, so the AI bill could not be`;

const api = readFileSync(API, 'utf8').split('\n');
const expected = [WORKER_HEADER, ...api.slice(API_HEADER_LINES)].join('\n');
const current = readFileSync(WORKER, 'utf8');
if (process.argv.includes('--check')) {
  if (current !== expected) {
    console.error(`${WORKER} has drifted from ${API}. Run: node scripts/sync-ai-usage-copy.mjs`);
    process.exit(1);
  }
  console.log(`${WORKER} matches ${API}`);
} else if (current !== expected) {
  writeFileSync(WORKER, expected);
  console.log(`wrote ${WORKER}`);
} else {
  console.log(`${WORKER} already matches`);
}
