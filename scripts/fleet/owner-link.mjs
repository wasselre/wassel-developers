#!/usr/bin/env node
import { fileURLToPath } from 'node:url';
import { api, hostedOrigin, runSql } from './lib/supabase.mjs';
import { vercel, waitForDomain } from './lib/hosting.mjs';
import {
  activeRegistryCompanies, quote, readFleetRegistry, safeStepDetail, sendOwnerSignInEmail, SYSTEM_ADMINISTRATOR_PROFILE,
} from './lib/onboardingSteps.mjs';

export async function ownerHostingStatus(company, { request = vercel, domainStatus = waitForDomain, now = Date.now } = {}) {
  const projectName = company.hosting ?? (company.slug ? `wd-${company.slug}` : null);
  if (!projectName) throw new Error('The company needs a hosting project name or slug.');
  const project = await request(`/v9/projects/${projectName}`);
  const deployment = (project.latestDeployments ?? []).find((entry) => entry.target === 'production')
    ?? project.latestDeployments?.[0];
  if (!deployment) return { ready: false, detail: 'no deployment was found' };
  if (deployment.readyState !== 'READY') {
    return { ready: false, detail: `latest deployment ${deployment.id ?? ''} is ${deployment.readyState ?? 'not READY'}`, deployment };
  }
  const domain = await domainStatus({
    host: new URL(company.origin).hostname, projectId: project.id, call: request, timeoutMs: 0, now,
  });
  return { ready: domain.status === 'ready', detail: domain.detail, deployment, domain };
}

async function serviceRoleKey(ref, call) {
  const keys = await call(`/projects/${ref}/api-keys?reveal=true`);
  const key = keys.find((entry) => entry.name === 'service_role')?.api_key;
  if (!key) throw new Error('The project has no service_role key.');
  return key;
}

export async function sendOwnerLink({
  company,
  email,
  name,
  send = false,
  replaceOwner = false,
  force = false,
  call = api,
  query = runSql,
  fetchImpl,
  request = vercel,
  checkHosting = ownerHostingStatus,
}) {
  if (!company?.ref || !company.origin) throw new Error('The company needs a project ref and origin.');
  const owners = await query(company.ref, `SELECT id, email, name_en, auth_uid FROM public.users
    WHERE profile_id = ${quote(SYSTEM_ADMINISTRATOR_PROFILE)} AND is_active = true ORDER BY created_at ASC, id ASC`);
  const owner = owners[0];
  let person = email ? owners.find((entry) => entry.email?.toLowerCase() === email.toLowerCase()) : owner;
  const replacing = Boolean(email && !person && replaceOwner);
  if (email && !person && !replacing) {
    throw new Error(`${email} is not an active system owner; use --replace-owner to replace the current owner's email.`);
  }
  if (replacing) {
    if (!owner?.id) throw new Error('No active system owner was found to replace.');
    person = { ...owner, email, name_en: name ?? owner.name_en };
  }
  if (!person?.email) throw new Error('Pass --email; no active system owner was found.');
  if (!send) return { email: person.email, sent: false, ...(replacing ? { replaceOwner: true } : {}) };

  if (!force) {
    const hosting = await checkHosting(company, { request });
    if (!hosting.ready) {
      throw new Error(`owner email not sent — production hosting is not ready (${hosting.detail}); use --force to override.`);
    }
  }
  const auth = await call(`/projects/${company.ref}/config/auth`);
  if (auth.smtp_host !== 'smtp.resend.com') {
    throw new Error('owner email not sent — no company email sender: configure Resend SMTP first.');
  }
  const key = await serviceRoleKey(company.ref, call);
  const result = await sendOwnerSignInEmail({
    url: hostedOrigin(company.ref),
    apiKey: key,
    email: person.email,
    name: person.name_en ?? person.email,
    origin: company.origin,
    fetchImpl,
  });
  if (!person.id) throw new Error('The selected owner has no public.users id.');
  await query(company.ref, `UPDATE public.users SET email = ${quote(person.email)}, name_en = ${quote(person.name_en ?? person.email)}, auth_uid = ${quote(result.authId)} WHERE id = ${quote(person.id)}`);
  return { email: person.email, sent: true, delivery: result.delivery, ...(replacing ? { replaceOwner: true } : {}) };
}

export async function main(argv = process.argv.slice(2), {
  readRegistry = readFleetRegistry,
  warn = console.warn,
  log = console.log,
  ...dependencies
} = {}) {
  const option = (name) => {
    const index = argv.indexOf(`--${name}`);
    if (index === -1) return undefined;
    const value = argv[index + 1];
    if (value === undefined || value.startsWith('--')) throw new Error(`--${name} needs a value.`);
    return value;
  };
  const slug = option('slug');
  if (!slug) throw new Error('Pass --slug.');
  const { companies } = await readRegistry({ allowFileFallback: !argv.includes('--send') });
  if (!companies[slug]) throw new Error(`Company not found in the registry: ${slug}`);
  const selected = activeRegistryCompanies({ [slug]: companies[slug] }, warn);
  if (!selected.length) return { skipped: true, slug };
  const company = { ...selected[0][1], origin: selected[0][1].origin ?? `https://${slug}.app.wassel.re` };
  const result = await sendOwnerLink({
    company,
    email: option('email'),
    name: option('name'),
    send: argv.includes('--send'),
    replaceOwner: argv.includes('--replace-owner'),
    force: argv.includes('--force'),
    ...dependencies,
  });
  log(result.sent
    ? `${result.email}: ${result.delivery} email sent.`
    : `Dry run: would send a fresh sign-in email to ${result.email}; pass --send to send it.`);
  return result;
}

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(safeStepDetail(error?.message ?? error));
    process.exitCode = 1;
  });
}
