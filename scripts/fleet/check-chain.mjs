#!/usr/bin/env node
/**
 * The migration files' own rules, offline (lib/chain.mjs): every file named
 * <14-digit version>_<name>.sql, one version per file except the one known pair, that pair
 * unchanged, and no file that opens or ends transactions of its own. Part of scripts/verify.mjs;
 * apply-chain and rollout refuse to run while it fails.
 */
import { checkFiles, readChain } from './lib/chain.mjs';

const chain = readChain();
const problems = checkFiles(chain);
for (const problem of problems) console.error(`migration chain: ${problem}`);
if (problems.length) process.exit(1);
console.log(`migration chain: ${chain.length} files, names and versions in order`);
