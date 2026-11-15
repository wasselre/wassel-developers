import { describe, expect, it } from 'vitest';
import {
  ACCOUNT_BILLING_FIELDS, ACCOUNT_BILLING_FIELDS_WITHOUT_DETAILS, metaBillingCapability, metaBillingOverviewEnabled,
  metaClientFeeEnabled, permitsMetaBillingRead,
} from './metaBilling';

const on = { overviewEnabled: true, paymentDialogEnabled: true, metaClientFeeEnabled: true };
const env = { APP_META_BILLING_ENABLED: 'true', APP_META_CLIENT_FEE_ENABLED: 'true' };
const binding = { graphVersion: 'v26.0', adAccountId: '1234567890', writesEnabled: false as const };
const url = (query: string, path = '/v26.0/act_1234567890') => new URL(`https://graph.facebook.com${path}?${query}`);
const fields = (list: string) => `fields=${encodeURIComponent(list)}`;

describe('Meta option (b) switches (B23)', () => {
  it('ships every switch off', () => {
    expect(metaBillingCapability).toEqual({ overviewEnabled: false, paymentDialogEnabled: false, metaClientFeeEnabled: false });
    expect(metaBillingOverviewEnabled(env)).toBe(false);
    expect(metaClientFeeEnabled(env)).toBe(false);
  });

  it('needs both the code switch and its own environment variable', () => {
    expect(metaBillingOverviewEnabled({}, on)).toBe(false);
    expect(metaBillingOverviewEnabled({ APP_META_BILLING_ENABLED: '1' }, on)).toBe(false);
    expect(metaBillingOverviewEnabled(env, on)).toBe(true);
    expect(metaClientFeeEnabled({ APP_META_BILLING_ENABLED: 'true' }, on)).toBe(false);
    expect(metaClientFeeEnabled(env, on)).toBe(true);
    expect(metaClientFeeEnabled(env, { ...on, metaClientFeeEnabled: false })).toBe(false);
  });
});

describe('Meta billing egress permit (B23)', () => {
  it('admits exactly the two documented GETs on the bound account node', () => {
    expect(permitsMetaBillingRead(url(fields(ACCOUNT_BILLING_FIELDS)), 'GET', env, on, binding)).toBe(true);
    expect(permitsMetaBillingRead(url(`${fields(ACCOUNT_BILLING_FIELDS_WITHOUT_DETAILS)}&appsecret_proof=abc`), 'GET', env, on, binding)).toBe(true);
  });

  it('refuses everything else', () => {
    const exact = fields(ACCOUNT_BILLING_FIELDS);
    expect(permitsMetaBillingRead(url(exact), 'GET', env, metaBillingCapability, binding)).toBe(false);
    expect(permitsMetaBillingRead(url(exact), 'GET', {}, on, binding)).toBe(false);
    expect(permitsMetaBillingRead(url(exact), 'POST', env, on, binding)).toBe(false);
    expect(permitsMetaBillingRead(url(exact, '/v26.0/act_999'), 'GET', env, on, binding)).toBe(false);
    expect(permitsMetaBillingRead(url(exact, '/v26.0/act_1234567890/campaigns'), 'GET', env, on, binding)).toBe(false);
    expect(permitsMetaBillingRead(url(exact, '/v25.0/act_1234567890'), 'GET', env, on, binding)).toBe(false);
    expect(permitsMetaBillingRead(url(fields(`${ACCOUNT_BILLING_FIELDS},name`)), 'GET', env, on, binding)).toBe(false);
    expect(permitsMetaBillingRead(url(fields('funding_source')), 'GET', env, on, binding)).toBe(false);
    expect(permitsMetaBillingRead(url(`${exact}&limit=5`), 'GET', env, on, binding)).toBe(false);
    expect(permitsMetaBillingRead(url(`${exact}&${exact}`), 'GET', env, on, binding)).toBe(false);
    expect(permitsMetaBillingRead(new URL(`https://graph.facebook.com.evil.test/v26.0/act_1234567890?${exact}`), 'GET', env, on, binding)).toBe(false);
    expect(permitsMetaBillingRead(new URL(`https://user:pw@graph.facebook.com/v26.0/act_1234567890?${exact}`), 'GET', env, on, binding)).toBe(false);
    expect(permitsMetaBillingRead(url(exact), 'GET', env, on, { ...binding, adAccountId: '' })).toBe(false);
  });
});
