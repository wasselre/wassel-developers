#!/usr/bin/env node
/**
 * Creates one company from nothing, in order, and can be rerun safely.
 *
 *   node scripts/fleet/new-company.mjs --slug mena --name-en "Mena" --name-ar "مينا" \
 *     --owner-email owner@example.com --owner-name "First owner"
 *
 * Use --dry-run for a provider-free plan and --resume after an interrupted run. A registered
 * company keeps its ring unless --ring test|rest and --change-ring are given. New companies
 * default to rest. --skip-hosting skips Vercel and its deployment. No secret is printed.
 */
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { api, hostedOrigin, runSql } from './lib/supabase.mjs';
import { ensureProject } from './lib/project.mjs';
import { readCompanySecretsAsync, writeCompanySecretsAsync } from './lib/secrets.mjs';
import { deployHosting, deployProduction, TEAM } from './lib/hosting.mjs';
import { vaultCloudTickSecret } from './lib/cloudTick.mjs';
import { branchFor } from './lib/testCompanies.mjs';
import { partyProblems } from './lib/aiBilling.mjs';
import { buildAuthEmailPatch, ensureSendingKey, resendClient } from './lib/email.mjs';
import { geographyStep } from './geography.mjs';
import {
  assertSafeCompanyNames, companyArguments, configureAuth, createStepRecorder, deployFunctions, ensureKeys, ensureOwner,
  FUNCTIONS, quote, readFleetRegistry, safeStepDetail, setVaultSecret, startFleetOnboarding, upsertFleetCompany, upsertFleetOnboarding,
  writeCompanyProfile,
} from './lib/onboardingSteps.mjs';

const ORGANIZATION_SLUG = process.env.FLEET_SUPABASE_ORG ?? 'pumwemuzkbtkcnxcxbng';
const REGION = 'ap-south-1';
const SQL_FAILURE_STEPS = new Set(['migrations', 'edition', 'geography', 'keys-and-sign-in', 'profile', 'capture', 'ai-billing', 'subscription']);

const shellArgument = (value) => `'${String(value).replaceAll("'", "'\\''")}'`;
const maskedEmail = (email) => {
  const [local, domain] = email.split('@');
  return `${local.slice(0, 1)}***@${domain}`;
};
const invoicePrefix = (slug) => `WD-${slug.toUpperCase()}`.slice(0, 25);

function registryForOnboarding(registry, options) {
  return {
    ...registry,
    companies: {
      ...registry?.companies,
      [options.slug]: { ...registry?.companies?.[options.slug], slug: options.slug, ring: options.ring },
    },
  };
}

function resumeCommand(options) {
  const ring = options.ringGiven
    ? ['--ring', options.ring, ...(options.changeRing ? ['--change-ring'] : [])]
    : [];
  return ['node scripts/fleet/new-company.mjs', '--slug', options.slug, '--name-en', options.nameEn,
    '--name-ar', options.nameAr, '--owner-email', options.ownerEmail, '--owner-name', options.ownerName,
    '--edition', options.edition, ...ring, '--resume'].map(shellArgument).join(' ');
}

async function databaseStep(ctx) {
  const project = await ctx.ensureProject({ slug: ctx.slug, organizationSlug: ORGANIZATION_SLUG, region: REGION });
  ctx.ref = project.ref ?? project.id;
  ctx.url = hostedOrigin(ctx.ref);
  return `project ${ctx.ref} ${project.region ?? REGION}`;
}

async function migrationsStep(ctx) {
  const chain = ctx.spawn(process.execPath, ['scripts/fleet/apply-chain.mjs', '--ref', ctx.ref], { stdio: 'inherit' });
  // apply-chain's exit 4: every file is applied, but the role checks after it failed. Not a stopped chain: the
  // company is not finished until a person has looked, so this step still stops the run, saying which it was.
  if (chain.status === 4) throw new Error('The migration chain is applied, but its role checks failed: look at them (scripts/fleet/check-roles.mjs) before resuming.');
  if (chain.status !== 0) throw new Error('The migration chain stopped.');
  return 'migration chain applied';
}

