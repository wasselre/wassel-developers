#!/usr/bin/env node
/**
 * Reports new migrations that break old application code; only enforce mode stops the check.
 * Reads only local files; it never contacts a company or a provider.
 */
import { readFileSync } from 'node:fs';
import { readChain } from './lib/chain.mjs';
import { checkCompatibility } from './lib/compat.mjs';

const accepted = JSON.parse(readFileSync('scripts/fleet/accepted-breaking.json', 'utf8'));
const { checked, problems } = checkCompatibility(readChain(), accepted);
const warn = accepted.mode === 'warn';
for (const problem of problems) {
  const message = `${problem.file}:${problem.line} ${problem.kind} ${problem.object} needs a line in scripts/fleet/accepted-breaking.json`;
  if (warn) console.log(`migration compat (warning): ${message}`);
  else console.error(`migration compat: ${message}`);
}
if (!warn && problems.length) process.exit(1);
if (!problems.length) console.log(`migration compat: ${checked} new files checked, no breaking change`);
if (warn) console.log('migration compat (warning): to make it fail, the owner switches to "mode": "enforce" in scripts/fleet/accepted-breaking.json');
