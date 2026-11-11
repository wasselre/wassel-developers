#!/usr/bin/env node
/** @deprecated Shared provider-key management lives in provider-keys.mjs (D14). */
import { pathToFileURL } from 'node:url';
import { runProviderKeysCli } from './provider-keys.mjs';

export async function runAiKeysWrapper(args, dependencies = {}) {
  if (args[0] === 'rotate') return runProviderKeysCli(['--rotate', ...args.slice(1)], dependencies);
  if (args.includes('--rotate')) return runProviderKeysCli(args, dependencies);
  dependencies.error?.('Only rotate remains here. Use provider-keys.mjs --setup, --check, or --apply --slug <slug>; setup, key checks and per-company workspace/limit modes moved.');
  return 2;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  process.exitCode = await runAiKeysWrapper(process.argv.slice(2), { error: console.error });
}
