#!/usr/bin/env node
/**
 * Creates one company from nothing, in order, and can be rerun safely.
 *
 *   node scripts/fleet/new-company.mjs --slug mena --name-en "Mena" --name-ar "مينا" \
 *     --owner-email owner@example.com --owner-name "First owner"
 *
 * Use --dry-run for a provider-free plan, --resume after an interrupted run, and --skip-hosting
 * to stop before Vercel. No secret is printed.
 */
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { api, runSql } from './lib/supabase.mjs';
import { ensureProject, readCompanySecrets, writeCompanySecrets } from './lib/project.mjs';
import { deployHosting, TEAM } from './lib/hosting.mjs';
import { partyProblems } from './lib/aiBilling.mjs';
import { buildAuthEmailPatch, ensureSendingKey, redactPatch, resendClient } from './lib/email.mjs';
import {
  companyArguments, configureAuth, createStepRecorder, deployFunctions, ensureKeys, ensureOwner,
  quote, readFleetRegistry, safeStepDetail, setVaultSecret, upsertFleetCompany, writeCompanyProfile,
} from './lib/onboardingSteps.mjs';

const ORGANIZATION_SLUG = process.env.FLEET_SUPABASE_ORG ?? 'pumwemuzkbtkcnxcxbng';
const REGION = 'ap-south-1';

async function databaseStep(ctx) {
  const project = await ctx.ensureProject({ slug: ctx.slug, organizationSlug: ORGANIZATION_SLUG, region: REGION });
  ctx.ref = project.ref ?? project.id;
  ctx.url = `https://${ctx.ref}.supabase.co`;
  return `project ${ctx.ref} ${project.region ?? REGION}`;
}

async function migrationsStep(ctx) {
  const chain = ctx.spawn(process.execPath, ['scripts/fleet/apply-chain.mjs', '--ref', ctx.ref], { stdio: 'inherit' });
  if (chain.status !== 0) throw new Error('The migration chain stopped.');
  return 'migration chain applied';
}

async function keysAndSignInStep(ctx) {
  await ctx.keys();
  await configureAuth(ctx.ref, ctx.origin, ctx.reachableOrigin, {}, ctx.api);
  const secrets = ctx.readSecrets(ctx.slug);
  const workerSecret = secrets.clientSummaryWorkerSecret ?? randomBytes(32).toString('base64url');
  ctx.writeSecrets(ctx.slug, { clientSummaryWorkerSecret: workerSecret });
  await setVaultSecret(ctx.ref, 'app_origin', ctx.origin, ctx.runSql);
  await setVaultSecret(ctx.ref, 'project_url', ctx.url, ctx.runSql);
  await setVaultSecret(ctx.ref, 'client_summary_worker_secret', workerSecret, ctx.runSql);
  return 'Auth settings and vault secrets configured';
}

async function emailStep(ctx) {
  if (!process.env.RESEND_API_KEY) {
    const preview = buildAuthEmailPatch({ nameEn: ctx.nameEn, nameAr: ctx.nameAr, smtpPassword: '[set]' });
    ctx.log(JSON.stringify(redactPatch(preview), null, 2));
    return { status: 'skipped', detail: 'skipped: no RESEND_API_KEY' };
  }
  const current = await ctx.api(`/projects/${ctx.ref}/config/auth`);
  const smtpConfigured = current.external_email_enabled === true && current.smtp_host === 'smtp.resend.com';
  const resend = ctx.resend ?? resendClient(process.env.RESEND_API_KEY);
  const key = await ensureSendingKey({
    slug: ctx.slug, resend, dryRun: ctx.dryRun, smtpConfigured,
    rotate: ctx.rotateEmailKey, writeSecrets: ctx.writeSecrets,
  });
  if (!key.created) return `existing Resend key ${key.keyId}; SMTP left unchanged`;
  const patch = buildAuthEmailPatch({ nameEn: ctx.nameEn, nameAr: ctx.nameAr, smtpPassword: key.token });
  await configureAuth(ctx.ref, ctx.origin, ctx.reachableOrigin, patch, ctx.api);
  return `Auth email configured with Resend key ${key.keyId}`;
}

