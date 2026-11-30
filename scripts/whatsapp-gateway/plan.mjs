import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { deploymentBinding } from '../validate-project-env.mjs';

const regions = ['me-central1', 'me-central2'];
const machineTypes = ['e2-small', 'e2-medium'];
const tenantName = /^[a-z][a-z0-9]{1,15}$/;

export function buildGatewayPlan(projectId = process.env.APP_GCP_PROJECT_ID, overrides = {}) {
  if (!/^app-[a-z0-9-]{1,20}$/.test(projectId ?? '')) throw new Error('This company\'s own Google Cloud project is required (APP_GCP_PROJECT_ID)');
  const isolation = deploymentBinding();
  if (!isolation.vercelProjectId) throw new Error('Name this company\'s Vercel project (APP_VERCEL_PROJECT_ID)');
  const gatewayId = overrides.gatewayId ?? 'gw-01';
  const region = overrides.region ?? 'me-central1';
  return {
    application: 'wassel-developers', projectId, gatewayId,
    region, zone: overrides.zone ?? `${region}-a`,
    instance: gatewayId, machineType: overrides.machineType ?? 'e2-medium', bootDiskGb: 30,
    network: 'app-whatsapp', subnet: 'app-whatsapp', cidr: '10.74.0.0/24',
    address: gatewayId, bundleSecret: 'app-whatsapp-bundle',
    serviceAccount: 'app-whatsapp-host', snapshotPolicy: `${gatewayId}-daily`,
    snapshotRetentionDays: 7, snapshotStorageLocation: region, publicPorts: [80, 443], sshSources: ['35.235.240.0/20'],
    tenants: overrides.tenants ?? [], engine: 'GOWS',
    supabaseProjectRef: isolation.supabaseProjectRef, vercelProjectId: isolation.vercelProjectId,
    images: JSON.parse(readFileSync(new URL('../../infra/whatsapp/images.json', import.meta.url))),
    approvedMonthlyUsd: 0, estimatedMonthlyUsd: null, estimateVerifiedOn: null,
    billingAccount: null, budgetNotificationChannels: [], organizationId: null, provisioned: false,
  };
}

export function validateTenants(tenants) {
  if (!Array.isArray(tenants) || tenants.length === 0) throw new Error('Configure at least one gateway tenant');
  const names = new Set();
  for (const entry of tenants) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) || !tenantName.test(entry.tenant ?? '')) throw new Error('Invalid gateway tenant name');
    if (names.has(entry.tenant)) throw new Error('Gateway tenant names must be unique');
    names.add(entry.tenant);
    if (entry.legacy !== undefined && typeof entry.legacy !== 'boolean') throw new Error('Tenant legacy must be a boolean');
  }
  if (tenants.some(entry => entry.legacy === true) && tenants.length !== 1) throw new Error('A legacy tenant must be the only tenant');
  return tenants;
}

export function validateDeploymentPlan(plan) {
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) throw new Error('A gateway plan object is required');
  const expected = buildGatewayPlan(plan.projectId, {
    gatewayId: plan.gatewayId, region: plan.region, zone: plan.zone,
    machineType: plan.machineType, tenants: plan.tenants,
  });
  const variable = ['approvedMonthlyUsd', 'estimatedMonthlyUsd', 'estimateVerifiedOn', 'billingAccount', 'budgetNotificationChannels', 'organizationId', 'provisioned'];
  for (const field of Object.keys(expected)) {
    if (variable.includes(field)) continue;
    if (JSON.stringify(plan[field]) !== JSON.stringify(expected[field])) throw new Error('Unreviewed gateway setting: ' + field);
  }
  if (!regions.includes(plan.region)) throw new Error('Gateway region is not allowed');
  if (typeof plan.zone !== 'string' || !new RegExp(`^${plan.region}-[a-z]$`).test(plan.zone)) throw new Error('Gateway zone must be inside its region');
  if (!machineTypes.includes(plan.machineType)) throw new Error('Gateway machine type is not allowed');
  if (!/^gw-\d{2}$/.test(plan.gatewayId ?? '')) throw new Error('Gateway ID must match gw-NN');
  validateTenants(plan.tenants);
  if (!Array.isArray(plan.budgetNotificationChannels) || plan.budgetNotificationChannels.length < 1 || plan.budgetNotificationChannels.length > 5 || plan.budgetNotificationChannels.some(channel => typeof channel !== 'string' || !/^projects\/[a-z][a-z0-9-]{4,28}[a-z0-9]\/notificationChannels\/[0-9]+$/.test(channel))) throw new Error('Budget notification channels must be 1 to 5 existing full Monitoring channel names');
  if (plan.provisioned !== false) throw new Error('This provisioner creates new resources; it never overwrites an existing gateway');
  if (!/^[A-F0-9]{6}-[A-F0-9]{6}-[A-F0-9]{6}$/.test(plan.billingAccount ?? '')) throw new Error('Select the approved billing account');
  // Without a parent, gcloud makes a project outside every organization, visible only to whoever ran it.
  if (typeof plan.organizationId !== 'string' || !/^[1-9][0-9]{5,19}$/.test(plan.organizationId)) throw new Error('Name the Google Cloud organization that owns the gateway project (organizationId)');
  if (!Number.isFinite(plan.approvedMonthlyUsd) || plan.approvedMonthlyUsd <= 0 || !Number.isFinite(plan.estimatedMonthlyUsd) || plan.estimatedMonthlyUsd <= 0 || plan.estimatedMonthlyUsd > plan.approvedMonthlyUsd) throw new Error('A verified estimate within the approved budget is required');
  const age = Date.now() - Date.parse(plan.estimateVerifiedOn);
  if (!Number.isFinite(age) || age < 0 || age > 24 * 60 * 60 * 1000) throw new Error('Recheck the cost estimate before provisioning');
  return plan;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const file = process.argv[2];
  const plan = file ? validateDeploymentPlan(JSON.parse(readFileSync(file, 'utf8'))) : buildGatewayPlan();
  console.log(JSON.stringify(plan, null, 2));
}
