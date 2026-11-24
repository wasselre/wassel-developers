import { describe, expect, it } from 'vitest';
import { EJAR_ENV, ejarCapability, ejarPathEnabled, permitsEjar, type EjarCapability } from './ejar';
import { ejarConnectionFromEnv } from '../ejar/serverConnection';
import { apiPathEnabled } from './policy';

const ON: EjarCapability = { ...ejarCapability, enabled: true };
const ENV = {
  [EJAR_ENV.enabled]: 'true',
  [EJAR_ENV.gatewayUrl]: 'https://integration-gw.housingapps.sa/nhc/uat/v1/ejar/ecrs',
  [EJAR_ENV.directUrl]: 'https://uat-ejar3.housingapps.sa',
  [EJAR_ENV.epId]: 'fake-ep',
  [EJAR_ENV.apiUser]: 'fake-user',
  [EJAR_ENV.apiPassword]: 'fake-password',
};

describe('the Ejar capability', () => {
  it('is off in the product: /api/ejar answers 503 and nothing may reach Ejar', () => {
    expect(ejarCapability.enabled).toBe(false);
    expect(apiPathEnabled('/api/ejar')).toBe(false);
    expect(permitsEjar(new URL('https://uat-ejar3.housingapps.sa/api/ecrs/auth/api_users/login'), 'POST', ENV)).toBe(false);
  });

  it('serves only its own path when switched on', () => {
    expect(ejarPathEnabled('/api/ejar', ON)).toBe(true);
    expect(ejarPathEnabled('/api/ejar/other', ON)).toBe(false);
  });

  it('allows only the configured gateway and direct host, under their base paths, with Ejar\'s methods', () => {
    const ok = (u: string, m = 'GET') => permitsEjar(new URL(u), m, ENV, ON);
    expect(ok('https://integration-gw.housingapps.sa/nhc/uat/v1/ejar/ecrs/GetContractStatus?ContractNumber=1')).toBe(true);
    expect(ok('https://uat-ejar3.housingapps.sa/api/ecrs/auth/api_users/login', 'POST')).toBe(true);
    expect(ok('https://integration-gw.housingapps.sa/other/path')).toBe(false);
    expect(ok('https://integration-gw.housingapps.sa/nhc/uat/v1/ejar/ecrsx')).toBe(false);
    expect(ok('https://evil.example/nhc/uat/v1/ejar/ecrs/x')).toBe(false);
    expect(ok('https://uat-ejar3.housingapps.sa/x', 'PUT')).toBe(false);
    expect(ok('https://u:p@uat-ejar3.housingapps.sa/x')).toBe(false);
    expect(ok('http://uat-ejar3.housingapps.sa/x')).toBe(false);
  });

  it('needs the deployment switch as well as the product switch', () => {
    expect(permitsEjar(new URL('https://uat-ejar3.housingapps.sa/x'), 'GET', { ...ENV, [EJAR_ENV.enabled]: 'false' }, ON)).toBe(false);
  });

  it('refuses a configured host outside the allowed origins', () => {
    const env = { ...ENV, [EJAR_ENV.directUrl]: 'https://ejar.example.com' };
    expect(permitsEjar(new URL('https://ejar.example.com/x'), 'GET', env, ON)).toBe(false);
    expect(() => ejarConnectionFromEnv(env, ON)).toThrow(EJAR_ENV.directUrl);
  });

  it('builds the connection from the environment and names the first missing piece, never a value', () => {
    const c = ejarConnectionFromEnv(ENV, ON);
    expect(c).toMatchObject({ gatewayBaseUrl: ENV[EJAR_ENV.gatewayUrl], directBaseUrl: ENV[EJAR_ENV.directUrl], epId: 'fake-ep', auth: { mode: 'api_user' } });
    expect(c.pathOverrides).toBeUndefined();
    expect(() => ejarConnectionFromEnv({ ...ENV, [EJAR_ENV.apiPassword]: undefined }, ON)).toThrow(EJAR_ENV.apiPassword);
    expect(() => ejarConnectionFromEnv(ENV)).toThrow(EJAR_ENV.enabled);
    const gw = ejarConnectionFromEnv({ ...ENV, [EJAR_ENV.authMode]: 'gateway', [EJAR_ENV.clientId]: 'cid', [EJAR_ENV.clientSecret]: 'cs', [EJAR_ENV.approvalPath]: 'https://x/{contractId}' }, ON);
    expect(gw.auth).toMatchObject({ mode: 'gateway', clientId: 'cid' });
    expect(gw.pathOverrides).toEqual({ UpdateContractStatus: 'https://x/{contractId}' });
  });
});
