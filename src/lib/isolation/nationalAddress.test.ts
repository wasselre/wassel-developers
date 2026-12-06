import { describe, expect, it } from 'vitest';
import { nationalAddressCapability, nationalAddressPathEnabled, nationalAddressServerOn, permitsNationalAddress } from './nationalAddress';

const on = { ...nationalAddressCapability, enabled: true };
const off = { ...nationalAddressCapability, enabled: false };
const env = { APP_NATIONAL_ADDRESS_ENABLED: 'true' };
const lookup = (query = 'buildingnumber=8228&zipcode=12643&additionalnumber=2121&language=A&format=json&encode=utf8&page=1') =>
  new URL(`https://apina.address.gov.sa/NationalAddress/v3.1/Address/address-fixed-params?${query}`);

describe('National Address capability', () => {
  it('ships on in code, with no egress until the deployment switch is set', () => {
    expect(nationalAddressCapability.enabled).toBe(true);
    expect(nationalAddressPathEnabled('/api/national-address')).toBe(true);
    expect(nationalAddressServerOn({})).toBe(false);
    expect(permitsNationalAddress(lookup(), 'GET', {})).toBe(false);
    expect(permitsNationalAddress(lookup(), 'GET', env)).toBe(true);
  });

  it('switched off in code: no route and no egress, whatever the deployment sets', () => {
    expect(nationalAddressPathEnabled('/api/national-address', off)).toBe(false);
    expect(nationalAddressServerOn(env, off)).toBe(false);
    expect(permitsNationalAddress(lookup(), 'GET', env, off)).toBe(false);
  });

  it('serves only its own path when switched on', () => {
    expect(nationalAddressPathEnabled('/api/national-address', on)).toBe(true);
    expect(nationalAddressPathEnabled('/api/national-address/x', on)).toBe(false);
  });

  it('needs the deployment switch as well as the product switch', () => {
    expect(nationalAddressServerOn({}, on)).toBe(false);
    expect(nationalAddressServerOn({ APP_NATIONAL_ADDRESS_ENABLED: 'yes' }, on)).toBe(false);
    expect(nationalAddressServerOn(env, on)).toBe(true);
    expect(permitsNationalAddress(lookup(), 'GET', {}, on)).toBe(false);
  });

  it('allows the one reviewed GET', () => {
    expect(permitsNationalAddress(lookup(), 'GET', env, on)).toBe(true);
    expect(permitsNationalAddress(lookup(), 'get', env, on)).toBe(true);
  });

  it('refuses other methods, hosts, paths and plain http', () => {
    expect(permitsNationalAddress(lookup(), 'POST', env, on)).toBe(false);
    expect(permitsNationalAddress(new URL('https://api.address.gov.sa/NationalAddress/v3.1/Address/address-fixed-params'), 'GET', env, on)).toBe(false);
    expect(permitsNationalAddress(new URL('https://apina.address.gov.sa/NationalAddress/v3.1/Address/address-verify?buildingnumber=1'), 'GET', env, on)).toBe(false);
    expect(permitsNationalAddress(new URL('https://apina.address.gov.sa/NationalAddress/NationalAddressByShortAddress/NationalAddressByShortAddress'), 'GET', env, on)).toBe(false);
    expect(permitsNationalAddress(new URL('http://apina.address.gov.sa/NationalAddress/v3.1/Address/address-fixed-params'), 'GET', env, on)).toBe(false);
    expect(permitsNationalAddress(new URL('https://apina.address.gov.sa.evil.test/NationalAddress/v3.1/Address/address-fixed-params'), 'GET', env, on)).toBe(false);
  });

  it('refuses the key, a phone or any other query key in the address', () => {
    expect(permitsNationalAddress(lookup('buildingnumber=8228&api_key=secret'), 'GET', env, on)).toBe(false);
    expect(permitsNationalAddress(lookup('mobile=0500000000'), 'GET', env, on)).toBe(false);
    expect(permitsNationalAddress(lookup('cityname=riyadh'), 'GET', env, on)).toBe(false);
  });

  it('refuses credentials or a fragment in the address', () => {
    expect(permitsNationalAddress(new URL('https://user:pass@apina.address.gov.sa/NationalAddress/v3.1/Address/address-fixed-params'), 'GET', env, on)).toBe(false);
    expect(permitsNationalAddress(new URL(`${lookup().href}#x`), 'GET', env, on)).toBe(false);
  });
});
