import { describe, expect, it } from 'vitest';
import { failureForStatus, readSplAnswer, splLookup, splLookupUrl } from './spl';

const numbers = { building_number: '8228', postal_code: '12643', additional_number: '2121' };
// The shape of SPL's published Fixed Search sample (synthetic values).
const sample = {
  totalSearchResults: '1',
  Addresses: [{
    Title: null, Address1: '8228 شارع تجريبي - حي تجريبي', Address2: 'الرياض 12643 - 2121',
    ObjLatLng: '1234567 46.6753 24.7136 13 0', BuildingNumber: '8228', Street: 'شارع تجريبي', District: 'حي تجريبي',
    City: 'الرياض', PostCode: '12643', AdditionalNumber: '2121', RegionName: 'منطقة الرياض', PolygonString: '',
  }],
  PostCode: null, success: true, statusdescription: 'SUCCESS', fullexception: null,
};

describe("Saudi Post's Fixed Search", () => {
  it('asks for the three numbers on the reviewed path, in UTF-8 JSON, without the key', () => {
    const url = splLookupUrl(numbers);
    expect(url.origin).toBe('https://apina.address.gov.sa');
    expect(url.pathname).toBe('/NationalAddress/v3.1/Address/address-fixed-params');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      buildingnumber: '8228', zipcode: '12643', additionalnumber: '2121', language: 'A', format: 'json', encode: 'utf8', page: '1',
    });
  });

  it('verifies only an exact match of all three numbers, with the address and its coordinates', () => {
    const out = readSplAnswer(sample, numbers);
    expect(out).toEqual({ status: 'verified', address: {
      ...numbers, street: 'شارع تجريبي', district: 'حي تجريبي', city: 'الرياض', region: 'منطقة الرياض', latitude: 24.7136, longitude: 46.6753,
    } });
    expect(readSplAnswer(sample, { ...numbers, additional_number: '2122' })).toEqual({ status: 'not_found' });
  });

  it('prefers Latitude and Longitude when sent, and reads keys whatever their case', () => {
    const item = { buildingnumber: '8228', postcode: '12643', additionalnumber: '2121', Latitude: '24.5', Longitude: '46.5', ObjLatLng: '1 1 1' };
    const out = readSplAnswer({ addresses: [item], success: true }, numbers);
    expect(out.status === 'verified' && [out.address.latitude, out.address.longitude]).toEqual([24.5, 46.5]);
  });

  it('reads no match as not found, and anything else as unreadable', () => {
    expect(readSplAnswer({ totalSearchResults: '0', Addresses: [], success: true }, numbers)).toEqual({ status: 'not_found' });
    expect(readSplAnswer({ success: false, statusdescription: 'No Records Found' }, numbers)).toEqual({ status: 'not_found' });
    expect(readSplAnswer({ success: false, statusdescription: 'Internal error' }, numbers)).toEqual({ status: 'failed', reason: 'unreadable' });
    expect(readSplAnswer({ Addresses: 'x' }, numbers)).toEqual({ status: 'failed', reason: 'unreadable' });
    expect(readSplAnswer({}, numbers)).toEqual({ status: 'failed', reason: 'unreadable' });
    expect(readSplAnswer(null, numbers)).toEqual({ status: 'failed', reason: 'unreadable' });
  });

  it('reads addresses whose numbers cannot be read as unreadable, and readable ones that differ as not found', () => {
    // Another shape (renamed fields): never "not found", which would be reused for a day.
    expect(readSplAnswer({ success: true, Addresses: [{ BuildingNo: '8228', ZipCode: '12643', AddNum: '2121' }] }, numbers))
      .toEqual({ status: 'failed', reason: 'unreadable' });
    expect(readSplAnswer({ success: true, Addresses: [{ BuildingNumber: '82', PostCode: '12643', AdditionalNumber: '2121' }] }, numbers))
      .toEqual({ status: 'failed', reason: 'unreadable' });
    expect(readSplAnswer({ success: true, Addresses: [{ BuildingNumber: '1111', PostCode: '22222', AdditionalNumber: '3333' }] }, numbers))
      .toEqual({ status: 'not_found' });
  });

  it('words its refusals', () => {
    expect([401, 403, 429, 500, 404].map(failureForStatus)).toEqual(['key_refused', 'limit_reached', 'busy', 'unavailable', 'unavailable']);
  });

  it('sends the key in the api_key header only, and fails closed on the network or a bad body', async () => {
    const seen: Array<{ url: string; headers: Record<string, string> }> = [];
    const ok = (async (url: URL, init: RequestInit) => {
      seen.push({ url: String(url), headers: init.headers as Record<string, string> });
      return new Response(JSON.stringify(sample), { status: 200 });
    }) as unknown as typeof fetch;
    expect((await splLookup(numbers, { apiKey: 'test-key', fetchImpl: ok })).status).toBe('verified');
    expect(seen[0].headers.api_key).toBe('test-key');
    expect(seen[0].url).not.toContain('test-key');
    const status = (code: number) => (async () => new Response('{}', { status: code })) as unknown as typeof fetch;
    expect(await splLookup(numbers, { apiKey: 'k', fetchImpl: status(403) })).toEqual({ status: 'failed', reason: 'limit_reached', httpStatus: 403 });
    const down = (async () => { throw new Error('offline'); }) as unknown as typeof fetch;
    expect(await splLookup(numbers, { apiKey: 'k', fetchImpl: down })).toEqual({ status: 'failed', reason: 'unavailable' });
    const html = (async () => new Response('<html>', { status: 200 })) as unknown as typeof fetch;
    expect(await splLookup(numbers, { apiKey: 'k', fetchImpl: html })).toEqual({ status: 'failed', reason: 'unreadable' });
  });
});