async function keysAndSignInStep(ctx) {
  await ctx.keys();
  await configureAuth(ctx.ref, ctx.origin, ctx.reachableOrigin, {}, ctx.api);
  const secrets = await ctx.readSecrets(ctx.slug);
  const workerSecret = secrets.clientSummaryWorkerSecret ?? randomBytes(32).toString('base64url');
  await ctx.writeSecrets(ctx.slug, { clientSummaryWorkerSecret: workerSecret });
  await setVaultSecret(ctx.ref, 'app_origin', ctx.origin, ctx.runSql);
  await setVaultSecret(ctx.ref, 'project_url', ctx.url, ctx.runSql);
  await setVaultSecret(ctx.ref, 'client_summary_worker_secret', workerSecret, ctx.runSql);
  return 'Auth settings and vault secrets configured';
}

async function emailStep(ctx) {
  if (!process.env.RESEND_API_KEY) {
    return {
      status: 'needs-attention',
      detail: 'no RESEND_API_KEY: company email sender is not configured',
      action: `set RESEND_API_KEY, then ${resumeCommand(ctx)}`,
    };
  }
  const current = await ctx.api(`/projects/${ctx.ref}/config/auth`);
  const smtpConfigured = current.external_email_enabled === true && current.smtp_host === 'smtp.resend.com';
  const resend = ctx.resend ?? resendClient(process.env.RESEND_API_KEY);
  const key = await ensureSendingKey({
    slug: ctx.slug, resend, dryRun: ctx.dryRun, smtpConfigured,
    rotate: ctx.rotateEmailKey, readSecrets: ctx.readSecrets, writeSecrets: ctx.writeSecrets,
  });
  if (!key.created) return `existing Resend key ${key.keyId}; SMTP left unchanged`;
  const patch = buildAuthEmailPatch({ nameEn: ctx.nameEn, nameAr: ctx.nameAr, smtpPassword: key.token });
  await configureAuth(ctx.ref, ctx.origin, ctx.reachableOrigin, patch, ctx.api);
  for (const id of key.supersededKeyIds ?? []) await resend.deleteKey(id);
  return `Auth email configured with Resend key ${key.keyId}; deleted old keys: ${(key.supersededKeyIds ?? []).join(', ') || 'none'}`;
}

async function profileStep(ctx) {
  const profile = await writeCompanyProfile(ctx.ref, ctx.nameEn, ctx.nameAr, ctx.origin, ctx.runSql);
  return profile ? 'profile written' : 'no profile table yet';
}

async function ownerInviteStep(ctx) {
  const edition = ctx.recordedStep?.('edition');
  if (['needs-attention', 'failed'].includes(edition?.status)) {
    return {
      status: 'needs-attention',
      detail: 'waiting for the edition',
      action: `after the edition repair: ${resumeCommand(ctx)}`,
    };
  }
  const auth = await ctx.api(`/projects/${ctx.ref}/config/auth`);
  const senderReady = auth.smtp_host === 'smtp.resend.com';
  const hostingReady = ctx.skipHosting || (ctx.deployment?.status === 'ready' && ctx.deployment.domain?.status === 'ready');
  const owner = await ensureOwner({
    ref: ctx.ref, url: ctx.url, serviceRoleKey: (await ctx.keys()).serviceRoleKey,
    email: ctx.ownerEmail, name: ctx.ownerName, origin: ctx.origin,
    runQuery: ctx.runSql, fetchImpl: ctx.authFetch, sendEmail: senderReady && hostingReady,
  });
  if (!senderReady) {
    return {
      status: 'needs-attention',
      detail: 'owner email not sent — no company email sender: set RESEND_API_KEY, then --resume (or owner-link --send)',
      action: `node scripts/fleet/owner-link.mjs --slug ${ctx.slug} --send`,
    };
  }
  if (!hostingReady) {
    return {
      status: 'needs-attention',
      detail: `send later: node scripts/fleet/owner-link.mjs --slug ${ctx.slug} --send`,
      action: `node scripts/fleet/owner-link.mjs --slug ${ctx.slug} --send`,
    };
  }
  if (!owner.emailSent) return { status: 'skipped', detail: 'owner already signed in; no new email sent' };
  return owner.created ? 'owner invited' : 'owner sign-in email sent or existing owner linked';
}

