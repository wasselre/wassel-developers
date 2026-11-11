import test from 'node:test';
import assert from 'node:assert/strict';
import { pickGateway } from '../placement.mjs';
import { planTenantAdd, planTenantRemove, runTenant } from '../tenant.mjs';

const gateway = (id, extra = {}) => ({ id, region: 'me-central1', status: 'active', capacity: 10, ...extra });

test('placement needs a dedicated gateway by default and respects an existing dedicated tenant', () => {
  assert.equal(pickGateway({ company: 'alpha' }), 'needs_new_dedicated');
  assert.equal(pickGateway({
    gateways: [gateway('gw-01')],
    tenants: [{ gateway_id: 'gw-01', company: 'alpha', tenant: 'alpha', dedicated: true }],
    company: 'alpha',
  }), 'gw-01');
});

test('placement skips full, 80%-filled, wrong-region and legacy gateways in the shared pool', () => {
  const gateways = [gateway('gw-01'), gateway('gw-02'), gateway('gw-03'), gateway('gw-04'), gateway('gw-05')];
  const tenants = [
    ...Array.from({ length: 10 }, (_, index) => ({ gateway_id: 'gw-01', company: `full-${index}`, tenant: `full${index}`, lines: 1 })),
    ...Array.from({ length: 8 }, (_, index) => ({ gateway_id: 'gw-02', company: `filled-${index}`, tenant: `filled${index}`, lines: 1 })),
    { gateway_id: 'gw-04', company: 'legacyco', tenant: 'legacy', legacy: true },
  ];
  gateways[2].region = 'me-central2';
  assert.equal(pickGateway({ gateways, tenants, company: 'newco', sharedPoolEnabled: true }), 'gw-05');
  assert.equal(pickGateway({ gateways: gateways.slice(0, 4), tenants, company: 'newco', sharedPoolEnabled: true }), 'needs_new_shared');
});

test('tenant add dry-run prints steps without generating or storing a key', async () => {
  const lines = [];
  let stored = false;
  const result = await runTenant({
    action: 'add', company: 'alpha', gateway: 'gw-01', tenant: 'alpha',
    output: line => lines.push(line), storeSecret: async () => { stored = true; },
  });
  assert.equal(result.dryRun, true);
  assert.equal(stored, false);
  assert.match(lines[0], /Restart only the relay/);
  assert.equal(Object.hasOwn(result, 'key'), false);
  assert.equal(Object.hasOwn(result, 'tenantTable'), false);
});

test('legacy tenant cannot share and removal lists only its own sessions and media', async () => {
  assert.throws(() => planTenantAdd({ company: 'beta', gateway: 'gw-01', existingTenants: [{ company: 'legacyco', tenant: 'legacy', legacy: true }] }), /legacy tenant/);
  const result = await runTenant({
    action: 'remove', company: 'alpha', gateway: 'gw-01',
    existingTenants: [{ company: 'alpha', gateway_id: 'gw-01', tenant: 'alpha' }],
    sessions: ['app_alpha_line', 'app_beta_line'],
    media: ['/media/app_alpha_line/file.jpg', '/media/app_beta_line/file.jpg'],
    output: () => {},
  });
  assert.deepEqual(result.sessionsToDelete, ['app_alpha_line']);
  assert.deepEqual(result.mediaToDelete, ['/media/app_alpha_line/file.jpg']);
});
