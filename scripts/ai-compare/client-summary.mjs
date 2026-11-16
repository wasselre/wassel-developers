#!/usr/bin/env node
// Client summary: Kimi K3 (today) against Claude Haiku 5.5 on ~5 examples. Dry run by default;
// --live --yes-spend only with the owner's approval. See run.ts.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const tsx = fileURLToPath(new URL('../../worker/node_modules/.bin/tsx', import.meta.url));
const r = spawnSync(tsx, [fileURLToPath(new URL('./run.ts', import.meta.url)), 'client-summary', ...process.argv.slice(2)], { stdio: 'inherit' });
process.exit(r.status ?? 1);