async function captureStep(ctx) {
  await ctx.runSql(ctx.ref, `UPDATE public.app_workspaces
    SET settings = jsonb_set(settings, '{capture}', jsonb_build_object('enabled', true, 'since', now()))
    WHERE kind = 'sales' AND coalesce((settings#>>'{capture,enabled}')::boolean, false) = false`);
  return 'Sales contact capture enabled';
}

async function aiBillingStep(ctx) {
  const billing = await ctx.runSql(ctx.ref, "SELECT to_regprocedure('public.app_ai_billing_configure(jsonb)') IS NOT NULL AS present");
  if (!billing[0]?.present) return { status: 'skipped', detail: 'AI billing is not in this chain yet' };
  const prefix = invoicePrefix(ctx.slug);
  let issuer = ctx.issuer;
  if (issuer === undefined) {
    const issuerFile = '.fleet/wassel-issuer.json';
    issuer = existsSync(issuerFile) ? JSON.parse(readFileSync(issuerFile, 'utf8')) : null;
  }
  const issuerProblems = issuer ? partyProblems('issuer', issuer) : [];
  if (issuerProblems.length) issuer = null;
  const support = issuer ? Object.fromEntries(Object.entries({ email: issuer.email ?? issuer.email_en, phone: issuer.phone ?? issuer.phone_en }).filter(([, value]) => value)) : {};
  await ctx.runSql(ctx.ref, `SELECT public.app_ai_billing_configure(${quote(JSON.stringify({
    invoice_prefix: prefix,
    ...(issuer ? { issuer } : {}),
    ...(Object.keys(support).length ? { support_contact: support } : {}),
  }))}::jsonb)`);
  const detail = `AI invoice prefix ${prefix}; ${issuer ? 'issuer details applied' : 'issuer details not set'}`;
  if (!issuer) return { status: 'needs-attention', detail, action: `set the Wassel issuer in .fleet/wassel-issuer.json, then ${resumeCommand(ctx)}` };
  return detail;
}

async function edgeFunctionsStep(ctx) {
  return deployFunctions(ctx.ref, ctx.origin, { call: ctx.api, spawn: ctx.spawn });
}

async function hostingStep(ctx) {
  if (ctx.skipHosting) return { status: 'skipped', detail: '--skip-hosting' };
  const { anonKey, serviceRoleKey } = await ctx.keys();
  // The official lines' timer: the vault's secret (created once) goes to the deployment too (lib/cloudTick.mjs).
  const cloudTick = await (ctx.cloudTickSecret ?? vaultCloudTickSecret)(ctx.ref, ctx.runSql);
  ctx.hosting = await ctx.deployHosting({
    slug: ctx.slug, ref: ctx.ref, origin: ctx.origin, anonKey, serviceRoleKey,
    registry: ctx.registry, request: ctx.hostingRequest, cloudTickSecret: cloudTick.value,
  });
  ctx.reachableOrigin = ctx.hosting.reachableOrigin ?? ctx.reachableOrigin;
  return `${ctx.hosting.projectName}; Vercel project and environment configured`;
}

function providerKeyDetail(result) {
  const plan = result?.plan ?? result ?? {};
  const names = (entries) => (Array.isArray(entries) ? entries : [])
    .map((entry) => typeof entry === 'string' ? entry : entry?.key ?? entry?.name)
    .filter((name) => typeof name === 'string' && name.trim());
  const applied = names(Array.isArray(plan) ? plan : plan.applied);
  const skipped = names(plan.skipped);
  return `applied: ${applied.join(', ') || 'none'}; skipped: ${skipped.join(', ') || 'none'}`;
}

