import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTenantSecrets } from '../../scripts/whatsapp-gateway/prepare.mjs';

const tenantName = /^[a-z][a-z0-9]{1,15}$/;

function activeTenants(tenants) {
  return tenants.filter(tenant => tenant.removed_at == null && tenant.removedAt == null);
}

export function planTenantAdd({ company, gateway, tenant = company, dedicated = true, legacy = false, existingTenants = [] }) {
  if (typeof company !== 'string' || !/^[a-z][a-z0-9-]{0,62}$/.test(company)) throw new Error('A valid company slug is required');
  if (typeof gateway !== 'string' || !/^gw-\d{2}$/.test(gateway)) throw new Error('A gateway id is required');
  if (!tenantName.test(tenant)) throw new Error('A valid tenant name is required');
  const occupants = activeTenants(existingTenants);
  if ((legacy && occupants.length > 0) || occupants.some(item => item.legacy === true)) {
    throw new Error('A legacy tenant must remain alone on its gateway');
  }
  if (occupants.some(item => item.company === company || item.tenant === tenant)) throw new Error('The company or tenant is already registered');
  return {
    action: 'add', company, gateway, tenant, dedicated: dedicated === true, legacy: legacy === true,
    keySecretName: `vault://wd-control/whatsapp/tenants/${tenant}/relay-key`,
    steps: [
      'Generate a 32-byte tenant key and store it only in the referenced Vault entry.',
      'Add the tenant key hash and isolation prefix to the gateway bundle secret.',
      'Restart only the relay service; do not restart WAHA or the gateway host.',
      'Register the tenant row without storing the tenant key.',
    ],
  };
}

export function planTenantRemove({ company, gateway, existingTenants = [], sessions = [], media = [] }) {
  const tenant = activeTenants(existingTenants).find(item => item.company === company && (item.gateway_id ?? item.gateway) === gateway);
  if (!tenant) throw new Error('The company has no active tenant on this gateway');
  const prefix = tenant.legacy ? 'app_' : `app_${tenant.tenant}_`;
  const ownSessions = sessions.filter(session => typeof session === 'string' && session.startsWith(prefix) && session.length > prefix.length);
  return {
    action: 'remove', company, gateway, tenant: tenant.tenant,
    sessionsToDelete: ownSessions,
    mediaToDelete: media.filter(item => ownSessions.some(session => String(item).includes(session))),
    steps: [
      'Stop and delete only the listed tenant sessions on this gateway.',
      'Delete only media belonging to those sessions on this gateway.',
      'Remove the tenant from the bundle secret and restart only the relay.',
      'Mark the registry tenant removed; preserve the audit history.',
    ],
  };
}

export async function runTenant(options) {
  const { action, apply = false, output = line => console.log(line) } = options;
  const noRemovalInventory = action === 'remove' && !apply && (options.existingTenants ?? []).length === 0;
  const planOptions = noRemovalInventory ? {
    ...options,
    existingTenants: [{ company: options.company, gateway_id: options.gateway, tenant: options.tenant ?? options.company }],
  } : options;
  const plan = action === 'add' ? planTenantAdd(planOptions) : action === 'remove' ? planTenantRemove(planOptions) : null;
  if (!plan) throw new Error('Tenant action must be add or remove');
  if (noRemovalInventory) {
    plan.inventoryAvailable = false;
    plan.warning = 'No registry client was supplied; session and media lists are empty dry-run placeholders.';
  }
  if (!apply) {
    output(JSON.stringify({ dryRun: true, ...plan }));
    return { dryRun: true, ...plan };
  }
  if (!options.db?.query) throw new Error('Applying tenant changes requires the wd-control database client');
  if (action === 'add') {
    if (typeof options.storeSecret !== 'function') throw new Error('Applying tenant changes requires a Vault writer');
    const { keys, tenantTable } = createTenantSecrets([{ tenant: plan.tenant, legacy: plan.legacy }], options.randomImpl);
    await options.storeSecret(plan.keySecretName, keys[0].key);
    keys[0].key = '';
    await options.db.query(
      `INSERT INTO public.wa_gateway_tenants(gateway_id, company, tenant, key_secret_name, dedicated, legacy)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [plan.gateway, plan.company, plan.tenant, plan.keySecretName, plan.dedicated, plan.legacy],
    );
    output(JSON.stringify({ dryRun: false, ...plan, tenantTable }));
    return { dryRun: false, ...plan, tenantTable };
  }
  await options.db.query(
    `UPDATE public.wa_gateway_tenants SET removed_at = now()
      WHERE company = $1 AND gateway_id = $2 AND removed_at IS NULL`,
    [plan.company, plan.gateway],
  );
  output(JSON.stringify({ dryRun: false, ...plan }));
  return { dryRun: false, ...plan };
}

function parseArguments(argv) {
  const [action, ...rest] = argv;
  const options = { action, apply: false };
  for (let index = 0; index < rest.length; index += 1) {
    if (rest[index] === '--apply') { options.apply = true; continue; }
    if (rest[index] === '--shared-pool') { options.dedicated = false; continue; }
    const name = rest[index];
    if (!['--company', '--gateway', '--tenant'].includes(name)) throw new Error(`Unknown argument: ${name}`);
    options[name.slice(2)] = rest[++index];
  }
  if (!options.company || !options.gateway) throw new Error('Use add|remove --company <slug> --gateway <gw-NN> [--tenant <name>] [--apply]');
  return options;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const options = parseArguments(process.argv.slice(2));
    if (options.apply) throw new Error('Live tenant changes must be run by the wd-control service with Vault and database clients');
    await runTenant({ ...options, apply: false, existingTenants: [] });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
