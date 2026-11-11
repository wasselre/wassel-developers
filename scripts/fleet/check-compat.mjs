#!/usr/bin/env node
/**
 * Stops new migrations that break old application code unless the exact object was reviewed.
 * Reads only local files; it never contacts a company or a provider.
 */
import { readFileSync } from 'node:fs';
import { readChain } from './lib/chain.mjs';
import { checkCompatibility } from './lib/compat.mjs';

const accepted = JSON.parse(readFileSync(new URL('./accepted-breaking.json', import.meta.url), 'utf8'));
const { checked, problems } = checkCompatibility(readChain(), accepted);
for (const problem of problems) {
  console.error(`migration compat: ${problem.file}:${problem.line} ${problem.kind} ${problem.object} needs a line in scripts/fleet/accepted-breaking.json`);
}
if (problems.length) process.exit(1);
console.log(`migration compat: ${checked} new files checked, no breaking change`);