async function aiKeysStep(ctx) {
  const projectId = ctx.hosting?.projectId;
  if (ctx.skipHosting) return { status: 'skipped', detail: '--skip-hosting: no Vercel project to link' };
  if (!projectId) {
    return { status: 'needs-attention', detail: 'hosting did not return a Vercel project id', action: resumeCommand(ctx) };
  }
  let providerKeys;
  try {
    providerKeys = await ctx.importModule('./provider-keys.mjs');
  } catch (error) {
    if (error?.code === 'ERR_MODULE_NOT_FOUND') return { status: 'skipped', detail: 'provider-keys.mjs not on main yet' };
    throw error;
  }
  let result;
  if (typeof providerKeys.applyProviderKeys === 'function') {
    const company = {
      ...ctx.registry?.companies?.[ctx.slug],
      slug: ctx.slug,
      ref: ctx.ref,
      hosting: ctx.hosting.projectName,
    };
    result = await providerKeys.applyProviderKeys({ slug: ctx.slug, projectId, teamId: TEAM, dryRun: ctx.dryRun, company });
  } else if (typeof providerKeys.linkSharedVariables === 'function') {
    result = await providerKeys.linkSharedVariables({ projectId, teamId: TEAM, token: process.env.VERCEL_TOKEN, dryRun: ctx.dryRun });
  } else {
    return { status: 'skipped', detail: 'provider-keys.mjs not on main yet' };
  }
  const detail = providerKeyDetail(result);
  if (result?.dryRun || result?.skipped?.length) {
    return {
      status: 'needs-attention',
      detail,
      action: `node scripts/fleet/provider-keys.mjs --apply --slug ${ctx.slug} --yes; then redeploy (variables take effect on the next deployment)`,
    };
  }
  return detail;
}

async function deploymentStep(ctx) {
  if (ctx.skipHosting) return { status: 'skipped', detail: '--skip-hosting' };
  if (!ctx.hosting?.projectId) return { status: 'needs-attention', detail: 'hosting is incomplete; deployment was not started', action: resumeCommand(ctx) };
  ctx.deployment = await ctx.deployProduction({
    slug: ctx.slug,
    projectName: ctx.hosting.projectName,
    projectId: ctx.hosting.projectId,
    registry: ctx.registry,
    releaseBranch: ctx.hosting.releaseBranch,
    origin: ctx.origin,
    request: ctx.hostingRequest,
    now: ctx.hostingNow,
    sleep: ctx.hostingSleep,
  });
  if (ctx.deployment.status !== 'ready') {
    return { status: 'needs-attention', detail: ctx.deployment.domain?.detail ?? ctx.deployment.detail, action: resumeCommand(ctx) };
  }
  return `production deployment ${ctx.deployment.id} READY; ${ctx.deployment.domain.detail}`;
}

async function registryStep(ctx) {
  await ctx.upsertCompany({
    slug: ctx.slug,
    ref: ctx.ref,
    region: REGION,
    origin: ctx.origin,
    versionOrigin: ctx.reachableOrigin,
    hosting: ctx.hosting?.projectName ?? ctx.previous?.hosting ?? null,
    nameEn: ctx.nameEn,
    nameAr: ctx.nameAr,
    edition: ctx.edition,
    ring: ctx.ring,
    status: 'active',
    createdAt: ctx.previous?.createdAt ?? ctx.now(),
  }, ctx.registryOptions);
  return `${ctx.nameEn}: ${ctx.origin}`;
}

function editionRepairAction(ctx, currentEdition, reason) {
  const flags = [];
  if (!reason.includes('every entitlement row to be grandfathered')) flags.push('--replace-grandfathered');
  if ((currentEdition?.edition && currentEdition.edition !== ctx.edition)
    || (ctx.previous?.edition && ctx.previous.edition !== ctx.edition)) flags.push('--change-edition');
  // build-editions' apply-defaults (insert-if-absent): no --allow-company for the test slug, --change-edition only when the recorded edition differs.
  const defaultsFlags = [
    ...(ctx.slug === 'test' ? [] : [`--allow-company ${ctx.slug}`]),
    ...(flags.includes('--change-edition') ? ['--change-edition'] : []),
  ];
  return `node scripts/fleet/entitlements.mjs apply-edition --slug ${ctx.slug} --allow-company ${ctx.slug} --edition ${ctx.edition} --reason "onboarding repair"${flags.length ? ` ${flags.join(' ')}` : ''}`
    + `; then node scripts/fleet/entitlements.mjs apply-defaults --slug ${ctx.slug}${defaultsFlags.length ? ` ${defaultsFlags.join(' ')}` : ''} --edition ${ctx.edition}`;
}

