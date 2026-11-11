#!/usr/bin/env node
/**
 * Builds a read-only account inventory worksheet from injected provider readers. It is a dry-run
 * unless --live is passed, reports unavailable providers without stopping, and changes nothing.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import {
  INVENTORY_PROVIDERS,
  collectInventory,
  flyApps,
  gcpInventory,
  inventoryMarkdown,
  matchRegistry,
  resolveVercelScope,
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
  --vercel-scope <team>               Vercel team; defaults to VERCEL_SCOPE or one visible team
  --billing-account <id>              Repeat or comma-separate Google Cloud billing accounts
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

function commaValues(value) {
  return value.split(',').map((item) => item.trim()).filter(Boolean);
}

export function parseInventoryArguments(args) {
  const options = {
    providers: INVENTORY_PROVIDERS,
    foreignPrefixes: [],
    billingAccounts: [],
    vercelScope: null,
    json: false,
    live: false,
    help: false,
    out: null,
  };
  for (let index = 0; index < args.length; index += 1) {
    const flag = args[index];
    if (flag === '--help') options.help = true;
    else if (flag === '--json') options.json = true;
    else if (flag === '--live') options.live = true;
    else if (flag === '--providers') {
      options.providers = [...new Set(commaValues(optionValue(args, index, flag)))];
      index += 1;
    } else if (flag === '--foreign-prefix') {
      options.foreignPrefixes = commaValues(optionValue(args, index, flag));
      index += 1;
    } else if (flag === '--billing-account') {
      options.billingAccounts.push(...commaValues(optionValue(args, index, flag)));
      index += 1;
    } else if (flag === '--vercel-scope') {
      options.vercelScope = optionValue(args, index, flag);
      index += 1;
    } else if (flag === '--out') {
      options.out = optionValue(args, index, flag);
      index += 1;
    } else throw new Error('Unknown option. Use --help to list the accepted options.');
  }
  options.billingAccounts = [...new Set(options.billingAccounts)];
  if (!options.providers.length || options.providers.some((provider) => !INVENTORY_PROVIDERS.includes(provider))) {
    throw new Error(`--providers accepts only ${INVENTORY_PROVIDERS.join(', ')}.`);
  }
  if (options.billingAccounts.some((account) => !/^[A-Za-z0-9][A-Za-z0-9/_-]*$/.test(account))) {
    throw new Error('--billing-account contains unsupported characters.');
  }
  if (options.vercelScope && !/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(options.vercelScope)) {
    throw new Error('--vercel-scope contains unsupported characters.');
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
  const options = parseInventoryArguments(process.argv.slice(2));
  if (options.help) {
    console.log(HELP);
    return;
  }
  if (options.out) assertSafeOutput(options.out);
  const registry = JSON.parse(readFileSync('fleet/companies.json', 'utf8'));
  const readers = options.live ? {
    supabase: () => supabaseProjects(api),
    vercel: async () => {
      const scope = await resolveVercelScope({
        scope: options.vercelScope,
        environmentScope: process.env.VERCEL_SCOPE,
        listTeams: () => runJson('vercel', ['teams', 'ls', '--json']),
      });
      if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(scope)) throw new Error('Vercel scope contains unsupported characters.');
      return vercelProjects((cursor) => {
        const args = ['project', 'ls', '--json', '--limit', '100', '--scope', scope];
        if (cursor !== undefined && cursor !== null) args.push('--next', String(cursor));
        return runJson('vercel', args);
      });
    },
    fly: () => flyApps(() => runJson('fly', ['apps', 'list', '--json'])),
    gcp: () => gcpInventory({
      projects: () => runJson('gcloud', ['projects', 'list', '--format=json']),
      budgets: (billingAccount) => runJson('gcloud', ['billing', 'budgets', 'list', `--billing-account=${billingAccount}`, '--format=json']),
      billingAccounts: options.billingAccounts,
    }),
  } : {};
  const result = await collectInventory({ providers: options.providers, readers, dryRun: !options.live });
  matchRegistry(result.rows, registry);
  const rows = result.rows.map((row) => ({ ...row, suggestion: suggest(row, options.foreignPrefixes) }));
  const output = options.json
    ? `${JSON.stringify({ rows, unread: result.unread }, null, 2)}\n`
    : inventoryMarkdown({ rows, unread: result.unread, foreignPrefixes: options.foreignPrefixes });
  if (options.out) writeFileSync(options.out, output, 'utf8');
  else process.stdout.write(output);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : 'Inventory failed.');
    process.exitCode = 1;
  });
}
