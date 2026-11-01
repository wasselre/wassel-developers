import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { deploymentBinding } from '../validate-project-env.mjs';
export function buildGatewayPlan(projectId = process.env.APP_GCP_PROJECT_ID) {
  if (!/^app-[a-z0-9-]{1,20}$/.test(projectId ?? '')) throw new Error('This company\'s own Google Cloud project is required (APP_GCP_PROJECT_ID)');
  const isolation = deploymentBinding();
  if (!isolation.vercelProjectId) throw new Error('Name this company\'s Vercel project (APP_VERCEL_PROJECT_ID)');
  const expectedPhone = process.env.APP_WHATSAPP_PHONE?.trim();
  if (!/^\+[1-9][0-9]{7,14}$/.test(expectedPhone ?? '')) throw new Error('This company\'s WhatsApp number is required (APP_WHATSAPP_PHONE)');
  return {
    application: 'wassel-developers', projectId, region: 'me-central1', zone: 'me-central1-a',
    instance: 'app-whatsapp', machineType: 'e2-medium', bootDiskGb: 30,
    network: 'app-whatsapp', subnet: 'app-whatsapp', cidr: '10.74.0.0/24',
    address: 'app-whatsapp', bundleSecret: 'app-whatsapp-bundle',
    serviceAccount: 'app-whatsapp-host', snapshotPolicy: 'app-whatsapp-daily',
    snapshotRetentionDays: 7, publicPorts: [80, 443], sshSources: ['35.235.240.0/20'],
    session: 'app_sales', expectedPhone, engine: 'GOWS',
    supabaseProjectRef: isolation.supabaseProjectRef, vercelProjectId: isolation.vercelProjectId,
    images: JSON.parse(readFileSync(new URL('../../infra/whatsapp/images.json', import.meta.url))),
    approvedMonthlyUsd: 0, estimatedMonthlyUsd: null, estimateVerifiedOn: null,
    billingAccount: null, provisioned: false,
  };
}
export function validateDeploymentPlan(plan) {
  const expected = buildGatewayPlan(plan.projectId);
  for (const field of Object.keys(expected)) {
    if (['approvedMonthlyUsd','estimatedMonthlyUsd','estimateVerifiedOn','billingAccount','provisioned'].includes(field)) continue;
    if (JSON.stringify(plan[field]) !== JSON.stringify(expected[field])) throw new Error('Unreviewed gateway setting: ' + field);
  }
  if (plan.provisioned !== false) throw new Error('This provisioner creates new resources; it never overwrites an existing gateway');
  if (!/^[A-F0-9]{6}-[A-F0-9]{6}-[A-F0-9]{6}$/.test(plan.billingAccount ?? '')) throw new Error('Select the approved billing account');
  if (!Number.isFinite(plan.approvedMonthlyUsd) || plan.approvedMonthlyUsd <= 0 || !Number.isFinite(plan.estimatedMonthlyUsd) || plan.estimatedMonthlyUsd <= 0 || plan.estimatedMonthlyUsd > plan.approvedMonthlyUsd) throw new Error('A verified estimate within the approved budget is required');
  const age = Date.now() - Date.parse(plan.estimateVerifiedOn);
  if (!Number.isFinite(age) || age < 0 || age > 24 * 60 * 60 * 1000) throw new Error('Recheck the cost estimate before provisioning');
  return plan;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const file = process.argv[2];
  const plan = file ? validateDeploymentPlan(JSON.parse(readFileSync(file))) : buildGatewayPlan();
  console.log(JSON.stringify(plan, null, 2));
}
