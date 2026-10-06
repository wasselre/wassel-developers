import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
const isolation = JSON.parse(readFileSync(new URL('../../config/isolation.json', import.meta.url)));
export function buildGatewayPlan(projectId = 'alkhoyool-whatsapp-261006') {
  if (!/^alkhoyool-[a-z0-9-]{1,20}$/.test(projectId)) throw new Error('An independent Alkhoyool project is required');
  if (isolation.supabaseProjectRef !== 'bcarvwvdwybriatohjoz' || isolation.vercelProjectId !== 'prj_3JCxT3zGMQ1nKh955sobce5A2HAx') throw new Error('Application binding changed; review the target');
  return {
    application: 'alkhoyool-os', projectId, region: 'me-central1', zone: 'me-central1-a',
    instance: 'alkhoyool-whatsapp', machineType: 'e2-medium', bootDiskGb: 30,
    network: 'alkhoyool-whatsapp', subnet: 'alkhoyool-whatsapp', cidr: '10.74.0.0/24',
    address: 'alkhoyool-whatsapp', bundleSecret: 'alkhoyool-whatsapp-bundle',
    serviceAccount: 'alk-whatsapp-host', snapshotPolicy: 'alk-whatsapp-daily',
    snapshotRetentionDays: 7, publicPorts: [80, 443], sshSources: ['35.235.240.0/20'],
    session: 'alkhoyool_sales', expectedPhone: '+966539488231', engine: 'GOWS',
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
