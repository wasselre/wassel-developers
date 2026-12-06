/** Every name on the repair, contractor and statement pages is a link to its own page (change 12–14, P1.5). */
import type { ReactNode } from 'react';
import { useInRouterContext, useNavigate } from 'react-router-dom';
import { navigateOnClick } from '@/components/ui/standard/frameLinks';
import './repairs.css';

const PM = '/property-management';
export const pmLinks = {
  maintenance: () => `${PM}/maintenance`,
  repair: (id: string) => `${PM}/maintenance?pm-maintenance-x-record=${encodeURIComponent(id)}`,
  unit: (id: string) => `${PM}/properties?unit=${encodeURIComponent(id)}`,
  building: (id: string) => `${PM}/properties?pm-units-x-building=${encodeURIComponent(id)}`,
  people: () => `${PM}/people`,
  person: (id: string) => `${PM}/people?pm-people-x-record=${encodeURIComponent(id)}`,
  contractors: () => `${PM}/people?pm-people-view=contractor`,
  /** The contractor's page (jobs, amounts, documents), opened inside Maintenance until People has its Contractors view. */
  contractor: (id: string) => `${PM}/maintenance?pm-maintenance-x-contractor=${encodeURIComponent(id)}`,
  finance: () => `${PM}/finance`,
};

function RouterLink({ href, children }: { href: string; children: ReactNode }) {
  const navigate = useNavigate();
  return <a className="pm-repairs__link" href={href} onClick={navigateOnClick(href, (to) => navigate(to))}>{children}</a>;
}

/** A name as a link; with no id it stays plain text (the reader cannot open it). */
export function PmLink({ href, children }: { href?: string | null; children: ReactNode }) {
  const routed = useInRouterContext();
  if (!href) return <>{children}</>;
  return routed ? <RouterLink href={href}>{children}</RouterLink> : <a className="pm-repairs__link" href={href}>{children}</a>;
}