async function editionStep(ctx) {
  let entitlements;
  try {
    entitlements = await ctx.importModule('./lib/entitlements.mjs');
  } catch (error) {
    if (error?.code !== 'ERR_MODULE_NOT_FOUND') throw error;
  }
  if (typeof entitlements?.applyEditionToNewCompany !== 'function') {
    if (ctx.dryRun) return { status: 'skipped', detail: 'entitlements.mjs not on main yet' };
    const exists = await ctx.runSql(ctx.ref, "SELECT to_regclass('public.app_entitlements') IS NOT NULL AS present");
    if (exists[0]?.present) throw new Error('the edition must narrow the grandfathered seed; entitlements.mjs missing');
    return { status: 'skipped', detail: 'entitlements.mjs not on main yet' };
  }
  if (!ctx.dryRun) {
    const exists = await ctx.runSql(ctx.ref, "SELECT to_regclass('public.app_entitlements') IS NOT NULL AS present");
    if (!exists[0]?.present) return { status: 'skipped', detail: 'app_entitlements is not in this chain yet' };
  }
  const boundRunSql = (sql) => ctx.runSql(ctx.ref, sql);
  const currentEdition = typeof entitlements.readCompanyEdition === 'function'
    ? await entitlements.readCompanyEdition(boundRunSql)
    : null;
  if (currentEdition?.edition === ctx.edition) {
    return { status: 'skipped', detail: `edition already ${ctx.edition}` };
  }
  try {
    return await entitlements.applyEditionToNewCompany({
      runSql: boundRunSql,
      edition: ctx.edition,
      reason: 'onboarding',
      dryRun: ctx.dryRun,
      registryEntry: ctx.previous,
    });
  } catch (error) {
    const reason = String(error?.message ?? error);
    if (reason.startsWith('--new-company')) {
      return { status: 'needs-attention', detail: reason, action: editionRepairAction(ctx, currentEdition, reason) };
    }
    throw error;
  }
}

async function subscriptionStep(ctx) {
  const exists = await ctx.runSql(ctx.ref, "SELECT to_regproc('public.app_subscription_activate') IS NOT NULL AS present");
  if (!exists[0]?.present) return { status: 'skipped', detail: 'subscription activation is not in this chain yet' };
  await ctx.runSql(ctx.ref, `SELECT public.app_subscription_activate(${quote(`base_${ctx.edition}`)}, 1, ${quote(`base:${ctx.slug}`)})`);
  return `base_${ctx.edition} subscription activated`;
}

export const STEPS = [
  { key: 'database', label: 'Database', run: databaseStep },
  { key: 'migrations', label: 'Migrations', run: migrationsStep },
  { key: 'keys-and-sign-in', label: 'Keys and sign-in', run: keysAndSignInStep },
  { key: 'email', label: 'Auth email', run: emailStep },
  { key: 'profile', label: 'Company profile', run: profileStep },
  { key: 'capture', label: 'Contact capture', run: captureStep },
  { key: 'ai-billing', label: 'AI billing', run: aiBillingStep },
  { key: 'edge-functions', label: 'Edge Functions', run: edgeFunctionsStep },
  { key: 'hosting', label: 'Hosting', run: hostingStep },
  { key: 'deployment', label: 'First production deployment', run: deploymentStep },
  { key: 'registry', label: 'Registry', run: registryStep },
  { key: 'owner-invite', label: 'First owner invitation', run: ownerInviteStep },
];

