#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';

const API = 'api/_lib/wallet.ts';
const WORKER = 'worker/src/lib/wallet.ts';
const API_HEADER_LINES = 2;
const WORKER_HEADER = `/**
 * GENERATED FROM api/_lib/wallet.ts by scripts/sync-wallet-copy.mjs.
 * Do not edit this worker copy directly; run the sync script instead.
 */`;

const api = readFileSync(API, 'utf8').split('\n');
const expected = [WORKER_HEADER, ...api.slice(API_HEADER_LINES)].join('\n');
const current = readFileSync(WORKER, 'utf8');
if (process.argv.includes('--check')) {
  if (current !== expected) {
    console.error(`${WORKER} has drifted from ${API}. Run: node scripts/sync-wallet-copy.mjs`);
    process.exit(1);
  }
  console.log(`${WORKER} matches ${API}`);
} else if (current !== expected) {
  writeFileSync(WORKER, expected);
  console.log(`wrote ${WORKER}`);
} else {
  console.log(`${WORKER} already matches`);
}
