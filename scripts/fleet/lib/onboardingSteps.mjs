import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { api, hostedRefusal, runSql } from './supabase.mjs';
import { writeCompanySecretsAsync } from './secrets.mjs';
import { controlRunner, literal, readRegistry, registrySource, upsertCompany } from './registry.mjs';
import { AUTH_SETTINGS, buildAuthPatch } from '../auth-settings.mjs';

export const SYSTEM_ADMINISTRATOR_PROFILE = 'ed8349bc-e083-46cb-9bcb-34727fb7fb78';
export const EXTRA_FUNCTIONS = ['hatif-call', 'hatif-contact-sync', 'maqsam-auto-import'];
export const FUNCTIONS = ['invite-user', 'delete-user', ...EXTRA_FUNCTIONS];

export const quote = (value) => `'${String(value).replaceAll("'", "''")}'`;

export function assertSafeCompanyNames(nameEn, nameAr) {
  if ([nameEn, nameAr].some((name) => String(name).includes('{{') || String(name).includes('}}'))) {
    throw new Error('Company names cannot contain {{ or }}.');
  }
}

export function companyArguments(argv) {
  const option = (name) => {
    const index = argv.indexOf(`--${name}`);
    if (index === -1) return undefined;
    const value = argv[index + 1];
    if (value === undefined || value.startsWith('--')) throw new Error(`--${name} needs a value.`);
    return value;
  };
  const required = (name) => {
    const value = option(name);
    if (!value) throw new Error(`Pass --${name}.`);
    return value;
  };
  const slug = required('slug');
  if (!/^[a-z][a-z0-9-]{1,30}$/.test(slug)) throw new Error('Use a short lowercase slug.');
  const edition = option('edition') ?? 'developers';
  if (!['developers', 'marketers'].includes(edition)) throw new Error('Use --edition developers or marketers.');
  const ring = option('ring');
  if (ring !== undefined && !['test', 'rest'].includes(ring)) throw new Error('Use --ring test or rest.');
  const nameEn = required('name-en');
  const nameAr = required('name-ar');
  assertSafeCompanyNames(nameEn, nameAr);
  return {
    slug,
    nameEn,
    nameAr,
    ownerEmail: required('owner-email'),
    ownerName: required('owner-name'),
    edition,
    ring,
    dryRun: argv.includes('--dry-run'),
    resume: argv.includes('--resume'),
    skipHosting: argv.includes('--skip-hosting'),
    rotateEmailKey: argv.includes('--rotate-email-key'),
    changeRing: argv.includes('--change-ring'),
  };
}

export async function ensureKeys(ref, slug, call = api, writeSecrets = writeCompanySecretsAsync) {
  const keys = await call(`/projects/${ref}/api-keys?reveal=true`);
  const key = (name) => keys.find((entry) => entry.name === name)?.api_key;
  if (!key('anon') || !key('service_role')) throw new Error('The project has no anon or service_role key.');
  await writeSecrets(slug, { ref, anonKey: key('anon'), serviceRoleKey: key('service_role') });
  return { anonKey: key('anon'), serviceRoleKey: key('service_role') };
}

export async function configureAuth(ref, origin, reachableOrigin, emailPatch = {}, call = api) {
  await call(`/projects/${ref}/config/auth`, {
    method: 'PATCH',
    body: { ...buildAuthPatch(AUTH_SETTINGS, { origin, reachableOrigin }, { redirects: true }), ...emailPatch },
  });
}

export async function setVaultSecret(ref, name, value, query = runSql) {
  await query(ref, `DO $vault$ DECLARE existing uuid; BEGIN
    SELECT id INTO existing FROM vault.secrets WHERE name = ${quote(name)};
    IF existing IS NULL THEN PERFORM vault.create_secret(${quote(value)}, ${quote(name)});
    ELSE PERFORM vault.update_secret(existing, ${quote(value)}); END IF;
  END $vault$;`);
}

