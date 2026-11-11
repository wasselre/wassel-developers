#!/usr/bin/env node
/**
 * Builds a read-only account inventory worksheet from injected provider readers. It is a dry-run
 * unless --live is passed, reports unavailable providers without stopping, and changes nothing.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import {
  INVENTORY_PROVIDERS,
  collectInventory,
  flyApps,
  gcpBudgets,
  gcpProjects,
  inventoryMarkdown,
  matchRegistry,
  suggest,
  supabaseProjects,
  vercelProjects,
} from './lib/inventory.mjs';
import { api } from './lib/supabase.mjs';

const HELP = `Usage: node scripts/fleet/inventory.mjs [options]

Read-only inventory; no provider resources are changed. The default is dry-run.

Options:
  --providers supabase,vercel,fly,gcp  Providers to read (default: all)
  --out <path.md>                      Write the worksheet or JSON to a file
  --json                              Emit JSON instead of Markdown
  --foreign-prefix a,b                Prefixes belonging to other projects; leave them alone
  --billing-account <id>              Also read Google Cloud budgets for this account
  --live                              Make read-only provider requests
  --help                              Show this help

Supabase reads require SUPABASE_ACCESS_TOKEN. Other providers use their signed-in CLIs.
Tokens, keys, environment values and provider error bodies are never printed.
`;

function optionValue(args, index, flag) {
  const value = args[index + 1];
  if (!value || value.startsWith('--')) throw new Error(`${flag} needs a value.`);
  return value;
}

function parseArguments(args) {
  const options = {
    providers: INVENTORY_PROVIDERS,
    foreignPrefixes: [],
    json: false,
    live: false,
    help: false,
    out: null,
    billingAccount: null,
  };
  for (let index = 0; index < args.length; index += 1) {
    const flag = args[index];
    if (flag === '--help') options.help = true;
    else if (flag === '--json') options.json = true;
    else if (flag === '--live') options.live = true;
    else if (flag === '--providers') {
      options.providers = [...new Set(optionValue(args, index, flag).split(',').map((value) => value.trim()).filter(Boolean))];
      index += 1;
    } else if (flag === '--foreign-prefix') {
      options.foreignPrefixes = optionValue(args, index, flag).split(',').map((value) => value.trim()).filter(Boolean);
      index += 1;
    } else if (flag === '--out') {
      options.out = optionValue(args, index, flag);
      index += 1;
    } else if (flag === '--billing-account') {
      options.billingAccount = optionValue(args, index, flag);
      index += 1;
    } else throw new Error('Unknown option. Use --help to list the accepted options.');
  }
  if (!options.providers.length || options.providers.some((provider) => !INVENTORY_PROVIDERS.includes(provider))) {
    throw new Error(`--providers accepts only ${INVENTORY_PROVIDERS.join(', ')}.`);
  }
  if (options.billingAccount && !/^[A-Za-z0-9][A-Za-z0-9/_-]*$/.test(options.billingAccount)) {
    throw new Error('--billing-account contains unsupported characters.');
  }
  return options;
}

function assertSafeOutput(path) {
  const parts = String(path).replace(/\\/g, '/').split('/');
  if (parts.some((part) => part === '.fleet' || part === 'secrets' || /^\.env(?:\.|$)/.test(part) || /^\.kimi/.test(part))) {
    throw new Error('Refusing to write an inventory into a credentials or session file.');
  }
}

function runJson(command, args) {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    shell: process.platform === 'win32',
    maxBuffer: 1 << 26,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const error = new Error(`${command} read failed.`);
    error.notSignedIn = /not logged in|not authenticated|login required|please log in|unauthorized|authentication required|no credentials/i
      .test(`${result.stderr ?? ''}\n${result.stdout ?? ''}`);
    throw error;
  }
  try {
    return JSON.parse(result.stdout);
  } catch {
    throw new Error(`${command} did not return JSON.`);
  }
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    console.log(HELP);
    return;
  }
  if (options.out) assertSafeOutput(options.out);
  const registry = JSON.parse(readFileSync('fleet/companies.json', 'utf8'));
  const readers = options.live ? {
    supabase: () => supabaseProjects(api),
    vercel: () => vercelProjects(() => runJson('vercel', ['project', 'ls', '--json'])),
    fly: () => flyApps(() => runJson('fly', ['apps', 'list', '--json'])),
    gcp: async () => {
      const rows = await gcpProjects(() => runJson('gcloud', ['projects', 'list', '--format=json']));
      if (!options.billingAccount) return rows;
      const budgets = await gcpBudgets(
        (billingAccount) => runJson('gcloud', ['billing', 'budgets', 'list', `--billing-account=${billingAccount}`, '--format=json']),
        options.billingAccount,
      );
      return [...rows, ...budgets];
    },
  } : {};
  const result = await collectInventory({ providers: options.providers, readers, dryRun: !options.live });
  if (options.live && !options.billingAccount && options.providers.includes('gcp')) {
    result.unread.push({ provider: 'gcp budgets', reason: '--billing-account was not provided' });
  }
  matchRegistry(result.rows, registry);
  const rows = result.rows.map((row) => ({ ...row, suggestion: suggest(row, options.foreignPrefixes) }));
  const output = options.json
    ? `${JSON.stringify({ rows, unread: result.unread }, null, 2)}\n`
    : inventoryMarkdown({ rows, unread: result.unread, foreignPrefixes: options.foreignPrefixes });
  if (options.out) writeFileSync(options.out, output, 'utf8');
  else process.stdout.write(output);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : 'Inventory failed.');
  process.exitCode = 1;
});
