/**
 * Saudi Post's National Address API, one call: "Fixed Search" (address-fixed-params) for the three numbers, which
 * returns the full address. SPL's "Verify" call answers only true or false, so it is not used.
 *
 * Built to SPL's published OpenAPI export and its Fixed Search page (read 6 Dec 2026), against a stand-in in tests;
 * not observed live. Assumptions are marked ASSUMED. The key goes in the `api_key` header, never in the URL.
 */
import { nationalAddressCapability, type NationalAddressCapability } from '../../../src/lib/isolation/nationalAddress.js';
import type { NationalAddressNumbers, VerifiedAddress } from '../../../src/lib/nationalAddress/numbers.js';
import type { NationalAddressFailure } from '../../../src/lib/nationalAddress/refusals.js';

export type SplFailure = NationalAddressFailure;
export type SplOutcome =
  | { status: 'verified'; address: VerifiedAddress }
  | { status: 'not_found' }
  | { status: 'failed'; reason: SplFailure; httpStatus?: number };

export function splLookupUrl(n: NationalAddressNumbers, language: 'A' | 'E' = 'A', config: NationalAddressCapability = nationalAddressCapability): URL {
  const url = new URL(config.lookupPath, config.apiOrigin);
  url.searchParams.set('buildingnumber', n.building_number);
  url.searchParams.set('zipcode', n.postal_code);
  url.searchParams.set('additionalnumber', n.additional_number);
  url.searchParams.set('language', language);
  url.searchParams.set('format', 'json');
  // Without it SPL answers in windows-1256 (its documentation).
  url.searchParams.set('encode', 'utf8');
  url.searchParams.set('page', '1');
  return url;
}

/** A field read case-insensitively: SPL's samples mix `Addresses`, `success` and `statusdescription` (ASSUMED stable). */
function field(source: unknown, name: string): unknown {
  if (!source || typeof source !== 'object') return undefined;
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(source as Record<string, unknown>)) if (key.toLowerCase() === lower) return value;
  return undefined;
}

function text(value: unknown, max = 200): string | null {
  if (value === null || value === undefined) return null;
  const s = String(value).replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, max) : null;
}

function digits(value: unknown): string {
  return value === null || value === undefined ? '' : String(value).replace(/\D/g, '');
}

function coordinate(value: unknown, limit: number): number | null {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
  return Number.isFinite(n) && Math.abs(n) <= limit && n !== 0 ? n : null;
}

/** Latitude and Longitude when SPL sends them; otherwise ObjLatLng, "[ObjectId] [Longitude] [Latitude] ..." (its docs). */
function coordinates(item: unknown): { latitude: number | null; longitude: number | null } {
  const latitude = coordinate(field(item, 'Latitude'), 90);
  const longitude = coordinate(field(item, 'Longitude'), 180);
  if (latitude !== null && longitude !== null) return { latitude, longitude };
  const parts = String(field(item, 'ObjLatLng') ?? '').trim().split(/\s+/);
  const lon = coordinate(parts[1], 180);
  const lat = coordinate(parts[2], 90);
  return lat !== null && lon !== null ? { latitude: lat, longitude: lon } : { latitude: null, longitude: null };
}

/** ASSUMED: SPL's wording when nothing matches; its documentation does not show the "no match" answer. */
const NOT_FOUND_WORDS = /no\s+(record|result|address|data)|not\s+found|لا\s+(توجد|يوجد)|غير\s+موجود/i;

/** Reads SPL's answer. Only an address whose three numbers are exactly the ones asked for counts as verified. */
export function readSplAnswer(body: unknown, n: NationalAddressNumbers): SplOutcome {
  if (!body || typeof body !== 'object') return { status: 'failed', reason: 'unreadable' };
  const success = field(body, 'success');
  const addresses = field(body, 'Addresses');
  if (success === false) {
    return NOT_FOUND_WORDS.test(String(field(body, 'statusdescription') ?? '')) ? { status: 'not_found' } : { status: 'failed', reason: 'unreadable' };
  }
  if (addresses !== undefined && addresses !== null && !Array.isArray(addresses)) return { status: 'failed', reason: 'unreadable' };
  const list = Array.isArray(addresses) ? addresses : [];
  // An address counts only when its three numbers can be read. A list of addresses none of which can be read means
  // the answer's shape is not the documented one: that is unreadable, never "not found" (which would be reused).
  const readable = list.filter((item) => digits(field(item, 'BuildingNumber')).length === 4
    && digits(field(item, 'PostCode')).length === 5 && digits(field(item, 'AdditionalNumber')).length === 4);
  if (list.length && !readable.length) return { status: 'failed', reason: 'unreadable' };
  // ASSUMED: no match is zero results or an empty or missing list.
  const match = readable.find((item) => digits(field(item, 'BuildingNumber')) === n.building_number
    && digits(field(item, 'PostCode')) === n.postal_code
    && digits(field(item, 'AdditionalNumber')) === n.additional_number);
  if (!match) {
    if (success !== true && !list.length && field(body, 'totalSearchResults') === undefined) return { status: 'failed', reason: 'unreadable' };
    return { status: 'not_found' };
  }
  return {
    status: 'verified',
    address: {
      ...n,
      street: text(field(match, 'Street')),
      district: text(field(match, 'District')),
      city: text(field(match, 'City')),
      region: text(field(match, 'RegionName')),
      ...coordinates(match),
    },
  };
}

/** SPL's documented refusals: 401 a wrong key, 403 the plan's call limit; 429 ASSUMED for its per-second limit. */
export function failureForStatus(status: number): SplFailure {
  if (status === 401) return 'key_refused';
  if (status === 403) return 'limit_reached';
  if (status === 429) return 'busy';
  return 'unavailable';
}

export async function splLookup(n: NationalAddressNumbers, options: {
  apiKey: string;
  fetchImpl?: typeof fetch;
  language?: 'A' | 'E';
  timeoutMs?: number;
  config?: NationalAddressCapability;
}): Promise<SplOutcome> {
  const url = splLookupUrl(n, options.language ?? 'A', options.config);
  let res: Response;
  try {
    res = await (options.fetchImpl ?? fetch)(url, {
      method: 'GET',
      headers: { api_key: options.apiKey, Accept: 'application/json' },
      signal: AbortSignal.timeout(options.timeoutMs ?? 10_000),
    });
  } catch {
    return { status: 'failed', reason: 'unavailable' };
  }
  if (!res.ok) return { status: 'failed', reason: failureForStatus(res.status), httpStatus: res.status };
  let body: unknown;
  try {
    body = JSON.parse(await res.text());
  } catch {
    return { status: 'failed', reason: 'unreadable' };
  }
  return readSplAnswer(body, n);
}