// Extra entries have { key, label, run, after? }; run returns text or a skipped/needs-attention result.
export const EXTRA_STEPS = [
  { key: 'edition', label: 'Edition', after: 'migrations', run: editionStep },
  { key: 'geography', label: 'Reference geography', after: 'edition', run: geographyStep },
  { key: 'subscription', label: 'Subscription', after: 'ai-billing', run: subscriptionStep },
  { key: 'ai-keys', label: 'Shared AI keys', after: 'hosting', run: aiKeysStep },
];

export function orderedSteps(extras = EXTRA_STEPS) {
  const ordered = [...STEPS];
  for (const extra of extras) {
    if (ordered.some((step) => step.key === extra.key)) throw new Error(`Duplicate onboarding step: ${extra.key}`);
    if (!extra.after) {
      ordered.push(extra);
      continue;
    }
    const index = ordered.findIndex((step) => step.key === extra.after);
    if (index === -1) throw new Error(`Unknown onboarding step anchor: ${extra.after}`);
    ordered.splice(index + 1, 0, extra);
  }
  return ordered;
}

function normalizedOptions(options) {
  const normalized = {
    ...options,
    edition: options.edition ?? 'developers',
    ring: options.ring ?? undefined,
    ringGiven: options.ring !== undefined && options.ring !== null,
    dryRun: options.dryRun === true,
    resume: options.resume === true,
    skipHosting: options.skipHosting === true,
    changeRing: options.changeRing === true,
  };
  if (!/^[a-z][a-z0-9-]{1,30}$/.test(normalized.slug ?? '')) throw new Error('Use a short lowercase slug.');
  for (const key of ['nameEn', 'nameAr', 'ownerEmail', 'ownerName']) {
    if (!normalized[key]) throw new Error(`Missing ${key}.`);
  }
  if (!['developers', 'marketers'].includes(normalized.edition)) throw new Error('Use edition developers or marketers.');
  if (normalized.ring !== undefined && !['test', 'rest'].includes(normalized.ring)) throw new Error('Use ring test or rest.');
  assertSafeCompanyNames(normalized.nameEn, normalized.nameAr);
  return normalized;
}

function resolveRegistryRing(options, registry) {
  const existing = registry?.companies?.[options.slug];
  if (existing && options.ring !== undefined && options.ring !== existing.ring && !options.changeRing) {
    throw new Error(`The registry records ${options.slug} in the ${existing.ring ?? 'unset'} ring; pass --change-ring to change it.`);
  }
  const ring = options.ring ?? existing?.ring ?? (existing ? undefined : 'rest');
  if (ring !== undefined && !['test', 'rest'].includes(ring)) {
    throw new Error(`The registry records an invalid ring for ${options.slug}.`);
  }
  return { ...options, ring };
}

function dryRunPlan(step, options) {
  const emailPatch = buildAuthEmailPatch({ nameEn: options.nameEn, nameAr: options.nameAr, smtpPassword: '[set]' });
  const plans = {
    database: `create or reuse project wd-${options.slug} in ${REGION}`,
    migrations: 'apply every migration in the company chain',
    edition: `apply the ${options.edition} edition and its defaults`,
    geography: 'insert the reference geography (GCC countries, regions, cities, districts; GeoNames CC BY 4.0, docs/geography.md)',
    'keys-and-sign-in': `configure sign-in, redirects and the worker vault secret; ${process.env.SUPABASE_ACCESS_TOKEN ? 'SUPABASE_ACCESS_TOKEN is present' : 'missing SUPABASE_ACCESS_TOKEN prevents a real run'}`,
    email: `configure Resend SMTP; invite template ${Buffer.byteLength(emailPatch.mailer_templates_invite_content)} bytes, recovery template ${Buffer.byteLength(emailPatch.mailer_templates_recovery_content)} bytes; ${process.env.RESEND_API_KEY ? 'RESEND_API_KEY is present' : 'RESEND_API_KEY is missing: email and owner delivery need attention'}`,
    profile: 'write the Arabic and English company profile',
    capture: 'enable Sales contact capture',
    'ai-billing': `set invoice prefix ${invoicePrefix(options.slug)}; a missing Wassel issuer needs attention`,
    subscription: `activate the base_${options.edition} subscription when supported`,
    'edge-functions': `deploy available Edge Functions (${FUNCTIONS.join(', ')}); missing directories are listed`,
    hosting: `configure Vercel project wd-${options.slug}; address ${options.slug}.app.wassel.re; the official lines' timer secret (vault and deployment); ${process.env.VERCEL_TOKEN ? 'VERCEL_TOKEN is present' : 'VERCEL_TOKEN is missing: use the signed-in Vercel CLI'}`,
    'ai-keys': 'link team shared AI keys before deployment; missing shared values need attention',
    deployment: `deploy ${branchFor(options.slug, registryForOnboarding({}, options))} to production, then require a verified domain, correct DNS and an unexpired certificate`,
    registry: 'add the complete active company to fleet/companies.json',
    'owner-invite': `send the owner invitation to ${maskedEmail(options.ownerEmail)} after deployment and sender checks`,
  };
  return options.skipHosting && ['hosting', 'ai-keys', 'deployment'].includes(step.key)
    ? '--skip-hosting: skip this step; owner invitation is allowed'
    : plans[step.key] ?? `run ${step.key}`;
}

