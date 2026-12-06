/** Every name on the repair, contractor and statement pages is a link to its own page (change 12–14, P1.5). */
import type { ReactNode } from 'react';
import { useInRouterContext, useLocation, useNavigate } from 'react-router-dom';
import { navigateOnClick } from '@/components/ui/standard/frameLinks';
import { openKeepingPlace } from '@/components/ui/standard/useBackWithState';
import { withReturnTo } from '@/lib/navigation/returnOrigin';
import './repairs.css';

const PM = '/property-management';
export const pmLinks = {
  maintenance: () => `${PM}/maintenance`,
  repair: (id: string) => `${PM}/maintenance?pm-maintenance-x-record=${encodeURIComponent(id)}`,
  unit: (id: string) => `${PM}/properties?unit=${encodeURIComponent(id)}`,
  building: (id: string) => `${PM}/properties?building=${encodeURIComponent(id)}`,
  /** For someone who can open Properties but not the building page: the units list filtered to that building. */
  buildingUnits: (id: string) => `${PM}/properties?pm-units-x-building=${encodeURIComponent(id)}`,
  people: () => `${PM}/people`,
  person: (id: string) => `${PM}/people?pm-people-x-record=${encodeURIComponent(id)}`,
  contractors: () => `${PM}/people?pm-people-view=contractor`,
  /** The contractor's page (jobs, amounts, documents), opened inside Maintenance until People has its Contractors view. */
  contractor: (id: string) => `${PM}/maintenance?pm-maintenance-x-contractor=${encodeURIComponent(id)}`,
  finance: () => `${PM}/finance`,
  /** A supplier bill's record in Property finance. */
  bill: (id: string) => `${PM}/finance?pm-finance-view=bills&pm-finance-x-record=${encodeURIComponent(id)}`,
};

function RouterLink({ href, children }: { href: string; children: ReactNode }) {
  const navigate = useNavigate();
  const location = useLocation();
  const from = location.pathname + location.search;
  // The page left keeps its place (F5) and the page opened gets this one as its return address.
  // The href also carries ?returnTo=, so a link opened in a new tab still knows its way back.
  const target = withReturnTo(href, from);
  return <a className="pm-repairs__link" href={target} onClick={navigateOnClick(target, (to) => openKeepingPlace(to, (next) => navigate(next, { state: { from } })))}><bdi>{children}</bdi></a>;
}

/**
 * Back-navigation contract: a record opened from a link on another record returns there on Close.
 * Returns null when the page was not opened that way, so the caller keeps its own Close.
 */
export function useReturnFrom(): (() => void) | null {
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: unknown } | null)?.from;
  if (typeof from !== 'string' || !from) return null;
  return () => {
    if (location.key !== 'default') navigate(-1);
    else navigate(from);
  };
}

/** A name as a link; with no id, or when the reader cannot open that page, it stays plain text. */
export function PmLink({ href, allowed = true, children }: { href?: string | null; allowed?: boolean; children: ReactNode }) {
  const routed = useInRouterContext();
  if (!href || !allowed) return <bdi>{children}</bdi>;
  return routed ? <RouterLink href={href}>{children}</RouterLink> : <a className="pm-repairs__link" href={href}><bdi>{children}</bdi></a>;
}
