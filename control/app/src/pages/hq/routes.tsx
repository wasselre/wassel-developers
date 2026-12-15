// HQ hash routes and the in-app link. Hash routes need no server rewrites.
import type { ReactNode } from 'react';
import type { WebsiteRequestFilter } from '../../data/hq';

export type DevTab = 'board' | 'map' | 'list' | 'sources' | 'screens' | 'tickets' | 'connect';
export const DEV_TABS: DevTab[] = ['board', 'map', 'list', 'sources', 'screens', 'tickets', 'connect'];

export type GoalsTab = 'all' | 'mine' | 'week' | 'asks' | 'finished';
export const GOALS_TABS: GoalsTab[] = ['all', 'mine', 'week', 'asks', 'finished'];

export type HqRoute =
  | { name: 'goals'; tab?: GoalsTab }
  | { name: 'goal'; id: string }
  | { name: 'dev'; ws?: string; tab?: DevTab }
  | { name: 'devProcess'; id: string }
  | { name: 'devFlow'; id: string; station?: string }
  | { name: 'devOverview' }
  | { name: 'devSource'; id: string }
  | { name: 'devTicket'; id: string; ws?: string; targets?: string }
  | { name: 'jobs' }
  | { name: 'job'; id: string }
  | { name: 'applications'; id: string; applicationId?: string }
  | { name: 'clients' }
  | { name: 'sales'; view?: 'brokers' | 'map' | 'visits'; focus?: string }
  | { name: 'salesCompany'; id: string }
  | { name: 'salesBroker'; id: string }
  | { name: 'client'; slug: string }
  | { name: 'tickets' }
  | { name: 'ticket'; id: string }
  | { name: 'requests'; status?: WebsiteRequestFilter }
  | { name: 'request'; id: string; from?: WebsiteRequestFilter }
  | { name: 'prices' }
  | { name: 'audit' }
  | { name: 'fleet' }
  | { name: 'users' }
  | { name: 'account' };

const requestFilters: WebsiteRequestFilter[] = ['new', 'contacted', 'meeting_set', 'closed', 'spam', 'all'];

