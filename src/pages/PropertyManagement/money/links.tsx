/** Daily money (docs/pm-daily-money.md): where each name and record on the money pages opens. */
import type {ReactNode} from 'react';
import {Link,useLocation} from 'react-router-dom';
import './money.css';
const q=(value:string)=>encodeURIComponent(value);
export const leaseRentHref=(lease:string)=>`/property-management/rent?pm-rent-x-lease=${q(lease)}`;
/** Collections on one status tab (change 8): late, week, partial, promise, pending, paid. */
export const rentStatusHref=(status:string)=>`/property-management/rent?pm-rent-x-status=${q(status)}`;
export const tenantHref=(party:string)=>`/property-management/people?pm-people-x-record=${q(party)}&pm-people-x-role=tenant`;
export const ownerHref=(party:string)=>`/property-management/people?pm-people-x-record=${q(party)}&pm-people-x-role=owner`;
export const unitHref=(unit:string)=>`/property-management/properties?unit=${q(unit)}`;
/** The building's own page (pm-buildings). */
export const buildingHref=(building:string)=>`/property-management/properties?building=${q(building)}`;
export const settlementHref=(settlement:string)=>`/property-management/finance?pm-finance-view=settlements&pm-finance-x-record=${q(settlement)}`;
export const settlementsHref='/property-management/finance?pm-finance-view=settlements';
/**
 * A name that opens its record; plain text when there is no record to open. It carries where it was opened from, so
 * the record's Close returns here (the shared back-navigation contract, `useReturnFrom` in repairs/links).
 */
export function PmLink({to,children}:{to:string|null|undefined;children:ReactNode}){const location=useLocation();return to?<Link className="pm-money__link" to={to} state={{from:location.pathname+location.search}}>{children}</Link>:<span>{children}</span>;}
