#!/usr/bin/env node
/**
 * Shared AI provider keys (owner decision D14). All changes are dry runs unless --yes is present.
 *
 *   node scripts/fleet/provider-keys.mjs --setup [--create]
 *   node scripts/fleet/provider-keys.mjs --check [--key-stdin]
 *   node scripts/fleet/provider-keys.mjs --apply --slug <slug> [--yes] [--key-stdin]
 *   node scripts/fleet/provider-keys.mjs --rotate anthropic [--yes] [--key-stdin]
 *
 * Secret source: FLEET_ANTHROPIC_API_KEY, FLEET_FAL_KEY and FLEET_KIMI_API_KEY. With
 * --key-stdin, stdin is a JSON object using those names (or anthropic, fal and kimi).
 * ANTHROPIC_ADMIN_KEY is needed for setup, check and rotation. Live Vercel calls use
 * FLEET_VERCEL_TOKEN or VERCEL_TOKEN. Nothing prints a secret.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import {
  companiesFrom,
  deactivateWorkspaceKey,
  findOrCreateWorkspace,
  keyMatchesHint,
  optionValue,
  workspaceKeys,
} from './lib/aiBilling.mjs';

export const FLEET_WORKSPACE_NAME = 'wassel-fleet';
export const SHARED_VARIABLES = ['APP_ANTHROPIC_API_KEY', 'APP_WHATSAPP_ANTHROPIC_KEY', 'FAL_KEY', 'KIMI_API_KEY'];
const TEAM = 'team_3UCVfsGz7gmIizM7AsVfczzW';
const TARGET = ['production', 'preview'];
const ENV_NAMES = {
  anthropic: 'FLEET_ANTHROPIC_API_KEY',
  fal: 'FLEET_FAL_KEY',
  kimi: 'FLEET_KIMI_API_KEY',
};
const PROVIDER_FOR_VARIABLE = {
  APP_ANTHROPIC_API_KEY: 'anthropic',
  APP_WHATSAPP_ANTHROPIC_KEY: 'anthropic',
  FAL_KEY: 'fal',
  KIMI_API_KEY: 'kimi',
};

class UsageError extends Error {}

export function redactSecrets(value, secrets = []) {
  return secrets.filter((secret) => typeof secret === 'string' && secret.length > 0)
    .sort((a, b) => b.length - a.length)
    .reduce((text, secret) => text.replaceAll(secret, '[redacted]'), String(value));
}

export function readProviderKeys({ env = process.env, keyStdin = false, stdin } = {}) {
  let input = {};
  if (keyStdin) {
    try {
      input = JSON.parse(stdin ?? readFileSync(0, 'utf8'));
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('not an object');
    } catch {
      throw new UsageError('--key-stdin expects one JSON object with FLEET_ANTHROPIC_API_KEY, FLEET_FAL_KEY and FLEET_KIMI_API_KEY.');
    }
  }
  return Object.fromEntries(Object.entries(ENV_NAMES).map(([provider, name]) => [
    provider,
    String(input[name] ?? input[provider] ?? env[name] ?? '').trim(),
  ]));
}

function requireKeys(keys, providers) {
  const missing = providers.filter((provider) => !keys[provider]);
  if (missing.length) throw new UsageError(`Missing shared provider keys in the secret source: ${missing.map((provider) => ENV_NAMES[provider]).join(', ')}.`);
}

function requireAdminKey(env) {
  const adminKey = env.ANTHROPIC_ADMIN_KEY?.trim();
  if (!adminKey) throw new UsageError('ANTHROPIC_ADMIN_KEY is not set.');
  return adminKey;
}

function vercelToken(env) {
  const token = env.FLEET_VERCEL_TOKEN?.trim() || env.VERCEL_TOKEN?.trim();
  if (!token) throw new UsageError('FLEET_VERCEL_TOKEN or VERCEL_TOKEN is required for a live Vercel change.');
  return token;
}

export async function linkSharedVariables({ projectId, teamId, token, dryRun = true, fetchImpl = fetch } = {}) {
  if (dryRun) return { applied: [...SHARED_VARIABLES], skipped: [] };
  if (!projectId || !teamId || !token) throw new UsageError('linkSharedVariables needs projectId, teamId and token for a live link.');
  const request = async (path, { method = 'GET', body } = {}) => {
    const separator = path.includes('?') ? '&' : '?';
    const response = await fetchImpl(`https://api.vercel.com${path}${separator}teamId=${encodeURIComponent(teamId)}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { response, json: await response.json().catch(() => ({})) };
  };
  let shared;
  try {
    // NOT VERIFIED against docs: shared-variable list envelope and link request below.
    const { response, json } = await request('/v1/env');
    if (!response.ok) throw new Error('lookup failed');
    shared = Array.isArray(json) ? json : json?.envs ?? json?.data ?? [];
  } catch {
    return { applied: [], skipped: SHARED_VARIABLES.map((name) => ({ name, reason: 'shared-variable lookup failed' })) };
  }
  const applied = [];
  const skipped = [];
  for (const name of SHARED_VARIABLES) {
    if (!shared.some((row) => row.key === name)) {
      skipped.push({ name, reason: 'team shared variable not found' });
      continue;
    }
    try {
      const { response } = await request('/v1/env', { method: 'POST', body: { key: name, projectId } });
      if (!response.ok && response.status !== 409) {
        skipped.push({ name, reason: `shared-variable link returned HTTP ${response.status}` });
      } else applied.push(name);
    } catch {
      skipped.push({ name, reason: 'shared-variable link request failed' });
    }
  }
  return { applied, skipped };
}

export function providerKeyPlan(company) {
  return {
    slug: company.slug,
    ref: company.ref,
    projectName: company.hosting ?? `wd-${company.slug}`,
    flyApp: `wd-${company.slug}-ai`,
    vercelKeys: [...SHARED_VARIABLES],
    flyKeys: ['ANTHROPIC_API_KEY', 'FAL_KEY'],
  };
}

function printPlan(plan, log) {
  log(`DRY RUN ${plan.slug} (${plan.ref}): Vercel project ${plan.projectName}`);
  for (const key of plan.vercelKeys) log(`  - link team shared variable ${key}; set a project variable only as fallback`);
  log(`  - if Fly app ${plan.flyApp} exists, set secrets: ${plan.flyKeys.join(', ')}; otherwise skip it`);
  log('  - no values shown and no remote changes made; pass --yes to apply');
}

function makeVercelAdapter({ env, teamId, token, fetchImpl }) {
  const team = teamId ?? env.FLEET_VERCEL_TEAM ?? TEAM;
  const request = async (path, { method = 'GET', body } = {}) => {
    // NOT VERIFIED against docs: project env and deployment request/response shapes.
    const separator = path.includes('?') ? '&' : '?';
    const response = await fetchImpl(`https://api.vercel.com${path}${separator}teamId=${encodeURIComponent(team)}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(`Vercel ${method} ${path.split('?')[0]} returned HTTP ${response.status}; response body withheld.`);
    return json;
  };
  return {
    getProject: async (name) => request(`/v9/projects/${encodeURIComponent(name)}`),
    setProjectVariable: async ({ key, value, projectId }) => request(`/v10/projects/${encodeURIComponent(projectId)}/env?upsert=true`, {
      method: 'POST', body: { key, value, type: 'encrypted', target: TARGET },
    }),
    redeploy: async ({ projectName, branch }) => request('/v13/deployments?forceNew=1', {
      method: 'POST',
      body: {
        name: projectName, target: 'production',
        gitSource: { type: 'github', repo: 'wasselre/wassel-developers', ref: branch },
      },
    }),
  };
}

function makeFlyAdapter() {
  const run = (args, input) => {
    const result = spawnSync('fly', args, { input, encoding: 'utf8', maxBuffer: 1 << 26 });
    if (result.status !== 0) throw new Error(`Fly ${args[0]} failed (${result.status ?? 'unavailable'}); provider output withheld.`);
    return result.stdout;
  };
  return {
    appExists: async (app) => {
      const output = run(['apps', 'list', '--json']);
      let apps;
      try { apps = JSON.parse(output); } catch { throw new Error('Fly returned an unreadable app list; provider output withheld.'); }
      const rows = Array.isArray(apps) ? apps : apps?.apps ?? [];
      return rows.some((row) => (row.name ?? row.Name ?? row.id) === app);
    },
    setSecrets: async (app, secrets) => run(['secrets', 'import', '--app', app],
      `${Object.entries(secrets).map(([key, value]) => `${key}=${value}`).join('\n')}\n`),
    restart: async (app) => run(['restart', app, '--yes']),
  };
}

function selectedCompany({ slug, company, companies }) {
  if (company) return company;
  if (companies) {
    const found = companies.find((row) => row.slug === slug);
    if (found) return found;
    throw new UsageError(`No company ${slug} in the supplied registry.`);
  }
  return companiesFrom(['--slug', slug])[0];
}

async function applyProviderKeysDetailed({
  slug,
  projectId,
  teamId,
  token,
  company: suppliedCompany,
  companies,
  dryRun = true,
  keys,
  env = process.env,
  keyStdin = false,
  stdin,
  fetchImpl = fetch,
  vercel,
  fly,
  log = console.log,
} = {}) {
  const company = selectedCompany({ slug, company: suppliedCompany, companies });
  const plan = providerKeyPlan(company);
  if (dryRun) {
    printPlan(plan, log);
    return { dryRun: true, plan, applied: [...SHARED_VARIABLES], skipped: [] };
  }
  const providerKeys = keys ?? readProviderKeys({ env, keyStdin, stdin });
  requireKeys(providerKeys, ['anthropic', 'fal', 'kimi']);
  const liveToken = token ?? vercelToken(env);
  const v = vercel ?? makeVercelAdapter({ env, teamId, token: liveToken, fetchImpl });
  const f = fly ?? makeFlyAdapter();
  const project = projectId ? { id: projectId } : await v.getProject(plan.projectName);
  if (!project?.id) throw new Error(`Vercel project ${plan.projectName} has no id.`);
  const linked = await linkSharedVariables({
    projectId: project.id,
    teamId: teamId ?? env.FLEET_VERCEL_TEAM ?? TEAM,
    token: liveToken,
    dryRun: false,
    fetchImpl,
  });
  const applied = [...linked.applied];
  for (const name of linked.applied) log(`${plan.slug}: linked shared variable ${name}.`);
  for (const { name, reason } of linked.skipped) {
    log(`${plan.slug}: ${name} was not linked (${reason}); using project-variable fallback.`);
    await v.setProjectVariable({ key: name, value: providerKeys[PROVIDER_FOR_VARIABLE[name]], projectId: project.id });
    applied.push(name);
    log(`${plan.slug}: set project variable ${name}.`);
  }
  const skipped = [];
  let flyApp = null;
  if (await f.appExists(plan.flyApp)) {
    await f.setSecrets(plan.flyApp, {
      ANTHROPIC_API_KEY: providerKeys.anthropic,
      FAL_KEY: providerKeys.fal,
    });
    if (!applied.includes('ANTHROPIC_API_KEY')) applied.push('ANTHROPIC_API_KEY');
    flyApp = plan.flyApp;
    log(`${plan.slug}: set Anthropic and fal secrets on ${plan.flyApp}.`);
  } else {
    skipped.push({ name: plan.flyApp, reason: 'Fly app does not exist' });
    log(`${plan.slug}: ${plan.flyApp} does not exist; skipped Fly secrets.`);
  }
  return { dryRun: false, plan, project, applied, skipped, flyApp };
}

export async function applyProviderKeys(options = {}) {
  const { applied, skipped } = await applyProviderKeysDetailed(options);
  return { applied, skipped };
}

export async function setupFleetWorkspace({ env = process.env, create = false, fetchImpl = fetch, log = console.log } = {}) {
  const adminKey = requireAdminKey(env);
  const result = await findOrCreateWorkspace(adminKey, FLEET_WORKSPACE_NAME, fetchImpl, { create });
  if (!result.workspace) {
    log(`Anthropic workspace ${FLEET_WORKSPACE_NAME} was not found; rerun --setup --create to create it explicitly.`);
    return result;
  }
  log(`Anthropic workspace ${result.workspace.id} "${result.workspace.name}"${result.created ? ' created' : ' found'}.`);
  return result;
}

export async function checkFleetProviderKey({ env = process.env, keys, keyStdin = false, stdin, fetchImpl = fetch, log = console.log } = {}) {
  const adminKey = requireAdminKey(env);
  const providerKeys = keys ?? readProviderKeys({ env, keyStdin, stdin });
  requireKeys(providerKeys, ['anthropic']);
  const { workspace } = await findOrCreateWorkspace(adminKey, FLEET_WORKSPACE_NAME, fetchImpl, { create: false });
  if (!workspace) {
    log(`Anthropic workspace ${FLEET_WORKSPACE_NAME} was not found.`);
    return false;
  }
  const active = await workspaceKeys(adminKey, workspace.id, fetchImpl);
  const matched = active.find((key) => keyMatchesHint(providerKeys.anthropic, key.partial_key_hint));
  log(matched
    ? `The stored fleet key matches active workspace key ${matched.name ?? matched.id}.`
    : `The stored fleet key does not match an active key in ${FLEET_WORKSPACE_NAME}.`);
  return Boolean(matched);
}

export async function rotateProviderKeys({
  provider = 'anthropic',
  companies,
  dryRun = true,
  keys,
  env = process.env,
  keyStdin = false,
  stdin,
  fetchImpl = fetch,
  vercel,
  fly,
  log = console.log,
} = {}) {
  if (provider !== 'anthropic') throw new UsageError('Only --rotate anthropic is supported.');
  const registry = companies ?? companiesFrom([]);
  if (dryRun) {
    for (const company of registry) await applyProviderKeys({ company, dryRun: true, log });
    for (const company of registry) log(`DRY RUN ${company.slug}: redeploy Vercel and restart its AI worker if present.`);
    log(`DRY RUN: after every redeploy succeeds, set the previous active key in ${FLEET_WORKSPACE_NAME} inactive; pass --yes to rotate.`);
    return { dryRun: true };
  }
  const providerKeys = keys ?? readProviderKeys({ env, keyStdin, stdin });
  requireKeys(providerKeys, ['anthropic', 'fal', 'kimi']);
  const adminKey = requireAdminKey(env);
  const { workspace } = await findOrCreateWorkspace(adminKey, FLEET_WORKSPACE_NAME, fetchImpl, { create: false });
  if (!workspace) throw new Error(`Anthropic workspace ${FLEET_WORKSPACE_NAME} was not found.`);
  const before = await workspaceKeys(adminKey, workspace.id, fetchImpl);
  if (!before.some((key) => keyMatchesHint(providerKeys.anthropic, key.partial_key_hint))) {
    throw new Error(`The new fleet key is not an active key in ${FLEET_WORKSPACE_NAME}; no company was changed.`);
  }
  const liveToken = vercelToken(env);
  const v = vercel ?? makeVercelAdapter({ env, token: liveToken, fetchImpl });
  const f = fly ?? makeFlyAdapter();
  const results = [];
  for (const company of registry) {
    results.push(await applyProviderKeysDetailed({ company, dryRun: false, keys: providerKeys, token: liveToken, fetchImpl, vercel: v, fly: f, log }));
  }
  for (const result of results) {
    await v.redeploy({
      projectName: result.plan.projectName,
      branch: result.plan.slug === 'test' ? 'main' : 'release',
    });
    log(`${result.plan.slug}: production redeploy requested.`);
    if (result.flyApp) {
      await f.restart(result.flyApp);
      log(`${result.plan.slug}: restarted ${result.flyApp}.`);
    }
  }
  const active = await workspaceKeys(adminKey, workspace.id, fetchImpl);
  const old = active.filter((key) => !keyMatchesHint(providerKeys.anthropic, key.partial_key_hint));
  if (old.length > 1) throw new Error('More than one previous active workspace key remains; redeploys completed, but no old key was deactivated. Deactivate the intended key explicitly.');
  if (old.length === 1) {
    await deactivateWorkspaceKey(adminKey, old[0].id, fetchImpl);
    log(`Previous workspace key ${old[0].name ?? old[0].id} is inactive.`);
  } else log('No previous active workspace key remains.');
  return { dryRun: false, results };
}

const USAGE = 'Use --setup [--create], --check, --apply --slug <slug>, or --rotate anthropic. Changes are dry runs unless --yes is present.';

function option(args, name) {
  try { return optionValue(args, name); }
  catch (caught) { throw new UsageError(caught instanceof Error ? caught.message : caught); }
}

export async function runProviderKeysCli(args, {
  env = process.env,
  fetchImpl = fetch,
  vercel,
  fly,
  companies,
  stdin,
  log = console.log,
  error = console.error,
} = {}) {
  let keys = readProviderKeys({ env });
  const safeText = (value) => redactSecrets(value, [
    ...Object.values(keys), env.ANTHROPIC_ADMIN_KEY, env.FLEET_VERCEL_TOKEN, env.VERCEL_TOKEN,
  ]);
  const safeLog = (value) => log(safeText(value));
  try {
    const modes = ['--setup', '--check', '--apply', '--rotate'].filter((mode) => args.includes(mode));
    if (modes.length !== 1) throw new UsageError(USAGE);
    if (args.includes('--key-stdin')) keys = readProviderKeys({ env, keyStdin: true, stdin });
    if (modes[0] === '--setup') {
      const { workspace } = await setupFleetWorkspace({ env, create: args.includes('--create'), fetchImpl, log: safeLog });
      return workspace ? 0 : 1;
    }
    if (modes[0] === '--check') {
      return await checkFleetProviderKey({ env, keys, fetchImpl, log: safeLog }) ? 0 : 1;
    }
    if (modes[0] === '--apply') {
      const slug = option(args, 'slug');
      if (!slug?.trim()) throw new UsageError('--apply needs --slug <slug>.');
      await applyProviderKeys({ slug, companies, dryRun: !args.includes('--yes'), keys, vercel, fly, env, fetchImpl, log: safeLog });
      return 0;
    }
    const provider = option(args, 'rotate');
    if (provider !== 'anthropic') throw new UsageError('--rotate takes anthropic.');
    await rotateProviderKeys({ provider, companies, dryRun: !args.includes('--yes'), keys, env, fetchImpl, vercel, fly, log: safeLog });
    return 0;
  } catch (caught) {
    error(safeText(caught instanceof Error ? caught.message : caught));
    return caught instanceof UsageError ? 2 : 1;
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  process.exitCode = await runProviderKeysCli(process.argv.slice(2));
}
