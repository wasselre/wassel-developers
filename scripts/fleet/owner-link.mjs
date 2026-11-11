#!/usr/bin/env node
import { fileURLToPath } from 'node:url';
import { api, runSql } from './lib/supabase.mjs';
import {
  quote, readFleetRegistry, safeStepDetail, sendOwnerSignInEmail, SYSTEM_ADMINISTRATOR_PROFILE,
} from './lib/onboardingSteps.mjs';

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
  call = api,
  query = runSql,
  fetchImpl,
}) {
  if (!company?.ref || !company.origin) throw new Error('The company needs a project ref and origin.');
  if (!send && email) return { email, sent: false };
  const key = await serviceRoleKey(company.ref, call);
  let person = email ? { email, name_en: name ?? email } : null;
  if (!person) {
    const owners = await query(company.ref, `SELECT email, name_en FROM public.users
      WHERE profile_id = ${quote(SYSTEM_ADMINISTRATOR_PROFILE)} AND is_active = true LIMIT 1`);
    person = owners[0];
  }
  if (!person?.email) throw new Error('Pass --email; no active system owner was found.');
  if (!send) return { email: person.email, sent: false };
  const result = await sendOwnerSignInEmail({
    url: `https://${company.ref}.supabase.co`,
    apiKey: key,
    email: person.email,
    name: person.name_en ?? person.email,
    origin: company.origin,
    fetchImpl,
  });
  return { email: person.email, sent: true, delivery: result.delivery };
}

export async function main(argv = process.argv.slice(2)) {
  const option = (name) => {
    const index = argv.indexOf(`--${name}`);
    return index === -1 ? undefined : argv[index + 1];
  };
  const slug = option('slug');
  if (!slug) throw new Error('Pass --slug.');
  const { companies } = await readFleetRegistry();
  const company = companies[slug];
  if (!company) throw new Error(`Company not found in the registry: ${slug}`);
  const result = await sendOwnerLink({
    company,
    email: option('email'),
    send: argv.includes('--send'),
  });
  console.log(result.sent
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
