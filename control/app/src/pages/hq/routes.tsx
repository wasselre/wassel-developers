// HQ hash routes and the in-app link. Hash routes need no server rewrites.
import type { ReactNode } from 'react';
import type { WebsiteRequestFilter } from '../../data/hq';

export type AccountTab = 'notifications' | 'claude';
export type DevTab = 'board' | 'map' | 'list' | 'sources' | 'screens' | 'connect';
export const DEV_TABS: DevTab[] = ['board', 'map', 'list', 'sources', 'screens', 'connect'];

export type HqRoute =
  | { name: 'turn' }
  | { name: 'products' }
  | { name: 'product'; id: string; tab?: string }
  | { name: 'dashboard' }
  | { name: 'goal'; id: string; tab?: string; line?: string }
  | { name: 'discussion'; id: string; message?: string }
  | { name: 'doc'; id: string; version?: string; section?: string }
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
  | { name: 'sales'; view?: 'brokers' | 'map' | 'visits' | 'followups'; focus?: string }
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
  | { name: 'account'; tab?: AccountTab };

const requestFilters: WebsiteRequestFilter[] = ['new', 'contacted', 'meeting_set', 'closed', 'spam', 'all'];

export function parseRoute(hash: string): HqRoute {
  const [path, query = ''] = hash.replace(/^#\/?/, '').split('?');
  const parts = path!.split('/').filter(Boolean).map((part) => decodeURIComponent(part));
  if (parts[0] === 'dev') {
    // Development tickets became goals.
    if (parts[2] === 'tickets') return { name: 'products' };
    const tab = DEV_TABS.find((value) => value === parts[2]);
    const ws = parts[1] && /^[a-z][a-z0-9_]{0,39}$/.test(parts[1]) ? parts[1] : undefined;
    return { name: 'dev', ws, tab };
  }
  const at = new URLSearchParams(query);
  // The development goals page became products (docs/hq/products.md); its old links still open something useful.
  if (parts[0] === 'goals') return parts[1] === 'mine' ? { name: 'turn' } : { name: 'products' };
  if (parts[0] === 'turn') return { name: 'turn' };
  if (parts[0] === 'products') return { name: 'products' };
  if (parts[0] === 'dashboard') return { name: 'dashboard' };
  if (parts[0] === 'product' && parts[1]) return { name: 'product', id: parts[1], tab: at.get('tab') ?? undefined };
  if (parts[0] === 'goal' && parts[1]) return { name: 'goal', id: parts[1], tab: at.get('tab') ?? undefined, line: at.get('line') ?? undefined };
  if (parts[0] === 'discussion' && parts[1]) return { name: 'discussion', id: parts[1], message: at.get('m') ?? undefined };
  if (parts[0] === 'doc' && parts[1]) return { name: 'doc', id: parts[1], version: at.get('v') ?? undefined, section: at.get('section') ?? undefined };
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
    if (view === 'visits' || view === 'followups') return { name: 'sales', view };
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
  if (parts[0] === 'account') return parts[1] === 'notifications' || parts[1] === 'claude' ? { name: 'account', tab: parts[1] } : { name: 'account' };
  return { name: 'clients' };
}

function asked(values: Record<string, string | undefined>): string {
  const query = new URLSearchParams(Object.entries(values).filter((entry): entry is [string, string] => Boolean(entry[1]))).toString();
  return query ? `?${query}` : '';
}

export function routeHref(route: HqRoute): string {
  if (route.name === 'dev') return `#/dev${route.ws ? `/${route.ws}${route.tab && route.tab !== 'board' ? `/${route.tab}` : ''}` : ''}`;
  if (route.name === 'product') return `#/product/${encodeURIComponent(route.id)}${asked({ tab: route.tab })}`;
  if (route.name === 'goal') return `#/goal/${encodeURIComponent(route.id)}${asked({ tab: route.tab, line: route.line })}`;
  if (route.name === 'discussion') return `#/discussion/${encodeURIComponent(route.id)}${asked({ m: route.message })}`;
  if (route.name === 'doc') return `#/doc/${encodeURIComponent(route.id)}${asked({ v: route.version, section: route.section })}`;
  if (route.name === 'account') return `#/account${route.tab ? `/${route.tab}` : ''}`;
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
  if (route.name === 'sales') return `#/sales${route.view === 'brokers' ? '?view=brokers' : route.view === 'visits' || route.view === 'followups' ? `?view=${route.view}` : route.view === 'map' ? `?view=map${route.focus ? `&focus=${route.focus}` : ''}` : ''}`;
  if (route.name === 'salesCompany') return `#/sales/${encodeURIComponent(route.id)}`;
  if (route.name === 'salesBroker') return `#/sales-broker/${encodeURIComponent(route.id)}`;
  if (route.name === 'ticket') return `#/tickets/${encodeURIComponent(route.id)}`;
  if (route.name === 'request') return `#/request/${encodeURIComponent(route.id)}${route.from ? `?from=${route.from}` : ''}`;
  if (route.name === 'requests') return `#/requests${route.status && route.status !== 'new' ? `?status=${route.status}` : ''}`;
  return `#/${route.name}`;
}

export type Navigate = (route: HqRoute) => void;

/** A link inside HQ that keeps the browser's own link behaviour (open in new tab) and routes in place otherwise. */
export function HqLink({ to, navigate, className, children, linkRef, current, label }: {
  to: HqRoute; navigate: Navigate; className?: string; children: ReactNode;
  linkRef?: (node: HTMLAnchorElement | null) => void;
  /** Marks the link as the page shown (a tab). */
  current?: boolean;
  /** Its full name for a screen reader, where the words shown are short. */
  label?: string;
}) {
  return (
    <a
      ref={linkRef}
      href={routeHref(to)}
      aria-current={current ? 'page' : undefined}
      aria-label={label}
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
