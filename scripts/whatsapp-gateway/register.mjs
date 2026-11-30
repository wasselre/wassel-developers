// The wd-control registry rows for a provisioned gateway, written out as SQL for review.
// It reads the reviewed plan and the private binding.json that prepare.mjs wrote, never a key,
// and it connects to nothing: the rows are applied separately, after the operator's yes.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { planTenantAdd } from '../../control/whatsapp/tenant.mjs';
import { whatsappTenantForSlug } from '../fleet/lib/whatsappOnboarding.mjs';
import { gatewayHost } from './prepare.mjs';

const literal = value => `'${String(value).replaceAll("'", "''")}'`;

export function registryRows({ plan, binding, company }) {
  if (!plan || !binding) throw new Error('The reviewed plan and the private binding.json are required');
  if (!/^gw-\d{2}$/.test(plan.gatewayId ?? '')) throw new Error('Gateway ID must match gw-NN');
  if (!/^app-[a-z0-9-]{1,20}$/.test(plan.projectId ?? '')) throw new Error('The gateway project must be its own app-* project');
  if (!['me-central1', 'me-central2'].includes(plan.region)) throw new Error('Gateway region is not allowed');
  if (!['e2-small', 'e2-medium'].includes(plan.machineType)) throw new Error('Gateway machine type is not allowed');
  const ip = /^https:\/\/app-(\d{1,3}-\d{1,3}-\d{1,3}-\d{1,3})\.sslip\.io$/.exec(binding.origin ?? '')?.[1]?.replaceAll('-', '.');
  if (!ip || `https://${gatewayHost(ip)}` !== binding.origin) throw new Error('The binding origin must be the gateway\'s own sslip.io address');
  if (binding.supabaseProjectRef !== plan.supabaseProjectRef || binding.vercelProjectId !== plan.vercelProjectId) throw new Error('The binding belongs to another plan');
  const tenants = plan.tenants ?? [];
  if (JSON.stringify(binding.tenants) !== JSON.stringify(tenants) || tenants.length !== 1) throw new Error('A dedicated gateway registers exactly the one tenant in its plan and binding');
  if (tenants[0].tenant !== whatsappTenantForSlug(company)) throw new Error('The tenant does not belong to this company');
  const tenant = planTenantAdd({ company, gateway: plan.gatewayId, tenant: tenants[0].tenant, legacy: tenants[0].legacy === true });
  return {
    gateway: { id: plan.gatewayId, gcp_project: plan.projectId, region: plan.region, machine_type: plan.machineType, origin: binding.origin, status: 'active', capacity: tenants.length },
    tenant: { gateway_id: plan.gatewayId, company, tenant: tenant.tenant, key_secret_name: tenant.keySecretName, dedicated: true, legacy: tenant.legacy },
  };
}

export function registrySql(rows) {
  const { gateway: g, tenant: t } = rows;
  return {
    // The line service's probe reads every active gateway each minute and fetches each tenant's key by this name.
    vaultSecretName: t.key_secret_name,
    apply: [
      'BEGIN;',
      `INSERT INTO public.wa_gateways(id, gcp_project, region, machine_type, origin, status, capacity) VALUES (${[g.id, g.gcp_project, g.region, g.machine_type, g.origin, g.status].map(literal).join(', ')}, ${g.capacity});`,
      `INSERT INTO public.wa_gateway_tenants(gateway_id, company, tenant, key_secret_name, dedicated, legacy) VALUES (${[t.gateway_id, t.company, t.tenant, t.key_secret_name].map(literal).join(', ')}, ${t.dedicated}, ${t.legacy});`,
      'COMMIT;',
    ].join('\n'),
    rollback: [
      'BEGIN;',
      `UPDATE public.wa_gateway_tenants SET removed_at = now() WHERE gateway_id = ${literal(t.gateway_id)} AND company = ${literal(t.company)} AND removed_at IS NULL;`,
      `UPDATE public.wa_gateways SET status = 'retired' WHERE id = ${literal(g.id)};`,
      'COMMIT;',
    ].join('\n'),
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const value = name => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : undefined; };
  try {
    if (args.includes('--apply')) throw new Error('This tool only writes the SQL out; apply it on wd-control after review');
    const planPath = value('--plan'), bindingPath = value('--binding'), company = value('--company');
    if (!planPath || !bindingPath || !company) throw new Error('Use --plan <plan.json> --binding <binding.json> --company <slug>');
    const rows = registryRows({ plan: JSON.parse(readFileSync(planPath, 'utf8')), binding: JSON.parse(readFileSync(bindingPath, 'utf8')), company });
    const sql = registrySql(rows);
    console.log(`-- Vault secret that must hold the tenant key before the tenant row exists: ${sql.vaultSecretName}`);
    console.log(sql.apply);
    console.log('-- Rollback (rows are retired, never deleted):');
    console.log(sql.rollback.split('\n').map(line => `-- ${line}`).join('\n'));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
