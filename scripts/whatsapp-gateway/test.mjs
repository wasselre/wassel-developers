// A fake company: the plan is built from the deployment's own variables.
Object.assign(process.env, { APP_PROJECT_REF: 'faketestproject00000', APP_VERCEL_PROJECT_ID: 'prj_fake', APP_GCP_PROJECT_ID: 'app-fake-whatsapp', APP_WHATSAPP_PHONE: '+966500000009' });
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildGatewayPlan, validateDeploymentPlan } from './plan.mjs';
import { gatewayHost, privateBundleDirectory } from './prepare.mjs';
import { resolve } from 'node:path';
import { proxyWaha } from '../../infra/whatsapp/proxy.mjs';
const secret = 'synthetic-fixture-only-'.repeat(3);
const config = { gatewayOrigin: 'http://gateway:3000', internalGateway: true, apiKey: secret, proxySecret: secret };
test('private bundle preparation cannot write secrets inside the checkout', () => {
  const root = resolve('fixture-checkout');
  assert.throws(() => privateBundleDirectory(root));
  assert.throws(() => privateBundleDirectory(root, 'relative'));
  assert.throws(() => privateBundleDirectory(root, root));
  assert.throws(() => privateBundleDirectory(root, resolve(root, 'secrets')));
  assert.equal(privateBundleDirectory(root, resolve('fixture-private')), resolve('fixture-private'));
});
function request(path, method = 'GET', body) {
  return new Request('https://app-fixture.invalid' + path, { method, headers: { 'x-app-proxy-secret': secret }, ...(body ? { body: JSON.stringify(body) } : {}) });
}
test('default plan never authorizes billing or provisioning', () => {
  const plan = buildGatewayPlan();
  assert.equal(plan.approvedMonthlyUsd, 0);
  assert.equal(plan.machineType, 'e2-medium');
  assert.equal(plan.bootDiskGb, 30);
  assert.deepEqual(plan.publicPorts, [80, 443]);
  assert.throws(() => validateDeploymentPlan(plan));
  assert.throws(() => buildGatewayPlan('instant-medium-503214-f9'));
});
test('provisioning rejects a stale quote, over-budget plan and source-project mutation', () => {
  const plan = { ...buildGatewayPlan(), approvedMonthlyUsd: 30, estimatedMonthlyUsd: 29, estimateVerifiedOn: new Date().toISOString(), billingAccount: 'ABCDEF-123456-ABCDEF' };
  assert.equal(validateDeploymentPlan(plan), plan);
  assert.throws(() => validateDeploymentPlan({ ...plan, estimatedMonthlyUsd: 31 }));
  assert.throws(() => validateDeploymentPlan({ ...plan, estimateVerifiedOn: '2020-01-01' }));
  assert.throws(() => validateDeploymentPlan({ ...plan, projectId: 'instant-medium-503214-f9' }));
  assert.throws(() => validateDeploymentPlan({ ...plan, publicPorts: [3000] }));
  assert.throws(() => validateDeploymentPlan({ ...plan, images: { ...plan.images, waha: 'devlikeapro/waha:latest' } }));
});
test('TLS hostname follows the Wassel mechanism with an independently assigned external IP', () => {
  assert.equal(gatewayHost('203.0.113.12'), 'app-203-0-113-12.sslip.io');
  for (const ip of ['127.0.0.1','169.254.169.254','192.168.0.1','300.1.1.1','x;touch file']) assert.throws(() => gatewayHost(ip));
});
test('relay sends the gateway key only to the fixed private container', async () => {
  let observed;
  const response = await proxyWaha(request('/waha/api/app_sales/auth/request-code', 'POST', {phoneNumber:'966500000009'}), {
    ...config, fetchImpl: async (url, options) => { observed = {url, options}; return Response.json({code:'ABCD-EFGH'}); },
  });
  assert.equal(response.status, 200);
  assert.equal(observed.url, 'http://gateway:3000/api/app_sales/auth/request-code');
  assert.equal(observed.options.headers['X-Api-Key'], secret);
  assert.equal(observed.options.redirect, 'error');
  assert.equal(observed.options.headers['x-app-proxy-secret'], undefined);
});
test('relay denies unapproved HTTP hosts, foreign sessions and URL-based code requests before network access', async () => {
  let calls = 0; const fetchImpl = async () => { calls++; return Response.json({}); };
  for (const path of ['/waha/api/sessions/sales','/waha/api/server','/waha/api/keys','/waha/api/app_sales/auth/request-code?phoneNumber=966500000009']) {
    const result = await proxyWaha(request(path), {...config, fetchImpl}); assert.ok(result.status >= 400);
  }
  const arbitrary = await proxyWaha(request('/waha/api/sessions'), {...config, gatewayOrigin:'http://169.254.169.254', fetchImpl});
  assert.equal(arbitrary.status, 503);
  const unauthorized = await proxyWaha(new Request('https://fixture.invalid/waha/api/sessions'), {...config, fetchImpl});
  assert.equal(unauthorized.status, 401);
  assert.equal(calls, 0);
});
