// HQ hash routes and the in-app link. Hash routes need no server rewrites.
import type { ReactNode } from 'react';
import type { WebsiteRequestFilter } from '../../data/hq';

export type HqRoute =
  | { name: 'jobs' }
  | { name: 'job'; id: string }
  | { name: 'applications'; id: string; applicationId?: string }
  | { name: 'clients' }
  | { name: 'client'; slug: string }
  | { name: 'tickets' }
  | { name: 'ticket'; id: string }
  | { name: 'requests'; status?: WebsiteRequestFilter }
  | { name: 'request'; id: string; from?: WebsiteRequestFilter }
  | { name: 'prices' }
  | { name: 'audit' }
  | { name: 'fleet' };

const requestFilters: WebsiteRequestFilter[] = ['new', 'contacted', 'meeting_set', 'closed', 'spam', 'all'];

export function parseRoute(hash: string): HqRoute {
  const [path, query = ''] = hash.replace(/^#\/?/, '').split('?');
  const parts = path!.split('/').filter(Boolean).map((part) => decodeURIComponent(part));
  if (parts[0] === 'jobs' && parts[1]) return { name: 'job', id: parts[1] };
  if (parts[0] === 'jobs') return { name: 'jobs' };
  if (parts[0] === 'applications' && parts[1]) return { name: 'applications', id: parts[1], applicationId: parts[2] };
  if (parts[0] === 'clients' && parts[1]) return { name: 'client', slug: parts[1] };
  if (parts[0] === 'tickets' && parts[1]) return { name: 'ticket', id: parts[1] };
  if (parts[0] === 'tickets') return { name: 'tickets' };
  if (parts[0] === 'request' && parts[1]) {
    const value = new URLSearchParams(query).get('from') as WebsiteRequestFilter;
    return { name: 'request', id: parts[1], from: requestFilters.includes(value) ? value : undefined };
  }
  if (parts[0] === 'requests') {
    const value = new URLSearchParams(query).get('status') as WebsiteRequestFilter;
    return { name: 'requests', status: requestFilters.includes(value) ? value : undefined };
  }
  if (parts[0] === 'prices') return { name: 'prices' };
  if (parts[0] === 'audit') return { name: 'audit' };
  if (parts[0] === 'fleet') return { name: 'fleet' };
  return { name: 'clients' };
}

export function routeHref(route: HqRoute): string {
  if (route.name === 'job') return `#/jobs/${encodeURIComponent(route.id)}`;
  if (route.name === 'applications') return `#/applications/${encodeURIComponent(route.id)}${route.applicationId ? '/' + encodeURIComponent(route.applicationId) : ''}`;
  if (route.name === 'client') return `#/clients/${encodeURIComponent(route.slug)}`;
  if (route.name === 'ticket') return `#/tickets/${encodeURIComponent(route.id)}`;
  if (route.name === 'request') return `#/request/${encodeURIComponent(route.id)}${route.from ? `?from=${route.from}` : ''}`;
  if (route.name === 'requests') return `#/requests${route.status && route.status !== 'new' ? `?status=${route.status}` : ''}`;
  return `#/${route.name}`;
}

export type Navigate = (route: HqRoute) => void;

/** A link inside HQ that keeps the browser's own link behaviour (open in new tab) and routes in place otherwise. */
export function HqLink({ to, navigate, className, children, linkRef }: {
  to: HqRoute; navigate: Navigate; className?: string; children: ReactNode;
  linkRef?: (node: HTMLAnchorElement | null) => void;
}) {
  return (
    <a
      ref={linkRef}
      href={routeHref(to)}
      className={className}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
        event.preventDefault();
        navigate(to);
      }}
    >
      {children}
    </a>
  );
}