async function profileAndOwnerStep(ctx) {
  const profile = await writeCompanyProfile(ctx.ref, ctx.nameEn, ctx.nameAr, ctx.origin, ctx.runSql);
  const owner = await ensureOwner({
    ref: ctx.ref, url: ctx.url, serviceRoleKey: (await ctx.keys()).serviceRoleKey,
    email: ctx.ownerEmail, name: ctx.ownerName, origin: ctx.origin,
    runQuery: ctx.runSql, fetchImpl: ctx.authFetch,
  });
  return `${profile ? 'profile written' : 'no profile table yet'}; ${owner.created ? 'owner invited' : 'owner already exists or recovery email sent'}`;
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
  const prefix = `WD-${ctx.slug.toUpperCase()}`.slice(0, 25);
  const issuerFile = '.fleet/wassel-issuer.json';
  let issuer = existsSync(issuerFile) ? JSON.parse(readFileSync(issuerFile, 'utf8')) : null;
  const issuerProblems = issuer ? partyProblems('issuer', issuer) : [];
  if (issuerProblems.length) issuer = null;
  const support = issuer ? Object.fromEntries(Object.entries({ email: issuer.email ?? issuer.email_en, phone: issuer.phone ?? issuer.phone_en }).filter(([, value]) => value)) : {};
  await ctx.runSql(ctx.ref, `SELECT public.app_ai_billing_configure(${quote(JSON.stringify({
    invoice_prefix: prefix,
    ...(issuer ? { issuer } : {}),
    ...(Object.keys(support).length ? { support_contact: support } : {}),
  }))}::jsonb)`);
  return `AI invoice prefix ${prefix}; ${issuer ? 'issuer details applied' : 'issuer details not set'}`;
}

async function edgeFunctionsStep(ctx) {
  await deployFunctions(ctx.ref, ctx.origin, { call: ctx.api, spawn: ctx.spawn });
  return 'Edge Function secrets and deployment applied';
}

async function hostingStep(ctx) {
  if (ctx.skipHosting) return { status: 'skipped', detail: '--skip-hosting' };
  const { anonKey, serviceRoleKey } = await ctx.keys();
  ctx.hosting = await ctx.deployHosting({
    slug: ctx.slug, ref: ctx.ref, origin: ctx.origin, anonKey, serviceRoleKey,
    request: ctx.hostingRequest, wait: ctx.hostingWait, tlsCheck: ctx.tlsCheck,
    now: ctx.hostingNow, sleep: ctx.hostingSleep,
  });
  ctx.reachableOrigin = ctx.hosting.reachableOrigin ?? ctx.reachableOrigin;
  return `${ctx.hosting.projectName}; ${ctx.hosting.domain?.status ?? 'hosting configured'}${ctx.hosting.domain?.detail ? `: ${ctx.hosting.domain.detail}` : ''}`;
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
    status: 'active',
    createdAt: ctx.previous?.createdAt ?? ctx.now(),
  }, { ...ctx.registryOptions, importModule: ctx.importModule });
  return `${ctx.nameEn}: ${ctx.origin}`;
}

export const STEPS = [
  { key: 'database', label: 'Database', run: databaseStep },
  { key: 'migrations', label: 'Migrations', run: migrationsStep },
  { key: 'keys-and-sign-in', label: 'Keys and sign-in', run: keysAndSignInStep },
  { key: 'email', label: 'Auth email', run: emailStep },
  { key: 'profile-and-owner', label: 'Company profile and first owner', run: profileAndOwnerStep },
  { key: 'capture', label: 'Contact capture', run: captureStep },
  { key: 'ai-billing', label: 'AI billing', run: aiBillingStep },
  { key: 'edge-functions', label: 'Edge Functions', run: edgeFunctionsStep },
  { key: 'hosting', label: 'Hosting', run: hostingStep },
  { key: 'registry', label: 'Registry', run: registryStep },
];

