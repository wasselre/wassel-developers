/** Every name on the repair, contractor and statement pages is a link to its own page (change 12–14, P1.5). */
import type { ReactNode } from 'react';
import { useInRouterContext, useLocation, useNavigate } from 'react-router-dom';
import { navigateOnClick } from '@/components/ui/standard/frameLinks';
import { openKeepingPlace } from '@/components/ui/standard/useBackWithState';
import './repairs.css';

const PM = '/property-management';
export const pmLinks = {
  maintenance: () => `${PM}/maintenance`,
  repair: (id: string) => `${PM}/maintenance?pm-maintenance-x-record=${encodeURIComponent(id)}`,
  unit: (id: string) => `${PM}/properties?unit=${encodeURIComponent(id)}`,
  building: (id: string) => `${PM}/properties?building=${encodeURIComponent(id)}`,
  people: () => `${PM}/people`,
  person: (id: string) => `${PM}/people?pm-people-x-record=${encodeURIComponent(id)}`,
  contractors: () => `${PM}/people?pm-people-view=contractor`,
  /** The contractor's page (jobs, amounts, documents), opened inside Maintenance until People has its Contractors view. */
  contractor: (id: string) => `${PM}/maintenance?pm-maintenance-x-contractor=${encodeURIComponent(id)}`,
  finance: () => `${PM}/finance`,
};

function RouterLink({ href, children }: { href: string; children: ReactNode }) {
  const navigate = useNavigate();
  const location = useLocation();
  const from = location.pathname + location.search;
  // The page left keeps its place (F5) and the page opened gets this one as its return address.
  return <a className="pm-repairs__link" href={href} onClick={navigateOnClick(href, (to) => openKeepingPlace(to, (next) => navigate(next, { state: { from } })))}><bdi>{children}</bdi></a>;
}

/** A name as a link; with no id, or when the reader cannot open that page, it stays plain text. */
export function PmLink({ href, allowed = true, children }: { href?: string | null; allowed?: boolean; children: ReactNode }) {
  const routed = useInRouterContext();
  if (!href || !allowed) return <bdi>{children}</bdi>;
  return routed ? <RouterLink href={href}>{children}</RouterLink> : <a className="pm-repairs__link" href={href}><bdi>{children}</bdi></a>;
}
