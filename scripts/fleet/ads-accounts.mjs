#!/usr/bin/env node
/**
 * Plan Wassel-managed advertising accounts for one company. The default is a
 * dry-run: only safe, structured operations are printed. No provider request or
 * registry write is made, including for `remove` and during onboarding.
 *
 *   node scripts/fleet/ads-accounts.mjs plan --company <slug> [--platform meta]
 *   node scripts/fleet/ads-accounts.mjs remove --company <slug> [--platform meta]
 *
 * Platforms: meta, tiktok, snapchat, google_ads, linkedin, x.
 * Execution is not approved. --execute also requires ADS_ACCOUNTS_EXECUTE=yes,
 * then stops at the Phase 0 owner-approval gate before reading credentials.
 */
import { pathToFileURL } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { companiesFrom } from './lib/aiBilling.mjs';
import { hostedOrigin } from './lib/supabase.mjs';
import { readCompanySecrets } from './lib/project.mjs';
import {
  ADS_ACCOUNT_PLATFORMS, createAdsAccountPlan, executeAdsAccountPlan,
  formatAdsAccountPlan, isAdsAccountPlatform,
} from '../../api/_lib/ads/provisionCore.mjs';

export function parseAdsAccountArgs(args) {
  const action = args[0] ?? 'plan';
  if (!['plan', 'apply', 'remove'].includes(action)) throw new Error('Use plan, apply or remove.');
  const read = name => {
    const at = args.indexOf(`--${name}`);
    if (at < 0) return undefined;
    const value = args[at + 1];
    if (!value || value.startsWith('--')) throw new Error(`--${name} needs a value.`);
    return value;
  };
  const company = read('company');
  if (!company) throw new Error('--company is required.');
  const platform = read('platform');
  if (platform !== undefined && !isAdsAccountPlatform(platform)) throw new Error('--platform must be meta, tiktok, snapchat, google_ads, linkedin or x.');
  const allowed = new Set([action, company, platform, '--company', '--platform', '--execute'].filter(value => value !== undefined));
  for (const arg of args.slice(1)) if (!allowed.has(arg)) throw new Error(`Unknown argument: ${arg}`);
  return { action, company, platform, execute: args.includes('--execute') };
}

function ownCompanyClient(company, secrets, makeClient) {
  const key = secrets.supabaseServiceRoleKey ?? secrets.serviceRoleKey;
  if (!company.ref || !key) throw new Error(`Company ${company.slug} has no complete Supabase service configuration.`);
  return makeClient(hostedOrigin(company.ref), key, { auth: { persistSession: false } });
}

export async function runAdsAccounts({
  args,
  env = process.env,
  companies,
  secretsFor = readCompanySecrets,
  makeClient = createClient,
  plan = createAdsAccountPlan,
  execute = executeAdsAccountPlan,
  log = console.log,
}) {
  const input = parseAdsAccountArgs(args);
  const prepare = async () => {
    const [company] = (companies ?? companiesFrom(['--company', input.company])).filter(item => item.slug === input.company);
    if (!company) throw new Error(`No company ${input.company} in the fleet registry.`);
    const client = ownCompanyClient(company, secretsFor(company.slug), makeClient);
    const plans = [];
    for (const platform of input.platform ? [input.platform] : ADS_ACCOUNT_PLATFORMS) {
      plans.push(await plan({
        client, slug: company.slug,
        companyName: company.nameEn ?? company.name ?? company.slug,
        platform, action: input.action === 'remove' ? 'remove' : 'plan', env,
      }));
    }
    return { client, plans };
  };
  if (input.execute) {
    const results = await execute({ env, prepare });
    for (const result of results) log(JSON.stringify(result, null, 2));
    return results;
  }
  const { plans } = await prepare();
  for (const item of plans) log(formatAdsAccountPlan(item));
  return plans;
}

export async function main(args = process.argv.slice(2)) {
  await runAdsAccounts({ args });
}

const entry = process.argv[1] ? pathToFileURL(process.argv[1]).href : null;
if (entry === import.meta.url) {
  main().catch(error => {
    console.error(error instanceof Error ? error.message : 'Ads account planning failed.');
    process.exitCode = 2;
  });
}