async function editionStep(ctx) {
  let entitlements;
  try {
    entitlements = await ctx.importModule('./lib/entitlements.mjs');
  } catch (error) {
    if (error?.code !== 'ERR_MODULE_NOT_FOUND') throw error;
  }
  if (typeof entitlements?.applyEditionToCompany !== 'function') {
    if (ctx.dryRun) return { status: 'skipped', detail: 'entitlements.mjs not on main yet' };
    const exists = await ctx.runSql(ctx.ref, "SELECT to_regclass('public.app_entitlements') IS NOT NULL AS present");
    if (exists[0]?.present) throw new Error('the edition must narrow the grandfathered seed; entitlements.mjs missing');
    return { status: 'skipped', detail: 'entitlements.mjs not on main yet' };
  }
  return entitlements.applyEditionToCompany({ runSql: ctx.runSql, edition: ctx.edition, reason: 'onboarding', dryRun: ctx.dryRun });
}

async function subscriptionStep(ctx) {
  const exists = await ctx.runSql(ctx.ref, "SELECT to_regproc('public.app_subscription_activate') IS NOT NULL AS present");
  if (!exists[0]?.present) return { status: 'skipped', detail: 'subscription activation is not in this chain yet' };
  await ctx.runSql(ctx.ref, `SELECT public.app_subscription_activate(${quote(`base_${ctx.edition}`)}, 1, ${quote(`base:${ctx.slug}`)})`);
  return `base_${ctx.edition} subscription activated`;
}

function providerKeyDetail(result) {
  const applied = (result?.applied ?? []).map((entry) => typeof entry === 'string' ? entry : entry.name);
  const skipped = (result?.skipped ?? []).map((entry) => typeof entry === 'string' ? entry : entry.name);
  return `applied: ${applied.join(', ') || 'none'}; skipped: ${skipped.join(', ') || 'none'}`;
}

async function aiKeysStep(ctx) {
  const projectId = ctx.hosting?.projectId;
  if (!projectId) return { status: 'skipped', detail: 'hosting did not return a Vercel project id' };
  let providerKeys;
  try {
    providerKeys = await ctx.importModule('./provider-keys.mjs');
  } catch (error) {
    if (error?.code === 'ERR_MODULE_NOT_FOUND') return { status: 'skipped', detail: 'provider-keys.mjs not on main yet' };
    throw error;
  }
  if (typeof providerKeys.applyProviderKeys === 'function') {
    const result = await providerKeys.applyProviderKeys({ slug: ctx.slug, projectId, teamId: TEAM, dryRun: ctx.dryRun });
    return providerKeyDetail(result);
  }
  if (typeof providerKeys.linkSharedVariables === 'function') {
    const result = await providerKeys.linkSharedVariables({ projectId, teamId: TEAM, token: process.env.VERCEL_TOKEN, dryRun: ctx.dryRun });
    return providerKeyDetail(result);
  }
  return { status: 'skipped', detail: 'provider-keys.mjs not on main yet' };
}

// Extra entries have { key, label, run, after? }; run returns a detail string or { status: 'skipped', detail }.
export const EXTRA_STEPS = [
  { key: 'edition', label: 'Edition', after: 'migrations', run: editionStep },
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
    dryRun: options.dryRun === true,
    resume: options.resume === true,
    skipHosting: options.skipHosting === true,
  };
  if (!/^[a-z][a-z0-9-]{1,30}$/.test(normalized.slug ?? '')) throw new Error('Use a short lowercase slug.');
  for (const key of ['nameEn', 'nameAr', 'ownerEmail', 'ownerName']) {
    if (!normalized[key]) throw new Error(`Missing ${key}.`);
  }
  if (!['developers', 'marketers'].includes(normalized.edition)) throw new Error('Use edition developers or marketers.');
  return normalized;
}

