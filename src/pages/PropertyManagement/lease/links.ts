/** Addresses of the property-management records a lease, tenant or owner page links to (A2: every name is a link). */
const base = '/property-management';
const q = (value: string) => encodeURIComponent(value);

export const leasingHref = () => `${base}/leasing`;
export const peopleHref = () => `${base}/people`;
export const propertiesHref = () => `${base}/properties`;
export const leaseHref = (lease: string) => `${base}/leasing?pm-leasing-x-record=${q(lease)}`;
export const unitHref = (unit: string) => `${base}/properties?unit=${q(unit)}`;
export type PersonRole = 'person' | 'tenant' | 'owner';
export const personHref = (party: string, role: PersonRole = 'person') =>
  `${base}/people?pm-people-x-record=${q(party)}${role === 'person' ? '' : `&pm-people-x-role=${role}`}`;
export const rentLeaseHref = (lease: string, receipt?: string) =>
  `${base}/rent?pm-rent-x-lease=${q(lease)}${receipt ? `&pm-rent-x-receipt=${q(receipt)}` : ''}`;
export const agreementHref = (agreement: string) => `${base}/agreements?pm-agreements-x-record=${q(agreement)}`;
/** Property Finance, opened on the owners' balances. */
export const ownerBalancesHref = () => `${base}/finance?pm-finance-view=owners`;
/** Change 7: the short form that starts a leasing request for a vacant unit (the unit page's button links here). */
export const leaseFromUnitHref = (unit: string) => `${base}/leasing?pm-leasing-x-from_unit=${q(unit)}`;