export function parseRoute(hash: string): HqRoute {
  const [path, query = ''] = hash.replace(/^#\/?/, '').split('?');
  const parts = path!.split('/').filter(Boolean).map((part) => decodeURIComponent(part));
  if (parts[0] === 'dev') {
    const tab = DEV_TABS.find((value) => value === parts[2]);
    const ws = parts[1] && /^[a-z][a-z0-9_]{0,39}$/.test(parts[1]) ? parts[1] : undefined;
    return { name: 'dev', ws, tab };
  }
  if (parts[0] === 'goals') {
    const tab = GOALS_TABS.find((value) => value === parts[1]);
    return tab && tab !== 'all' ? { name: 'goals', tab } : { name: 'goals' };
  }
  if (parts[0] === 'goal' && parts[1]) return { name: 'goal', id: parts[1] };
  if (parts[0] === 'dev-overview') return { name: 'devOverview' };
  if (parts[0] === 'dev-process' && parts[1]) return { name: 'devProcess', id: parts[1] };
  if (parts[0] === 'dev-flow' && parts[1]) {
    const station = new URLSearchParams(query).get('station');
    return station ? { name: 'devFlow', id: parts[1], station } : { name: 'devFlow', id: parts[1] };
  }
  if (parts[0] === 'dev-source' && parts[1]) return { name: 'devSource', id: parts[1] };
  if (parts[0] === 'dev-ticket' && parts[1]) {
    const params = new URLSearchParams(query);
    return { name: 'devTicket', id: parts[1], ws: params.get('ws') ?? undefined, targets: params.get('targets') ?? undefined };
  }
  if (parts[0] === 'jobs' && parts[1]) return { name: 'job', id: parts[1] };
  if (parts[0] === 'jobs') return { name: 'jobs' };
  if (parts[0] === 'applications' && parts[1]) return { name: 'applications', id: parts[1], applicationId: parts[2] };
  if (parts[0] === 'clients' && parts[1]) return { name: 'client', slug: parts[1] };
  if (parts[0] === 'sales' && parts[1]) return { name: 'salesCompany', id: parts[1] };
  if (parts[0] === 'sales') {
    const params = new URLSearchParams(query), view = params.get('view'), focus = params.get('focus');
    if (view === 'brokers') return { name: 'sales', view: 'brokers' };
    if (view === 'visits') return { name: 'sales', view: 'visits' };
    if (view === 'map') return focus && /^[0-9a-f-]{36}$/i.test(focus) ? { name: 'sales', view: 'map', focus } : { name: 'sales', view: 'map' };
    return { name: 'sales' };
  }
  if (parts[0] === 'sales-broker' && parts[1]) return { name: 'salesBroker', id: parts[1] };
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
  if (parts[0] === 'users') return { name: 'users' };
  if (parts[0] === 'account') return { name: 'account' };
  return { name: 'clients' };
}

export function routeHref(route: HqRoute): string {
  if (route.name === 'dev') return `#/dev${route.ws ? `/${route.ws}${route.tab && route.tab !== 'board' ? `/${route.tab}` : ''}` : ''}`;
  if (route.name === 'goals') return `#/goals${route.tab && route.tab !== 'all' ? `/${route.tab}` : ''}`;
  if (route.name === 'goal') return `#/goal/${encodeURIComponent(route.id)}`;
  if (route.name === 'devOverview') return '#/dev-overview';
  if (route.name === 'devProcess') return `#/dev-process/${encodeURIComponent(route.id)}`;
  if (route.name === 'devFlow') return `#/dev-flow/${encodeURIComponent(route.id)}${route.station ? `?station=${encodeURIComponent(route.station)}` : ''}`;
  if (route.name === 'devSource') return `#/dev-source/${encodeURIComponent(route.id)}`;
  if (route.name === 'devTicket') {
    const params = new URLSearchParams();
    if (route.ws) params.set('ws', route.ws);
    if (route.targets) params.set('targets', route.targets);
    const query = params.toString();
    return `#/dev-ticket/${encodeURIComponent(route.id)}${query ? `?${query}` : ''}`;
  }
  if (route.name === 'job') return `#/jobs/${encodeURIComponent(route.id)}`;
  if (route.name === 'applications') return `#/applications/${encodeURIComponent(route.id)}${route.applicationId ? '/' + encodeURIComponent(route.applicationId) : ''}`;
  if (route.name === 'client') return `#/clients/${encodeURIComponent(route.slug)}`;
  if (route.name === 'sales') return `#/sales${route.view === 'brokers' ? '?view=brokers' : route.view === 'visits' ? '?view=visits' : route.view === 'map' ? `?view=map${route.focus ? `&focus=${route.focus}` : ''}` : ''}`;
  if (route.name === 'salesCompany') return `#/sales/${encodeURIComponent(route.id)}`;
  if (route.name === 'salesBroker') return `#/sales-broker/${encodeURIComponent(route.id)}`;
  if (route.name === 'ticket') return `#/tickets/${encodeURIComponent(route.id)}`;
  if (route.name === 'request') return `#/request/${encodeURIComponent(route.id)}${route.from ? `?from=${route.from}` : ''}`;
  if (route.name === 'requests') return `#/requests${route.status && route.status !== 'new' ? `?status=${route.status}` : ''}`;
  return `#/${route.name}`;
}

export type Navigate = (route: HqRoute) => void;

/** A link inside HQ that keeps the browser's own link behaviour (open in new tab) and routes in place otherwise. */
export function HqLink({ to, navigate, className, children, linkRef, current }: {
  to: HqRoute; navigate: Navigate; className?: string; children: ReactNode;
  linkRef?: (node: HTMLAnchorElement | null) => void;
  /** Marks the link as the page shown (a tab). */
  current?: boolean;
}) {
  return (
    <a
      ref={linkRef}
      href={routeHref(to)}
      aria-current={current ? 'page' : undefined}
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