export async function runOnboarding(options, dependencies = {}) {
  const opts = normalizedOptions(options);
  const steps = dependencies.steps ?? orderedSteps();
  const log = dependencies.log ?? console.log;
  if (opts.dryRun) {
    for (const step of steps) {
      log(`\n== ${step.label} (${step.key})\nDry run: would run this step; no provider calls or writes.`);
      if (step.key === 'email') {
        const preview = buildAuthEmailPatch({ nameEn: opts.nameEn, nameAr: opts.nameAr, smtpPassword: '[set]' });
        log(JSON.stringify(redactPatch(preview), null, 2));
      }
    }
    log(`\nEdition: ${opts.edition}; hosting: ${opts.skipHosting ? 'skipped' : 'included'}. Dry run complete.`);
    return { status: 'dry-run', steps: steps.map((step) => step.key) };
  }

  const importModule = dependencies.importModule ?? ((path) => import(path));
  const registry = dependencies.registry ?? await (dependencies.readRegistry ?? readFleetRegistry)({
    ...(dependencies.registryOptions ?? {}), importModule,
  });
  const previous = registry.companies?.[opts.slug];
  const recorder = dependencies.recorder ?? createStepRecorder({
    slug: opts.slug,
    sink: dependencies.sink,
    initial: opts.resume ? previous?.onboarding : undefined,
    now: dependencies.now,
    summaryPath: dependencies.summaryPath,
  });
  const order = steps.map((step) => step.key);
  const first = opts.resume ? recorder.firstUnfinished(order) : order[0];
  if (!first) return { status: 'done', steps: [] };
  const startIndex = order.indexOf(first);
  if (startIndex === -1) throw new Error(`Unknown resume step: ${first}`);

  const callApi = dependencies.api ?? api;
  const query = dependencies.runSql ?? runSql;
  const ctx = {
    ...opts,
    ref: opts.resume ? previous?.ref : undefined,
    url: opts.resume && previous?.ref ? `https://${previous.ref}.supabase.co` : undefined,
    origin: `https://${opts.slug}.app.wassel.re`,
    reachableOrigin: opts.resume && previous?.versionOrigin ? previous.versionOrigin : `https://wd-${opts.slug}-wassel1.vercel.app`,
    previous,
    runSql: query,
    api: callApi,
    ensureProject: dependencies.ensureProject ?? ensureProject,
    deployHosting: dependencies.deployHosting ?? deployHosting,
    hostingRequest: dependencies.hostingRequest,
    hostingWait: dependencies.hostingWait,
    hostingNow: dependencies.hostingNow,
    hostingSleep: dependencies.hostingSleep,
    tlsCheck: dependencies.tlsCheck,
    spawn: dependencies.spawn ?? spawnSync,
    importModule,
    upsertCompany: dependencies.upsertCompany ?? upsertFleetCompany,
    registryOptions: dependencies.registryOptions,
    readSecrets: dependencies.readSecrets ?? readCompanySecrets,
    writeSecrets: dependencies.writeSecrets ?? writeCompanySecrets,
    resend: dependencies.resend,
    authFetch: dependencies.authFetch,
    log,
    now: dependencies.now ?? (() => new Date().toISOString()),
  };
  let keyPromise;
  ctx.keys = () => {
    keyPromise ??= (dependencies.ensureKeys ?? ensureKeys)(ctx.ref, ctx.slug, callApi, ctx.writeSecrets);
    return keyPromise;
  };

  if (startIndex > 0 && !ctx.ref) await databaseStep(ctx);
  const completed = [];
  for (const step of steps.slice(startIndex)) {
    log(`\n== ${step.label}`);
    await recorder.start(step.key);
    try {
      const result = await step.run(ctx);
      if (result?.status === 'skipped') {
        await recorder.skipped(step.key, result.detail);
        log(`skipped: ${safeStepDetail(result.detail)}`);
      } else {
        const detail = typeof result === 'string' ? result : result?.detail ?? '';
        await recorder.done(step.key, detail);
        if (detail) log(safeStepDetail(detail));
      }
      completed.push(step.key);
    } catch (error) {
      const reason = safeStepDetail(error?.message ?? error);
      await recorder.failed(step.key, reason);
      throw error;
    }
  }
  await recorder.finish();
  log(`\n== Done\n${opts.nameEn}: ${ctx.origin}`);
  return { status: 'done', steps: completed };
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
