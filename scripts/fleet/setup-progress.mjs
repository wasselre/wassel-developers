#!/usr/bin/env node
import { fileURLToPath } from 'node:url';
import { activeRegistryCompanies, readFleetRegistry, safeStepDetail } from './lib/onboardingSteps.mjs';
import { controlRunner, literal, registrySource } from './lib/registry.mjs';
import { hostedOrigin, hostedRefusal } from './lib/supabase.mjs';

const THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1000;

async function responseJson(response) {
  return response.json().catch(() => ({}));
}

export async function readServiceKey({ ref, accessToken = process.env.SUPABASE_ACCESS_TOKEN, fetchImpl = fetch }) {
  const refusal = hostedRefusal(ref);
  if (refusal) throw new Error(refusal);
  if (!accessToken) throw new Error('SUPABASE_ACCESS_TOKEN is not set.');
  const response = await fetchImpl(`https://api.supabase.com/v1/projects/${ref}/api-keys?reveal=true`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!response.ok) throw new Error(`Could not read ${ref} API keys: Management API ${response.status}.`);
  const keys = await responseJson(response);
  const serviceKey = keys.find((entry) => entry.name === 'service_role')?.api_key;
  if (!serviceKey) throw new Error(`${ref} has no service_role key.`);
  return serviceKey;
}

export async function readSetupItems({ ref, serviceKey, fetchImpl = fetch }) {
  const response = await fetchImpl(`${hostedOrigin(ref)}/rest/v1/rpc/app_setup_progress`, {
    method: 'POST',
    headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' },
    body: '{}',
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Could not read ${ref} setup progress: company API ${response.status}.`);
  const items = await responseJson(response);
  if (!Array.isArray(items)) throw new Error(`${ref} app_setup_progress did not return an array.`);
  return items;
}

export function companyProgress(company, items, at) {
  const openRequired = items.some((item) => item.state === 'open' && item.required !== false);
  const age = Date.parse(at) - Date.parse(company.createdAt ?? '');
  const stuck = openRequired && Number.isFinite(age) && age >= THREE_DAYS_MS;
  return {
    rows: items.map((item) => ({
      slug: company.slug, item_key: item.key, state: item.state,
      ...(item.required === undefined ? {} : { required: item.required }), at,
    })),
    client: { slug: company.slug, status: stuck ? 'stuck' : 'current', stuck },
  };
}

export async function collectSetupProgress({
  companies,
  accessToken = process.env.SUPABASE_ACCESS_TOKEN,
  fetchImpl = fetch,
  now = () => new Date().toISOString(),
  warn = console.warn,
}) {
  const at = now();
  const rows = [];
  const clients = [];
  for (const [slug, company] of activeRegistryCompanies(companies, warn)) {
    try {
      const serviceKey = await readServiceKey({ ref: company.ref, accessToken, fetchImpl });
      const items = await readSetupItems({ ref: company.ref, serviceKey, fetchImpl });
      if (items === null) {
        clients.push({ slug, status: 'not-deployed', stuck: false });
        continue;
      }
      const progress = companyProgress({ ...company, slug }, items, at);
      rows.push(...progress.rows);
      clients.push(progress.client);
    } catch (error) {
      clients.push({ slug, status: 'error', stuck: false, detail: safeStepDetail(error?.message ?? error) });
    }
  }
  return { rows, clients };
}

export async function writeSetupProgress(rows, {
  source = registrySource(),
  run,
  file = 'fleet/companies.json',
  slugs = [],
  controlUrl = process.env.CONTROL_SUPABASE_URL,
  controlKey = process.env.CONTROL_SERVICE_ROLE_KEY,
  fetchImpl = fetch,
} = {}) {
  if (source === 'control') {
    const companies = new Map(slugs.map((slug) => [slug, []]));
    for (const row of rows) {
      if (!companies.has(row.slug)) companies.set(row.slug, []);
      companies.get(row.slug).push(row);
    }
    if (!companies.size) return { written: 0, skipped: false };
    const query = run ?? controlRunner({ file });
    for (const [slug, items] of companies) {
      await query(`SELECT control_private.setup_progress_write(${literal(slug)}, ${literal(JSON.stringify(items))}::jsonb)`);
    }
    return { written: rows.length, skipped: false };
  }
  if (!controlUrl || !controlKey) return { written: 0, skipped: true };
  if (!rows.length) return { written: 0, skipped: false };
  const response = await fetchImpl(`${controlUrl.replace(/\/$/, '')}/rest/v1/fleet_setup_progress`, {
    method: 'POST',
    headers: {
      apikey: controlKey,
      Authorization: `Bearer ${controlKey}`,
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates',
    },
    body: JSON.stringify(rows),
  });
  if (!response.ok) throw new Error(`Could not write fleet setup progress: control API ${response.status}.`);
  return { written: rows.length, skipped: false };
}

export async function main(argv = process.argv.slice(2)) {
  const { companies } = await readFleetRegistry();
  const progress = await collectSetupProgress({ companies });
  console.log(JSON.stringify(progress, null, 2));
  if (!argv.includes('--write')) {
    console.log('Dry run only; pass --write to upsert these rows into fleet_setup_progress.');
    return progress;
  }
  const result = await writeSetupProgress(progress.rows, {
    slugs: progress.clients.filter((client) => ['current', 'stuck'].includes(client.status)).map((client) => client.slug),
  });
  if (result.skipped) console.log('Write skipped: set CONTROL_SUPABASE_URL and CONTROL_SERVICE_ROLE_KEY.');
  else console.log(`Wrote ${result.written} setup-progress rows.`);
  return progress;
}

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(safeStepDetail(error?.message ?? error));
    process.exitCode = 1;
  });
}
