import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { api, runSql } from './supabase.mjs';
import { writeCompanySecrets } from './project.mjs';
import { AUTH_SETTINGS, buildAuthPatch } from '../auth-settings.mjs';

export const SYSTEM_ADMINISTRATOR_PROFILE = 'ed8349bc-e083-46cb-9bcb-34727fb7fb78';
export const EXTRA_FUNCTIONS = [];
export const FUNCTIONS = ['invite-user', 'delete-user', ...EXTRA_FUNCTIONS];

export const quote = (value) => `'${String(value).replaceAll("'", "''")}'`;

export function companyArguments(argv) {
  const option = (name) => {
    const index = argv.indexOf(`--${name}`);
    return index === -1 ? undefined : argv[index + 1];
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
  return {
    slug,
    nameEn: required('name-en'),
    nameAr: required('name-ar'),
    ownerEmail: required('owner-email'),
    ownerName: required('owner-name'),
    edition,
    dryRun: argv.includes('--dry-run'),
    resume: argv.includes('--resume'),
    skipHosting: argv.includes('--skip-hosting'),
    rotateEmailKey: argv.includes('--rotate-email-key'),
  };
}

export async function ensureKeys(ref, slug, call = api, writeSecrets = writeCompanySecrets) {
  const keys = await call(`/projects/${ref}/api-keys?reveal=true`);
  const key = (name) => keys.find((entry) => entry.name === name)?.api_key;
  if (!key('anon') || !key('service_role')) throw new Error('The project has no anon or service_role key.');
  writeSecrets(slug, { ref, anonKey: key('anon'), serviceRoleKey: key('service_role') });
  return { anonKey: key('anon'), serviceRoleKey: key('service_role') };
}

export async function configureAuth(ref, origin, reachableOrigin, emailPatch = {}, call = api) {
  await call(`/projects/${ref}/config/auth`, {
    method: 'PATCH',
    body: { ...buildAuthPatch(AUTH_SETTINGS, { origin, reachableOrigin }), ...emailPatch },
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

export async function sendOwnerPasswordEmail({ url, apiKey, email, origin, fetchImpl }) {
  const redirect = `${origin}/auth/reset-password`;
  const sent = await authRequest(url, apiKey, `/recover?redirect_to=${encodeURIComponent(redirect)}`, { email }, { fetchImpl });
  if (!sent.ok) throw new Error(`Could not send the owner's password email: ${sent.status} ${sent.data?.error_code ?? sent.data?.msg ?? ''}`);
}

export async function sendOwnerSignInEmail({ url, apiKey, email, name, origin, fetchImpl }) {
  let user = await findAuthUserByEmail({ url, apiKey, email, fetchImpl });
  if (!user?.last_sign_in_at) {
    const redirect = `${origin}/auth/reset-password`;
    const invited = await authRequest(url, apiKey, `/invite?redirect_to=${encodeURIComponent(redirect)}`, {
      email, data: { name },
    }, { fetchImpl });
    if (invited.ok && invited.data.id) return { delivery: 'invite', authId: invited.data.id };
    if (!['email_exists', 'user_already_exists'].includes(invited.data?.error_code)) {
      throw new Error(`Could not invite the owner: ${invited.status} ${invited.data?.error_code ?? invited.data?.msg ?? ''}`);
    }
    user = await findAuthUserByEmail({ url, apiKey, email, fetchImpl });
  }
  if (!user?.id) throw new Error('The owner login could not be found after inviting.');
  await sendOwnerPasswordEmail({ url, apiKey, email, origin, fetchImpl });
  return { delivery: 'recovery', authId: user.id };
}

export async function ensureOwner({ ref, url, serviceRoleKey, email, name, origin, runQuery = runSql, fetchImpl }) {
  const known = await runQuery(ref, `SELECT id, auth_uid FROM public.users WHERE lower(email) = lower(${quote(email)})`);
  if (known[0]?.auth_uid) return { created: false, authId: known[0].auth_uid };
  const sent = await sendOwnerSignInEmail({ url, apiKey: serviceRoleKey, email, name, origin, fetchImpl });
  if (known[0]) {
    await runQuery(ref, `UPDATE public.users SET auth_uid = ${quote(sent.authId)} WHERE id = ${quote(known[0].id)} AND auth_uid IS NULL`);
  } else {
    await runQuery(ref, `INSERT INTO public.users(name_ar, name_en, email, profile_id, auth_uid, is_active)
      VALUES (${quote(name)}, ${quote(name)}, ${quote(email)}, ${quote(SYSTEM_ADMINISTRATOR_PROFILE)}, ${quote(sent.authId)}, true)`);
  }
  return { created: sent.delivery === 'invite', authId: sent.authId };
}

export async function writeCompanyProfile(ref, nameEn, nameAr, origin, query = runSql) {
  const exists = await query(ref, "SELECT to_regclass('public.app_company_profile') IS NOT NULL AS present");
  if (!exists[0].present) return false;
  await query(ref, `UPDATE public.app_company_profile SET display_name_en = ${quote(nameEn)}, display_name_ar = ${quote(nameAr)},
    website = coalesce(website, ${quote(origin)})`);
  return true;
}

export async function deployFunctions(ref, origin, { call = api, spawn = spawnSync } = {}) {
  await call(`/projects/${ref}/secrets`, {
    method: 'POST',
    body: [{ name: 'APP_PROJECT_REF', value: ref }, { name: 'APP_ORIGIN', value: origin }],
  });
  const run = spawn('npx', ['supabase', 'functions', 'deploy', ...FUNCTIONS, '--project-ref', ref, '--use-api'], {
    stdio: 'inherit', shell: process.platform === 'win32',
  });
  if (run.status !== 0) throw new Error('Edge Function deployment failed.');
}

function localRegistry() {
  const registryPath = 'fleet/companies.json';
  return existsSync(registryPath) ? JSON.parse(readFileSync(registryPath, 'utf8')) : { companies: {} };
}

async function fleetRegistryModule(importModule) {
  try {
    return await importModule('./registry.mjs');
  } catch (error) {
    if (error?.code !== 'ERR_MODULE_NOT_FOUND') throw error;
    return null;
  }
}

export async function readFleetRegistry({ importModule = (path) => import(path), ...options } = {}) {
  const registry = await fleetRegistryModule(importModule);
  if (registry) {
    const source = options.source ?? await registry.registrySource?.();
    return registry.readRegistry({ ...options, source });
  }
  return localRegistry();
}

export async function upsertFleetCompany(company, { importModule = (path) => import(path), ...options } = {}) {
  const registry = await fleetRegistryModule(importModule);
  if (registry) {
    const source = options.source ?? await registry.registrySource?.();
    return registry.upsertCompany(company, { ...options, source });
  }
  const current = localRegistry();
  const previous = current.companies[company.slug] ?? {};
  current.companies[company.slug] = {
    ...previous,
    ...company,
    createdAt: previous.createdAt ?? company.createdAt,
  };
  mkdirSync('fleet', { recursive: true });
  writeFileSync('fleet/companies.json', `${JSON.stringify(current, null, 2)}\n`);
  return current.companies[company.slug];
}

export async function recordCompany(entry) {
  return upsertFleetCompany(entry);
}

export function safeStepDetail(value) {
  return String(value ?? '')
    .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
    .replace(/\bre_[A-Za-z0-9_-]+\b/g, '[redacted]')
    .replace(/\b(eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b/g, '[redacted]')
    .replace(/(token|password|secret|api[_-]?key)(\s*[:=]\s*)\S+/gi, '$1$2[redacted]')
    .slice(0, 500);
}

export function createStepRecorder({
  slug,
  sink = async (companySlug, onboarding) => upsertFleetCompany({ slug: companySlug, onboarding }),
  initial,
  now = () => new Date().toISOString(),
  summaryPath = process.env.GITHUB_STEP_SUMMARY,
} = {}) {
  const onboarding = {
    runId: initial?.runId ?? globalThis.crypto.randomUUID(),
    startedAt: initial?.startedAt ?? now(),
    finishedAt: initial?.finishedAt ?? null,
    status: initial?.status ?? 'running',
    steps: structuredClone(initial?.steps ?? {}),
  };
  const write = async (key, status, detail) => {
    const safe = safeStepDetail(detail);
    if (summaryPath) writeFileSync(summaryPath, `- \`${key}\`: ${status}${safe ? ` — ${safe}` : ''}\n`, { flag: 'a' });
    await sink(slug, structuredClone(onboarding));
  };
  return {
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
    async failed(key, reason = '') {
      const detail = safeStepDetail(reason);
      onboarding.status = 'failed';
      onboarding.finishedAt = now();
      onboarding.steps[key] = { status: 'failed', at: onboarding.finishedAt, detail };
      await write(key, 'failed', detail);
    },
    async finish() {
      onboarding.status = 'done';
      onboarding.finishedAt = now();
      await sink(slug, structuredClone(onboarding));
    },
    firstUnfinished(order) {
      return order.find((key) => !['done', 'skipped'].includes(onboarding.steps[key]?.status)) ?? null;
    },
  };
}