export async function authRequest(url, apiKey, path, body, { method = 'POST', fetchImpl = fetch } = {}) {
  const response = await fetchImpl(`${url}/auth/v1${path}`, {
    method,
    headers: { apikey: apiKey, Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  return { ok: response.ok, status: response.status, data };
}

export async function findAuthUserByEmail({ url, apiKey, email, fetchImpl }) {
  for (let page = 1; ; page += 1) {
    const result = await authRequest(url, apiKey, `/admin/users?page=${page}&per_page=50`, undefined, { method: 'GET', fetchImpl });
    if (!result.ok) throw new Error(`Could not look up the owner's login: ${result.status} ${result.data?.error_code ?? result.data?.msg ?? ''}`);
    const users = result.data.users ?? [];
    const match = users.find((user) => user.email?.toLowerCase() === email.toLowerCase());
    if (match) return match;
    if (users.length < 50) return null;
  }
}

async function ensureOwnerMetadata({ url, apiKey, user, name, fetchImpl }) {
  if (!user?.id || (user.user_metadata?.owner === true && (!name || user.user_metadata.name === name))) return;
  const updated = await authRequest(url, apiKey, `/admin/users/${encodeURIComponent(user.id)}`, {
    user_metadata: { ...user.user_metadata, owner: true, ...(name ? { name } : {}) },
  }, { method: 'PUT', fetchImpl });
  if (!updated.ok) throw new Error(`Could not set the owner's metadata: ${updated.status} ${updated.data?.error_code ?? updated.data?.msg ?? ''}`);
}

export async function sendOwnerPasswordEmail({ url, apiKey, email, name, origin, user, fetchImpl, skipSignedIn = false }) {
  const owner = user ?? await findAuthUserByEmail({ url, apiKey, email, fetchImpl });
  if (skipSignedIn && owner?.last_sign_in_at) return { delivery: 'already-signed-in', authId: owner.id, emailSent: false };
  await ensureOwnerMetadata({ url, apiKey, user: owner, name, fetchImpl });
  const redirect = `${origin}/auth/reset-password`;
  const sent = await authRequest(url, apiKey, `/recover?redirect_to=${encodeURIComponent(redirect)}`, { email }, { fetchImpl });
  if (!sent.ok) throw new Error(`Could not send the owner's password email: ${sent.status} ${sent.data?.error_code ?? sent.data?.msg ?? ''}`);
  return { delivery: 'recovery', authId: owner?.id ?? null, emailSent: true };
}

export async function sendOwnerSignInEmail({ url, apiKey, email, name, origin, fetchImpl, skipSignedIn = false }) {
  let user = await findAuthUserByEmail({ url, apiKey, email, fetchImpl });
  if (skipSignedIn && user?.last_sign_in_at) return { delivery: 'already-signed-in', authId: user.id, emailSent: false };
  if (!user?.last_sign_in_at) {
    const redirect = `${origin}/auth/reset-password`;
    const invited = await authRequest(url, apiKey, `/invite?redirect_to=${encodeURIComponent(redirect)}`, {
      email, data: { owner: true, name },
    }, { fetchImpl });
    if (invited.ok && invited.data.id) return { delivery: 'invite', authId: invited.data.id, emailSent: true };
    if (!['email_exists', 'user_already_exists'].includes(invited.data?.error_code)) {
      throw new Error(`Could not invite the owner: ${invited.status} ${invited.data?.error_code ?? invited.data?.msg ?? ''}`);
    }
    user = await findAuthUserByEmail({ url, apiKey, email, fetchImpl });
    if (skipSignedIn && user?.last_sign_in_at) return { delivery: 'already-signed-in', authId: user.id, emailSent: false };
  }
  if (!user?.id) throw new Error('The owner login could not be found after inviting.');
  await sendOwnerPasswordEmail({ url, apiKey, email, name, origin, user, fetchImpl, skipSignedIn });
  return { delivery: 'recovery', authId: user.id, emailSent: true };
}

export async function ensureOwner({ ref, url, serviceRoleKey, email, name, origin, runQuery = runSql, fetchImpl, sendEmail = true }) {
  const known = await runQuery(ref, `SELECT id, auth_uid FROM public.users WHERE lower(email) = lower(${quote(email)})`);
  if (known[0]?.auth_uid) {
    const sent = sendEmail
      ? await sendOwnerPasswordEmail({ url, apiKey: serviceRoleKey, email, origin, fetchImpl, skipSignedIn: true })
      : { emailSent: false };
    return { created: false, authId: known[0].auth_uid, emailSent: sent.emailSent };
  }
  const existing = sendEmail ? null : await findAuthUserByEmail({ url, apiKey: serviceRoleKey, email, fetchImpl });
  const sent = sendEmail
    ? await sendOwnerSignInEmail({ url, apiKey: serviceRoleKey, email, name, origin, fetchImpl, skipSignedIn: true })
    : { authId: existing?.id ?? null, delivery: 'not-sent', emailSent: false };
  if (known[0]) {
    await runQuery(ref, `UPDATE public.users SET auth_uid = ${sent.authId ? quote(sent.authId) : 'NULL'} WHERE id = ${quote(known[0].id)} AND auth_uid IS NULL`);
  } else {
    await runQuery(ref, `INSERT INTO public.users(name_ar, name_en, email, profile_id, auth_uid, is_active)
      VALUES (${quote(name)}, ${quote(name)}, ${quote(email)}, ${quote(SYSTEM_ADMINISTRATOR_PROFILE)}, ${sent.authId ? quote(sent.authId) : 'NULL'}, true)`);
  }
  return { created: sent.delivery === 'invite', authId: sent.authId, emailSent: sent.emailSent };
}

export async function writeCompanyProfile(ref, nameEn, nameAr, origin, query = runSql) {
  const exists = await query(ref, "SELECT to_regclass('public.app_company_profile') IS NOT NULL AS present");
  if (!exists[0].present) return false;
  await query(ref, `UPDATE public.app_company_profile SET display_name_en = ${quote(nameEn)}, display_name_ar = ${quote(nameAr)},
    website = coalesce(website, ${quote(origin)})`);
  return true;
}

export async function deployFunctions(ref, origin, {
  call = api,
  spawn = spawnSync,
  functionExists = (name) => existsSync(new URL(`../../../supabase/functions/${name}/`, import.meta.url)),
  configText = readFileSync(new URL('../../../supabase/config.toml', import.meta.url), 'utf8'),
} = {}) {
  await call(`/projects/${ref}/secrets`, {
    method: 'POST',
    body: [{ name: 'APP_PROJECT_REF', value: ref }, { name: 'APP_ORIGIN', value: origin }],
  });
  const present = FUNCTIONS.filter(functionExists);
  const missing = FUNCTIONS.filter((name) => !present.includes(name));
  const configured = present.filter((name) => name !== 'maqsam-auto-import'
    || new RegExp(`^\\[functions\\.${name}\\]\\s*$`, 'm').test(configText));
  const withoutJwt = present.filter((name) => name === 'maqsam-auto-import' && !configured.includes(name));
  const deploy = (names, noVerifyJwt = false) => {
    if (!names.length) return;
    const refusal = hostedRefusal(ref, 'deploy');
    if (refusal) throw new Error(refusal);
    const args = ['supabase', 'functions', 'deploy', ...names, '--project-ref', ref, '--use-api'];
    if (noVerifyJwt) args.push('--no-verify-jwt');
    const run = spawn('npx', args, { stdio: 'inherit', shell: process.platform === 'win32' });
    if (run.status !== 0) throw new Error('Edge Function deployment failed.');
  };
  deploy(configured);
  deploy(withoutJwt, true);
  return `deployed: ${present.join(', ') || 'none'}; missing directories skipped: ${missing.join(', ') || 'none'}${withoutJwt.length ? `; no-verify-jwt: ${withoutJwt.join(', ')}` : ''}`;
}

function writeLocalRegistry(registry, filePath) {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, `${JSON.stringify(registry, null, 2)}\n`);
}

const controlSnapshots = new Map();

function restoreControlSteps(steps = {}) {
  return Object.fromEntries(Object.entries(steps).map(([key, step]) => [key, {
    ...step, status: step.status === 'started' ? 'running' : step.status,
  }]));
}

export async function readFleetRegistry({
  source = registrySource(), file = 'fleet/companies.json', log = console.log, allowFileFallback = true, ...options
} = {}) {
  const registry = await readRegistry({ ...options, source, file, log, allowFileFallback });
  if (source === 'control') {
    const query = options.run ?? controlRunner({ file });
    let runs;
    try {
      const [row] = await query('SELECT control_private.onboarding_runs(1000) AS runs');
      runs = row?.runs ?? [];
    } catch (error) {
      if (!allowFileFallback) throw error;
      log(`WARNING: could not read control onboarding runs (${safeStepDetail(error?.message ?? error)}); using ${file} onboarding records. This is allowed only for status or dry-run.`);
      const stored = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
      return { ...registry, onboarding: stored.onboarding ?? {} };
    }
    const onboarding = {};
    for (const run of runs) {
      if (!run.slug || onboarding[run.slug]) continue;
      onboarding[run.slug] = { ...run, steps: restoreControlSteps(run.steps) };
      controlSnapshots.set(run.runId, structuredClone(onboarding[run.slug]));
    }
    return { ...registry, onboarding };
  }
  const stored = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  return { ...registry, onboarding: stored.onboarding ?? {} };
}

export async function startFleetOnboarding({
  slug,
  edition,
  githubRunId = process.env.GITHUB_RUN_ID ?? null,
  requestedBy = process.env.GITHUB_ACTOR ?? 'local',
  approvedBy = process.env.FLEET_ALLOWED_ACTOR ?? requestedBy,
}, {
  source = registrySource(), file = 'fleet/companies.json', ...options
} = {}) {
  if (source !== 'control') return null;
  const query = options.run ?? controlRunner({ file });
  const [row] = await query(`SELECT control_private.onboarding_run_start(${literal(slug)}, ${literal(edition)}, ${githubRunId ? literal(githubRunId) : 'NULL'}, ${literal(requestedBy)}, ${literal(approvedBy)}) AS id`);
  if (!row?.id) throw new Error('Control onboarding did not return a run id.');
  return row.id;
}

export async function upsertFleetOnboarding(slug, onboarding, {
  source = registrySource(), file = 'fleet/companies.json', log = console.log, ...options
} = {}) {
  if (source === 'control') {
    if (!onboarding.runId) throw new Error('Start the control onboarding run before recording steps.');
    const query = options.run ?? controlRunner({ file });
    const previous = controlSnapshots.get(onboarding.runId);
    const changed = Object.entries(onboarding.steps ?? {}).filter(([key, step]) => {
      const old = previous?.steps?.[key];
      return old?.status !== step.status || safeStepDetail(old?.detail) !== safeStepDetail(step.detail);
    });
    for (const [key, step] of changed) {
      const status = step.status === 'running' ? 'started' : step.status;
      await query(`SELECT control_private.onboarding_step_record(${literal(onboarding.runId)}, ${literal(key)}, ${literal(status)}, ${literal(safeStepDetail(step.detail))})`);
    }
    if (onboarding.status !== 'running' && (previous?.status !== onboarding.status || changed.length)) {
      const failed = Object.values(onboarding.steps ?? {}).find((step) => step.status === 'failed');
      const error = onboarding.status === 'failed' ? safeStepDetail(failed?.detail ?? 'onboarding failed') : null;
      await query(`SELECT control_private.onboarding_run_finish(${literal(onboarding.runId)}, ${literal(onboarding.status)}, ${error ? literal(error) : 'NULL'})`);
    }
    controlSnapshots.set(onboarding.runId, structuredClone(onboarding));
    return onboarding;
  }
  const current = await readFleetRegistry({ ...options, source, file, log });
  current.onboarding[slug] = onboarding;
  writeLocalRegistry(current, file);
  return onboarding;
}

export async function upsertFleetCompany(company, { source = registrySource(), file = 'fleet/companies.json', ...options } = {}) {
  if (source === 'control') return upsertCompany(company, { ...options, source });
  const current = await readFleetRegistry({ ...options, source, file });
  await upsertCompany({
    ...company,
    createdAt: current.companies[company.slug]?.createdAt ?? company.createdAt,
  }, { ...options, source, file });
  const updated = await readFleetRegistry({ ...options, source, file });
  updated.onboarding = current.onboarding;
  writeLocalRegistry(updated, file);
  return updated.companies[company.slug];
}

export async function recordCompany(entry) {
  return upsertFleetCompany(entry);
}

export function activeRegistryCompanies(companies, warn = console.warn) {
  return Object.entries(companies ?? {}).filter(([slug, company]) => {
    if (company?.status && company.status !== 'active') {
      warn(`Skipping ${slug}: registry status is ${company.status}.`);
      return false;
    }
    if (!company?.ref) {
      warn(`Skipping ${slug}: registry entry has no project ref.`);
      return false;
    }
    return true;
  });
}

export function safeStepDetail(value) {
  return String(value ?? '')
    .replace(/\bpostgres(?:ql)?:\/\/[^\s/@]+:[^\s/@]+@/gi, 'postgresql://[redacted]@')
    .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
    .replace(/Basic\s+\S+/gi, 'Basic [redacted]')
    .replace(/\b(?:sb_secret_|sb_publishable_|sbp_|sk-)[A-Za-z0-9_-]+\b/g, '[redacted]')
    .replace(/\bre_[A-Za-z0-9_-]+\b/g, '[redacted]')
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[redacted]')
    .replace(/("(?:token|password|secret|api[_-]?key)"\s*:\s*)("(?:\\.|[^"\\])*"|[^,\s}]+)/gi, '$1"[redacted]"')
    .replace(/(token|password|secret|api[_-]?key)(\s*[:=]\s*)\S+/gi, '$1$2[redacted]')
    .slice(0, 500);
}

export function createStepRecorder({
  slug,
  sink = (companySlug, onboarding) => upsertFleetOnboarding(companySlug, onboarding, registryOptions),
  initial,
  now = () => new Date().toISOString(),
  summaryPath = process.env.GITHUB_STEP_SUMMARY,
  registryOptions = {},
} = {}) {
  const onboarding = {
    runId: initial?.runId ?? globalThis.crypto.randomUUID(),
    startedAt: initial?.startedAt ?? now(),
    finishedAt: initial?.finishedAt ?? null,
    status: initial?.status ?? 'running',
    steps: structuredClone(initial?.steps ?? {}),
    context: structuredClone(initial?.context ?? {}),
  };
  const write = async (key, status, detail) => {
    const safe = safeStepDetail(detail);
    if (summaryPath && key) writeFileSync(summaryPath, `- \`${key}\`: ${status}${safe ? ` — ${safe}` : ''}\n`, { flag: 'a' });
    await sink(slug, structuredClone(onboarding));
  };
  return {
    async remember(context) {
      onboarding.context = { ...onboarding.context, ...structuredClone(context) };
      await write(null, onboarding.status);
    },
    async start(key) {
      onboarding.status = 'running';
      onboarding.finishedAt = null;
      onboarding.steps[key] = { status: 'running', at: now(), detail: '' };
      await write(key, 'running');
    },
    async done(key, detail = '') {
      onboarding.steps[key] = { status: 'done', at: now(), detail: safeStepDetail(detail) };
      await write(key, 'done', detail);
    },
    async skipped(key, detail = '') {
      onboarding.steps[key] = { status: 'skipped', at: now(), detail: safeStepDetail(detail) };
      await write(key, 'skipped', detail);
    },
    async needsAttention(key, detail = '', action = detail) {
      const safe = safeStepDetail(detail);
      onboarding.status = 'needs-attention';
      onboarding.finishedAt = now();
      onboarding.steps[key] = { status: 'needs-attention', at: onboarding.finishedAt, detail: safe, action: safeStepDetail(action) };
      await write(key, 'needs-attention', detail);
    },
    async failed(key, reason = '') {
      const detail = safeStepDetail(reason);
      onboarding.status = 'failed';
      onboarding.finishedAt = now();
      onboarding.steps[key] = { status: 'failed', at: onboarding.finishedAt, detail };
      await write(key, 'failed', detail);
    },
    async finish() {
      onboarding.status = Object.values(onboarding.steps).some((step) => step.status === 'needs-attention') ? 'needs-attention' : 'done';
      onboarding.finishedAt = now();
      await sink(slug, structuredClone(onboarding));
      return onboarding.status;
    },
    firstUnfinished(order) {
      return order.find((key) => !['done', 'skipped'].includes(onboarding.steps[key]?.status)) ?? null;
    },
    attentionItems() {
      return Object.entries(onboarding.steps)
        .filter(([, step]) => step.status === 'needs-attention')
        .map(([key, step]) => ({ key, detail: step.detail, action: step.action || step.detail }));
    },
    snapshot() {
      return structuredClone(onboarding);
    },
  };
}
