#!/usr/bin/env node
/**
 * Shared AI provider keys (owner decision D14). All changes are dry runs unless --yes is present.
 *
 *   node scripts/fleet/provider-keys.mjs --setup [--create --yes]
 *   node scripts/fleet/provider-keys.mjs --check [--key-stdin]
 *   node scripts/fleet/provider-keys.mjs --apply --slug <slug> [--yes] [--key-stdin]
 *   node scripts/fleet/provider-keys.mjs --rotate anthropic [--yes] [--key-stdin]
 *   node scripts/fleet/provider-keys.mjs --rotate anthropic (--retire-old | --retire <id-or-name>) [--yes]
 *
 * Secret source: FLEET_ANTHROPIC_API_KEY, FLEET_FAL_KEY and FLEET_KIMI_API_KEY. With
 * --key-stdin, stdin is a JSON object using those names (or anthropic, fal and kimi).
 * ANTHROPIC_ADMIN_KEY is needed for setup, check and rotation. Live Vercel calls use
 * FLEET_VERCEL_TOKEN or VERCEL_TOKEN. FLEET_ROTATION_STATE_FILE persists mode-0600 move evidence
 * for the separate retirement step. Nothing prints a secret.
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
import {
  ANTHROPIC_VARIABLES,
  currentFlyRelease,
  printProviderRotationPlan,
  providerHolders,
  verifyFlyHolder,
  verifyVercelHolder,
  waitForFlyHolder,
  waitForVercelHolder,
} from './lib/providerRotation.mjs';
import {
  readRotationState,
  recordHolderReady,
  recordHolderWrite,
  recordSharedWrite,
  rotationStatePath,
  startRotationState,
} from './lib/rotationState.mjs';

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

async function vercelRequest(fetchImpl, teamId, token, path, { method = 'GET', body } = {}) {
  const separator = path.includes('?') ? '&' : '?';
  const response = await fetchImpl(`https://api.vercel.com${path}${separator}teamId=${encodeURIComponent(teamId)}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { response, json: await response.json().catch(() => ({})) };
}

function sharedRows(json) {
  return Array.isArray(json) ? json : json?.data ?? json?.envs ?? [];
}

function targetMatches(row) {
  return TARGET.every((target) => (row?.target ?? []).includes(target));
}

export async function linkSharedVariables({ projectId, teamId, token, dryRun = true, fetchImpl = fetch, expectedValues } = {}) {
  if (dryRun) return { applied: [...SHARED_VARIABLES], skipped: [] };
  if (!projectId || !teamId || !token) throw new UsageError('linkSharedVariables needs projectId, teamId and token for a live link.');
  const request = (path, options) => vercelRequest(fetchImpl, teamId, token, path, options);
  let shared;
  try {
    const { response, json } = await request('/v1/env');
    if (!response.ok) throw new Error('lookup failed');
    shared = sharedRows(json);
  } catch {
    return { applied: [], skipped: SHARED_VARIABLES.map((name) => ({ name, reason: 'shared-variable lookup failed' })) };
  }
  const applied = [];
  const skipped = [];
  for (const name of SHARED_VARIABLES) {
    const row = shared.find((candidate) => candidate.key === name);
    if (!row?.id) {
      skipped.push({ name, reason: 'team shared variable not found' });
      continue;
    }
    try {
      // Verified against Vercel OpenAPI updateSharedEnvVariable on 2026-11-11.
      const { response, json } = await request('/v1/env', {
        method: 'PATCH', body: { updates: { [row.id]: { projectIdUpdates: { link: [projectId] } } } },
      });
      if (response.ok && !(json.failed ?? []).length && (json.updated ?? []).some((item) => item.id === row.id)) {
        applied.push(name);
        continue;
      }
      if (response.status !== 409) {
        skipped.push({ name, reason: `shared-variable link returned HTTP ${response.status}` });
        continue;
      }
      const existing = await request(`/v1/env/${encodeURIComponent(row.id)}`);
      const current = existing.json;
      const linked = existing.response.ok && targetMatches(current) && (current.projectId ?? []).includes(projectId);
      const valueVerified = expectedValues?.[name] !== undefined && current.value === expectedValues[name];
      if (linked && valueVerified) applied.push(name);
      else skipped.push({ name, reason: linked ? 'existing link target is correct but its value is not verified' : 'existing link has the wrong project or target' });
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
  log('  - set APP_ANTHROPIC_API_KEY with `supabase secrets set` by hand if an Edge Function is enabled; none is today');
  log('  - no values shown and no remote changes made; pass --yes to apply');
}

function makeVercelAdapter({ env, teamId, token, fetchImpl }) {
  const team = teamId ?? env.FLEET_VERCEL_TEAM ?? TEAM;
  const request = async (path, { method = 'GET', body } = {}) => {
    const { response, json } = await vercelRequest(fetchImpl, team, token, path, { method, body });
    if (!response.ok) throw new Error(`Vercel ${method} ${path.split('?')[0]} returned HTTP ${response.status}; response body withheld.`);
    if ((json.failed ?? []).length) throw new Error(`Vercel ${method} ${path.split('?')[0]} reported a failed item; response body withheld.`);
    return json;
  };
  return {
    getProject: async (name) => request(`/v9/projects/${encodeURIComponent(name)}`),
    setProjectVariable: async ({ key, value, projectId }) => {
      const result = await request(`/v10/projects/${encodeURIComponent(projectId)}/env?upsert=true`, {
        method: 'POST', body: { key, value, type: 'encrypted', target: TARGET },
      });
      const row = result.created?.[0] ?? result.env ?? result;
      return { id: row.id ?? result.created?.id, key, updatedAt: row.updatedAt ?? row.updated_at ?? row.createdAt ?? row.created_at };
    },
    updateSharedVariable: async ({ key, value }) => {
      const rows = sharedRows(await request('/v1/env'));
      const row = rows.find((candidate) => candidate.key === key);
      if (!row?.id) throw new Error(`Team shared variable ${key} was not found; create it before rotating.`);
      // Verified against Vercel OpenAPI updateSharedEnvVariable: a value write, not a link.
      const result = await request('/v1/env', { method: 'PATCH', body: { updates: { [row.id]: { value } } } });
      const updated = (result.updated ?? []).find((item) => item.id === row.id);
      if (!updated) throw new Error(`Vercel did not confirm the new value for shared variable ${key}.`);
      return { id: row.id, key, updatedAt: updated.updatedAt ?? updated.updated_at };
    },
    listProjectVariables: async (projectId) => request(`/v10/projects/${encodeURIComponent(projectId)}/env`),
    redeploy: async ({ projectName, branch }) => request('/v13/deployments?forceNew=1', {
      method: 'POST',
      body: {
        name: projectName, target: 'production',
        gitSource: { type: 'github', repo: 'wasselre/wassel-developers', ref: branch },
      },
    }),
    getDeployment: async (id) => request(`/v13/deployments/${encodeURIComponent(id)}`),
    latestProductionDeployment: async (projectId) => {
      const result = await request(`/v7/deployments?projectId=${encodeURIComponent(projectId)}&target=production&state=READY&limit=20`);
      return (result.deployments ?? []).sort((a, b) => Number(b.createdAt ?? b.created ?? 0) - Number(a.createdAt ?? a.created ?? 0))[0] ?? null;
    },
    readVersion: async (origin) => {
      try {
        const response = await fetchImpl(`${new URL(origin).origin}/api/version`, { cache: 'no-store' });
        if (!response.ok) return null;
        return await response.json().catch(() => null);
      } catch { return null; }
    },
  };
}

function makeFlyAdapter() {
  const run = (args, input) => {
    const result = spawnSync('fly', args, { input, encoding: 'utf8', maxBuffer: 1 << 26 });
    if (result.status !== 0) {
      const error = new Error(`Fly ${args[0]} failed (${result.status ?? 'unavailable'}); provider output withheld.`);
      if (result.error?.code === 'ENOENT') error.code = 'FLY_CLI_UNAVAILABLE';
      throw error;
    }
    return result.stdout;
  };
  const jsonOutput = (output, label) => {
    try { return JSON.parse(output); } catch { throw new Error(`Fly returned an unreadable ${label}; provider output withheld.`); }
  };
  return {
    isAvailable: async () => spawnSync('fly', ['--version'], { encoding: 'utf8' }).status === 0,
    appExists: async (app) => {
      const rows = jsonOutput(run(['apps', 'list', '--json']), 'app list');
      return (Array.isArray(rows) ? rows : rows?.apps ?? []).some((row) => (row.name ?? row.Name ?? row.id) === app);
    },
    setSecrets: async (app, secrets, { stage = false } = {}) => run(['secrets', 'import', '--app', app, ...(stage ? ['--stage'] : [])],
      `${Object.entries(secrets).map(([key, value]) => `${key}=${value}`).join('\n')}\n`),
    restart: async (app) => run(['restart', app, '--yes']),
    // NOT VERIFIED against docs: fly CLI JSON envelopes for secrets, releases and machines.
    listSecrets: async (app) => jsonOutput(run(['secrets', 'list', '--app', app, '--json']), 'secret list'),
    getRelease: async (app) => jsonOutput(run(['releases', '--app', app, '--json']), 'release'),
    listMachines: async (app) => jsonOutput(run(['machines', 'list', '--app', app, '--json']), 'machine list'),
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
    expectedValues: Object.fromEntries(SHARED_VARIABLES.map((name) => [name, providerKeys[PROVIDER_FOR_VARIABLE[name]]])),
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
  if (f.isAvailable && !(await f.isAvailable())) {
    skipped.push({ name: plan.flyApp, reason: 'Fly not checked (CLI unavailable)' });
    log(`${plan.slug}: Fly not checked (CLI unavailable); skipped Fly secrets.`);
  } else {
    try {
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
    } catch (error) {
      if (error.code !== 'FLY_CLI_UNAVAILABLE') throw error;
      skipped.push({ name: plan.flyApp, reason: 'Fly not checked (CLI unavailable)' });
      log(`${plan.slug}: Fly not checked (CLI unavailable); skipped Fly secrets.`);
    }
  }
  return { dryRun: false, plan, project, applied, skipped, flyApp };
}

export async function applyProviderKeys(options = {}) {
  const { applied, skipped } = await applyProviderKeysDetailed(options);
  return { applied, skipped };
}

export async function setupFleetWorkspace({ env = process.env, create = false, dryRun = false, fetchImpl = fetch, log = console.log } = {}) {
  const adminKey = requireAdminKey(env);
  if (create && dryRun) {
    const existing = await findOrCreateWorkspace(adminKey, FLEET_WORKSPACE_NAME, fetchImpl, { create: false });
    if (existing.workspace) log(`Anthropic workspace ${existing.workspace.id} "${existing.workspace.name}" found.`);
    else log(`DRY RUN: would create ${FLEET_WORKSPACE_NAME}; no workspace was created. Pass --setup --create --yes to create it.`);
    return { ...existing, wouldCreate: !existing.workspace };
  }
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

async function resolveRotationHolders(candidates, vercel, fly, log) {
  const holders = [];
  for (const candidate of candidates) {
    if (candidate.kind === 'vercel') {
      const project = await vercel.getProject(candidate.projectName);
      if (!project?.id) throw new Error(`Vercel project ${candidate.projectName} has no id.`);
      holders.push({ ...candidate, projectId: project.id });
    } else if (await fly.appExists(candidate.app)) holders.push(candidate);
    else log(`${candidate.id}: app does not exist; not a current holder.`);
  }
  return holders;
}

const FILE_AI_PROVISION_REMINDER = 'Rerun node scripts/file-ai/provision-local.mjs with its usual --source-project, --team and --vercel-cli arguments so a later file-AI deploy cannot re-import the retired key.';

export async function rotateProviderKeys({
  provider = 'anthropic',
  companies,
  dryRun = true,
  retireOld = false,
  retire,
  keys,
  env = process.env,
  keyStdin = false,
  stdin,
  fetchImpl = fetch,
  vercel,
  fly,
  sleep,
  pollAttempts,
  now = () => new Date(),
  stateFile,
  log = console.log,
} = {}) {
  if (provider !== 'anthropic') throw new UsageError('Only --rotate anthropic is supported.');
  if (retireOld && retire) throw new UsageError('Choose only one of --retire-old or --retire <id-or-name>.');
  const registry = companies ?? companiesFrom([]);
  const candidates = providerHolders(registry);
  const retiring = retireOld || Boolean(retire);
  if (dryRun) {
    printProviderRotationPlan(candidates, log, { retireOld, retire });
    return { dryRun: true, holders: candidates.map(({ id, kind }) => ({ id, kind })) };
  }
  let moved = 0;
  let total = candidates.length;
  let retirementAttempted = false;
  const statePath = stateFile ?? rotationStatePath(env);
  try {
    const providerKeys = keys ?? readProviderKeys({ env, keyStdin, stdin });
    requireKeys(providerKeys, ['anthropic']);
    const adminKey = requireAdminKey(env);
    const { workspace } = await findOrCreateWorkspace(adminKey, FLEET_WORKSPACE_NAME, fetchImpl, { create: false });
    if (!workspace) throw new Error(`Anthropic workspace ${FLEET_WORKSPACE_NAME} was not found.`);
    const active = await workspaceKeys(adminKey, workspace.id, fetchImpl);
    const matching = active.filter((key) => keyMatchesHint(providerKeys.anthropic, key.partial_key_hint));
    if (matching.length !== 1) {
      throw new Error(`The new fleet key must match exactly one active key in ${FLEET_WORKSPACE_NAME}; no holder was changed.`);
    }
    const [newKey] = matching;
    const newKeyCreatedAt = newKey.created_at ?? newKey.createdAt;
    if (!Number.isFinite(Date.parse(newKeyCreatedAt ?? ''))) throw new Error('The new Anthropic workspace key has no readable created_at; rotation cannot prove holder writes came later.');
    const liveToken = vercelToken(env);
    const v = vercel ?? makeVercelAdapter({ env, token: liveToken, fetchImpl });
    const f = fly ?? makeFlyAdapter();
    if (f.isAvailable && !(await f.isAvailable())) throw new Error('Fly CLI unavailable; rotation cannot verify every holder.');
    const holders = await resolveRotationHolders(candidates, v, f, log);
    total = holders.length;
    let rotationState;
    if (retiring) {
      rotationState = readRotationState(statePath);
      if (rotationState.workspaceId !== workspace.id || rotationState.newKey.id !== newKey.id
        || Date.parse(rotationState.newKey.createdAt) !== Date.parse(newKeyCreatedAt)) {
        throw new Error('Retirement refused: the move-run state belongs to a different workspace or new key.');
      }
    } else {
      rotationState = startRotationState({ path: statePath, workspaceId: workspace.id, newKey, now });
    }

    if (retiring) {
      const unmoved = [];
      for (const holder of holders) {
        const evidence = holder.kind === 'vercel'
          ? await verifyVercelHolder({ vercel: v, holder, expectedKey: providerKeys.anthropic, newKey, rotationState })
          : await verifyFlyHolder({ fly: f, holder, expectedKey: providerKeys.anthropic, newKey, rotationState });
        if (evidence.moved) {
          moved += 1;
          log(`${holder.id}: new-key evidence confirmed (${evidence.evidence}).`);
        } else {
          unmoved.push(`${holder.id}: ${evidence.reason}`);
          log(`${holder.id}: NOT MOVED (${evidence.reason}).`);
        }
      }
      if (unmoved.length) throw new Error(`Retirement refused; ${unmoved.length} holders are unmoved. ${unmoved.join('; ')}`);
      const old = active.filter((key) => !keyMatchesHint(providerKeys.anthropic, key.partial_key_hint));
      let selected;
      if (retire) {
        const matches = old.filter((key) => key.id === retire || key.name === retire);
        if (matches.length !== 1) throw new Error(`--retire must name exactly one old active key in ${FLEET_WORKSPACE_NAME}; it must not match the new key hint.`);
        [selected] = matches;
      } else {
        if (old.length > 1) throw new Error('More than one old active key remains; use --retire <key id or name> explicitly.');
        [selected] = old;
      }
      if (!selected) {
        log('No previous active workspace key remains.');
        log(FILE_AI_PROVISION_REMINDER);
        return { dryRun: false, moved, total, retired: null };
      }
      retirementAttempted = true;
      await deactivateWorkspaceKey(adminKey, selected.id, fetchImpl);
      log(`Previous workspace key ${selected.name ?? selected.id} is inactive after ${moved} of ${total} holders were verified.`);
      log(FILE_AI_PROVISION_REMINDER);
      return { dryRun: false, moved, total, retired: selected.id };
    }

    for (const name of ANTHROPIC_VARIABLES) {
      const written = await v.updateSharedVariable({ key: name, value: providerKeys.anthropic });
      recordSharedWrite({ path: statePath, name, variableId: written.id, writtenAt: written.updatedAt ?? now() });
      log(`Updated team shared variable ${name} with the new Anthropic value.`);
    }
    const results = [];
    for (const holder of holders) {
      if (holder.kind === 'vercel') {
        for (const name of ANTHROPIC_VARIABLES) {
          const written = await v.setProjectVariable({ key: name, value: providerKeys.anthropic, projectId: holder.projectId });
          recordHolderWrite({ path: statePath, holder, name, variableId: written?.id, writtenAt: written?.updatedAt ?? written?.updated_at ?? now() });
        }
        const deployment = await v.redeploy({ projectName: holder.projectName, branch: holder.branch });
        const deploymentId = deployment.id ?? deployment.uid;
        if (!deploymentId) throw new Error(`${holder.id}: Vercel did not return a deployment id.`);
        await waitForVercelHolder({ vercel: v, holder, deploymentId, sleep, attempts: pollAttempts ?? 90 });
        recordHolderReady({ path: statePath, holder, deploymentId, readyAt: now() });
        results.push({ id: holder.id, moved: true, deploymentId });
        log(`${holder.id}: value writes confirmed; production deployment ${deploymentId} is READY and serving.`);
      } else {
        const written = await f.setSecrets(holder.app, { ANTHROPIC_API_KEY: providerKeys.anthropic }, { stage: true });
        recordHolderWrite({ path: statePath, holder, name: 'ANTHROPIC_API_KEY', writtenAt: written?.updatedAt ?? written?.updated_at ?? now() });
        await f.restart(holder.app);
        const release = currentFlyRelease(await f.getRelease(holder.app));
        if (!release) throw new Error(`${holder.id}: Fly did not return a current release id.`);
        await waitForFlyHolder({ fly: f, app: holder.app, sleep, attempts: pollAttempts ?? 60 });
        recordHolderReady({ path: statePath, holder, releaseId: release.id, readyAt: now() });
        results.push({ id: holder.id, moved: true, releaseId: release.id });
        log(`${holder.id}: staged value write and one restart confirmed; release ${release.id} has healthy machines.`);
      }
      moved += 1;
    }
    log(`${moved} of ${total} holders moved; old key still active. Run --check, then --rotate anthropic --retire-old --yes when every holder is confirmed.`);
    log(FILE_AI_PROVISION_REMINDER);
    return { dryRun: false, moved, total, results, retired: null, stateFile: statePath };
  } catch (caught) {
    if (!retirementAttempted) {
      log(`Rotation could not finish: ${caught instanceof Error ? caught.message : String(caught)}`);
      log(`old key still active; ${moved} of ${total} holders moved; safe to rerun`);
    }
    throw caught;
  }
}

const USAGE = 'Use --setup [--create --yes], --check, --apply --slug <slug>, or --rotate anthropic [--retire-old | --retire <id-or-name>]. Changes are dry runs unless --yes is present.';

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
      const { workspace, wouldCreate } = await setupFleetWorkspace({ env, create: args.includes('--create'), dryRun: !args.includes('--yes'), fetchImpl, log: safeLog });
      return workspace || wouldCreate ? 0 : 1;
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
    await rotateProviderKeys({
      provider, companies, dryRun: !args.includes('--yes'), keys, env, fetchImpl, vercel, fly, log: safeLog,
      retireOld: args.includes('--retire-old'), retire: option(args, 'retire'),
    });
    return 0;
  } catch (caught) {
    error(safeText(caught instanceof Error ? caught.message : caught));
    return caught instanceof UsageError ? 2 : 1;
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  process.exitCode = await runProviderKeysCli(process.argv.slice(2));
}
