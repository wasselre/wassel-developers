#!/usr/bin/env node
/**
 * Creates one company from nothing, in order, and can be rerun safely.
 *
 *   node scripts/fleet/new-company.mjs --slug mena --name-en "Mena" --name-ar "مينا" \
 *     --owner-email owner@example.com --owner-name "First owner"
 *
 * Needs SUPABASE_ACCESS_TOKEN, and the Vercel CLI signed in for the hosting step. Secrets stay
 * in the ignored .fleet folder and are never printed. Add --skip-hosting to stop after the
 * database, which is how the test company is rebuilt.
 */
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { api, runSql } from './lib/supabase.mjs';
import { ensureProject, readCompanySecrets, writeCompanySecrets } from './lib/project.mjs';
import { deployHosting } from './lib/hosting.mjs';
import { partyProblems } from './lib/aiBilling.mjs';

const ORGANIZATION_SLUG = process.env.FLEET_SUPABASE_ORG ?? 'pumwemuzkbtkcnxcxbng';
const REGION = 'ap-south-1';
const SYSTEM_ADMINISTRATOR_PROFILE = 'ed8349bc-e083-46cb-9bcb-34727fb7fb78';
const FUNCTIONS = ['invite-user', 'delete-user'];
const REGISTRY = 'fleet/companies.json';

const args = process.argv.slice(2);
const option = (name) => { const i = args.indexOf(`--${name}`); return i === -1 ? undefined : args[i + 1]; };
const has = (name) => args.includes(`--${name}`);
const required = (name) => { const value = option(name); if (!value) throw new Error(`Pass --${name}.`); return value; };

const quote = (value) => `'${String(value).replaceAll("'", "''")}'`;
const step = (label) => console.log(`\n== ${label}`);

async function ensureKeys(ref, slug) {
  const keys = await api(`/projects/${ref}/api-keys?reveal=true`);
  const key = (name) => keys.find((entry) => entry.name === name)?.api_key;
  if (!key('anon') || !key('service_role')) throw new Error('The project has no anon or service_role key.');
  writeCompanySecrets(slug, { ref, anonKey: key('anon'), serviceRoleKey: key('service_role') });
  return { anonKey: key('anon'), serviceRoleKey: key('service_role') };
}

async function configureAuth(ref, origin, reachableOrigin) {
  await api(`/projects/${ref}/config/auth`, {
    method: 'PATCH',
    body: {
      disable_signup: true,
      site_url: origin,
      // The Vercel address works until the company's DNS record exists.
      uri_allow_list: `${origin}/auth/reset-password,${reachableOrigin}/auth/reset-password,${reachableOrigin}/**`,
      password_min_length: 12,
      password_hibp_enabled: true,
    },
  });
}

async function setVaultSecret(ref, name, value) {
  await runSql(ref, `DO $vault$ DECLARE existing uuid; BEGIN
    SELECT id INTO existing FROM vault.secrets WHERE name = ${quote(name)};
    IF existing IS NULL THEN PERFORM vault.create_secret(${quote(value)}, ${quote(name)});
    ELSE PERFORM vault.update_secret(existing, ${quote(value)}); END IF;
  END $vault$;`);
}