export async function runOnboarding(options, dependencies = {}) {
  const normalized = normalizedOptions(options);
  const steps = dependencies.steps ?? orderedSteps();
  const log = dependencies.log ?? console.log;
  const registryOptions = { log, allowFileFallback: false, ...dependencies.registryOptions };
  const registry = dependencies.registry ?? await (dependencies.readRegistry ?? readFleetRegistry)(registryOptions);
  const opts = resolveRegistryRing(normalized, registry);
  if (opts.dryRun) {
    for (const step of steps) log(`\n== ${step.label} (${step.key})\n${dryRunPlan(step, opts)}`);
    log(`\nEdition: ${opts.edition}; ring: ${opts.ring}; hosting: ${opts.skipHosting ? 'skipped' : 'included'}. Dry run complete.`);
    return { status: 'dry-run', steps: steps.map((step) => step.key) };
  }

  const importModule = dependencies.importModule ?? ((path) => import(path));
  const previous = registry.onboarding?.[opts.slug];
  const legacy = registry.companies?.[opts.slug];
  const initial = opts.resume ? previous ?? (legacy?.onboarding ? { ...legacy.onboarding, context: legacy } : undefined) : undefined;
  const runId = initial?.runId ?? (dependencies.recorder ? null : await (dependencies.startOnboarding ?? startFleetOnboarding)({
    slug: opts.slug, edition: opts.edition,
  }, registryOptions));
  const recorder = dependencies.recorder ?? createStepRecorder({
    slug: opts.slug,
    sink: dependencies.sink ?? ((slug, onboarding) => upsertFleetOnboarding(slug, onboarding, registryOptions)),
    initial: runId ? { ...initial, runId } : initial,
    now: dependencies.now,
    summaryPath: dependencies.summaryPath,
    registryOptions,
  });
  const order = steps.map((step) => step.key);
  const recorded = recorder.snapshot().steps;
  const pendingSteps = opts.resume ? steps.filter((step) => !['done', 'skipped'].includes(recorded[step.key]?.status)) : steps;
  if (!pendingSteps.length) return { status: await recorder.finish(), steps: [] };
  const startIndex = order.indexOf(pendingSteps[0].key);
  if (startIndex === -1) throw new Error(`Unknown resume step: ${pendingSteps[0].key}`);

  const callApi = dependencies.api ?? api;
  const query = dependencies.runSql ?? runSql;
  const secretOptions = dependencies.secretOptions ?? {};
  const saved = initial?.context ?? {};
  const ctx = {
    ...opts,
    registry: registryForOnboarding(registry, opts),
    ref: saved.ref,
    url: saved.url,
    origin: `https://${opts.slug}.app.wassel.re`,
    reachableOrigin: saved.versionOrigin ?? saved.reachableOrigin ?? `https://wd-${opts.slug}-wassel1.vercel.app`,
    hosting: saved.hosting,
    deployment: saved.deployment,
    previous: legacy,
    recordedStep: (key) => recorder.snapshot().steps[key],
    runSql: query,
    api: callApi,
    ensureProject: dependencies.ensureProject ?? ensureProject,
    deployHosting: dependencies.deployHosting ?? deployHosting,
    cloudTickSecret: dependencies.cloudTickSecret,
    deployProduction: dependencies.deployProduction ?? deployProduction,
    hostingRequest: dependencies.hostingRequest,
    hostingNow: dependencies.hostingNow,
    hostingSleep: dependencies.hostingSleep,
    spawn: dependencies.spawn ?? spawnSync,
    importModule,
    upsertCompany: dependencies.upsertCompany ?? upsertFleetCompany,
    registryOptions,
    readSecrets: dependencies.readSecrets ?? ((slug) => readCompanySecretsAsync(slug, secretOptions)),
    writeSecrets: dependencies.writeSecrets ?? ((slug, values) => writeCompanySecretsAsync(slug, values, secretOptions)),
    resend: dependencies.resend,
    authFetch: dependencies.authFetch,
    issuer: dependencies.issuer,
    log,
    now: dependencies.now ?? (() => new Date().toISOString()),
  };
  let keyPromise;
  ctx.keys = () => {
    keyPromise ??= (dependencies.ensureKeys ?? ensureKeys)(ctx.ref, ctx.slug, callApi, ctx.writeSecrets);
    return keyPromise;
  };

  if (startIndex > 0 && !ctx.ref) await databaseStep(ctx);
  const remember = () => recorder.remember({
    ref: ctx.ref, url: ctx.url, reachableOrigin: ctx.reachableOrigin,
    hosting: ctx.hosting, deployment: ctx.deployment,
  });
  await remember();
  const completed = [];
  for (const step of pendingSteps) {
    log(`\n== ${step.label}`);
    await recorder.start(step.key);
    try {
      const result = await step.run(ctx);
      await remember();
      if (result?.status === 'skipped') {
        await recorder.skipped(step.key, result.detail);
        log(`skipped: ${safeStepDetail(result.detail)}`);
      } else if (result?.status === 'needs-attention') {
        await recorder.needsAttention(step.key, result.detail, result.action ?? resumeCommand(opts));
        log(`needs-attention: ${safeStepDetail(result.detail)}`);
      } else {
        const detail = typeof result === 'string' ? result : result?.detail ?? '';
        await recorder.done(step.key, detail);
        if (detail) log(safeStepDetail(detail));
      }
      completed.push(step.key);
    } catch (error) {
      await remember();
      await recorder.failed(step.key, SQL_FAILURE_STEPS.has(step.key) ? `SQL failed in ${step.key}` : safeStepDetail(error?.message ?? error));
      throw error;
    }
  }
  const status = await recorder.finish();
  const attention = recorder.attentionItems();
  if (attention.length) {
    const lines = ['', '== Still to do', ...attention.map((item) => `- ${item.key}: ${item.action}`)];
    log(lines.join('\n'));
    if (dependencies.githubActions ?? process.env.GITHUB_ACTIONS === 'true') {
      for (const item of attention) {
        const warning = safeStepDetail(`${item.key}: ${item.action}`).replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
        log(`::warning ::${warning}`);
      }
    }
    const summaryPath = dependencies.summaryPath ?? process.env.GITHUB_STEP_SUMMARY;
    if (summaryPath) appendFileSync(summaryPath, `\n## Still to do\n${attention.map((item) => `- \`${item.key}\`: ${item.action}`).join('\n')}\n`);
    return { status: 'needs-attention', steps: completed, attention };
  }
  log(`\n== Done\n${opts.nameEn}: ${ctx.origin}`);
  return { status, steps: completed, attention: [] };
}

export async function main(argv = process.argv.slice(2)) {
  return runOnboarding(companyArguments(argv));
}

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(safeStepDetail(error?.message ?? error));
    process.exitCode = 1;
  });
}