async function authRequest(url, serviceRoleKey, path, body) {
  const response = await fetch(`${url}/auth/v1${path}`, {
    method: 'POST',
    headers: { apikey: serviceRoleKey, Authorization: `Bearer ${serviceRoleKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  return { ok: response.ok, status: response.status, data };
}

/** The first person is a system owner. They choose a password from a one-time link. */
async function ensureOwner({ ref, slug, url, serviceRoleKey, email, name, origin }) {
  const known = await runSql(ref, `SELECT id FROM public.users WHERE lower(email) = lower(${quote(email)})`);
  if (known.length) return false;
  const created = await authRequest(url, serviceRoleKey, '/admin/users', {
    email, email_confirm: true, password: randomBytes(32).toString('base64url'),
  });
  if (!created.ok) throw new Error(`Could not create the owner's login: ${created.status} ${created.data?.msg ?? ''}`);
  await runSql(ref, `INSERT INTO public.users(name_ar, name_en, email, profile_id, auth_uid, is_active)
    VALUES (${quote(name)}, ${quote(name)}, ${quote(email)}, ${quote(SYSTEM_ADMINISTRATOR_PROFILE)}, ${quote(created.data.id)}, true)`);
  const link = await authRequest(url, serviceRoleKey, '/admin/generate_link', {
    type: 'recovery', email, redirect_to: `${origin}/auth/reset-password`,
  });
  if (!link.ok) throw new Error(`Could not make the owner's password link: ${link.status}`);
  writeCompanySecrets(slug, { ownerPasswordLink: link.data.action_link });
  return true;
}

async function writeCompanyProfile(ref, nameEn, nameAr, origin) {
  const exists = await runSql(ref, "SELECT to_regclass('public.app_company_profile') IS NOT NULL AS present");
  if (!exists[0].present) return false;
  await runSql(ref, `UPDATE public.app_company_profile SET display_name_en = ${quote(nameEn)}, display_name_ar = ${quote(nameAr)},
    website = coalesce(website, ${quote(origin)})`);
  return true;
}

async function deployFunctions(ref, origin) {
  await api(`/projects/${ref}/secrets`, {
    method: 'POST',
    body: [{ name: 'APP_PROJECT_REF', value: ref }, { name: 'APP_ORIGIN', value: origin }],
  });
  const run = spawnSync('npx', ['supabase', 'functions', 'deploy', ...FUNCTIONS, '--project-ref', ref, '--use-api'], {
    stdio: 'inherit', shell: process.platform === 'win32',
  });
  if (run.status !== 0) throw new Error('Edge Function deployment failed.');
}

function recordCompany(entry) {
  mkdirSync('fleet', { recursive: true });
  const registry = existsSync(REGISTRY) ? JSON.parse(readFileSync(REGISTRY, 'utf8')) : { companies: {} };
  registry.companies[entry.slug] = { ...registry.companies[entry.slug], ...entry };
  writeFileSync(REGISTRY, `${JSON.stringify(registry, null, 2)}\n`);
}

async function main() {
  const slug = required('slug');
  if (!/^[a-z][a-z0-9-]{1,30}$/.test(slug)) throw new Error('Use a short lowercase slug.');
  const nameEn = required('name-en');
  const nameAr = required('name-ar');
  const email = required('owner-email');
  const ownerName = required('owner-name');
  const origin = `https://${slug}.app.wassel.re`;

  step('Database');
  const project = await ensureProject({ slug, organizationSlug: ORGANIZATION_SLUG, region: REGION });
  const ref = project.ref ?? project.id;
  const url = `https://${ref}.supabase.co`;
  console.log(`project ${ref} ${project.region}`);

  step('Migrations');
  const chain = spawnSync(process.execPath, ['scripts/fleet/apply-chain.mjs', '--ref', ref], { stdio: 'inherit' });
  if (chain.status !== 0) throw new Error('The migration chain stopped.');

  step('Keys and sign-in');
  const { anonKey, serviceRoleKey } = await ensureKeys(ref, slug);
  const reachableOrigin = `https://wd-${slug}-wassel1.vercel.app`;
  await configureAuth(ref, origin, reachableOrigin);
  const secrets = readCompanySecrets(slug);
  const workerSecret = secrets.clientSummaryWorkerSecret ?? randomBytes(32).toString('base64url');
  writeCompanySecrets(slug, { clientSummaryWorkerSecret: workerSecret });
  await setVaultSecret(ref, 'app_origin', origin);
  await setVaultSecret(ref, 'project_url', url);
  await setVaultSecret(ref, 'client_summary_worker_secret', workerSecret);

  step('Company profile and first owner');
  console.log(await writeCompanyProfile(ref, nameEn, nameAr, origin) ? 'profile written' : 'no profile table yet');
  const created = await ensureOwner({ ref, slug, url, serviceRoleKey, email, name: ownerName, origin: reachableOrigin });
  console.log(created ? 'owner created; password link saved in .fleet' : 'owner already exists');

  // Contact capture feeds the sales board, so it starts on from a company's first message.
  await runSql(ref, `UPDATE public.app_workspaces
    SET settings = jsonb_set(settings, '{capture}', jsonb_build_object('enabled', true, 'since', now()))
    WHERE kind = 'sales' AND coalesce((settings#>>'{capture,enabled}')::boolean, false) = false`);

  step('AI billing');
  // Its own invoice prefix, so its AI invoice numbers never meet another company's.
  const billing = await runSql(ref, "SELECT to_regprocedure('public.app_ai_billing_configure(jsonb)') IS NOT NULL AS present");
  if (billing[0].present) {
    const prefix = `WD-${slug.toUpperCase()}`.slice(0, 25);
    // Wassel's own invoice details live in the ignored .fleet folder, never in the repository.
    const issuerFile = '.fleet/wassel-issuer.json';
    let issuer = existsSync(issuerFile) ? JSON.parse(readFileSync(issuerFile, 'utf8')) : null;
    const issuerProblems = issuer ? partyProblems('issuer', issuer) : [];
    if (issuerProblems.length) {
      console.log(`${issuerFile} is not usable on invoices, so it is not applied:\n  ${issuerProblems.join('\n  ')}`);
      issuer = null;
    }
    // Wassel's phone and email in its issuer file are also the contact the page gives for faults on Wassel's side.
    const support = issuer ? Object.fromEntries(Object.entries({ email: issuer.email ?? issuer.email_en, phone: issuer.phone ?? issuer.phone_en }).filter(([, v]) => v)) : {};
    await runSql(ref, `SELECT public.app_ai_billing_configure(${quote(JSON.stringify({ invoice_prefix: prefix, ...(issuer ? { issuer } : {}), ...(Object.keys(support).length ? { support_contact: support } : {}) }))}::jsonb)`);
    console.log(`AI invoice prefix ${prefix}; ${issuer ? `Wassel's details from ${issuerFile}` : `Wassel's details not set: set them before the first invoice`}; `
      + `plan, margin and VAT from the defaults. The buyer's details: node scripts/fleet/ai-billing.mjs configure --slug ${slug} --buyer-file <json>`);
  } else {
    console.log('AI billing is not in this chain yet');
  }

  step('Edge Functions');
  await deployFunctions(ref, origin);

  let hosting = null;
  if (!has('skip-hosting')) {
    step('Hosting');
    hosting = await deployHosting({ slug, ref, origin, anonKey, serviceRoleKey });
  }

  recordCompany({ slug, ref, region: REGION, origin, versionOrigin: reachableOrigin, nameEn, createdAt: new Date().toISOString(), hosting: hosting?.projectName ?? null });
  step('Done');
  console.log(`${nameEn}: ${origin}`);
  if (hosting?.dns) console.log(`Add this DNS record at Hostinger: ${hosting.dns}`);
  // The Admin API can make the workspace but not its key or spend limit, so that script lists the Console steps.
  console.log(`Before any AI runs: node scripts/fleet/ai-keys.mjs --slug ${slug} (its Anthropic workspace, key and spend limit)`);
}

main().catch((error) => { console.error(error.message); process.exit(1); });
