import { useEffect } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';
import { appSessionStorage } from '../isolation/storage';

// Where a page's Back button goes. In order:
//  1. an explicit return address passed by the opening link (`?returnTo=`, or
//     the older `state.backTo` / `state.nav.from` shapes still in open tabs);
//  2. the page the user was on before this one, from the per-tab page trail
//     that the router root records (a workspace section, a list, a chat, or
//     another record — e.g. Client → Follow-up → Back returns to the client);
//  3. the model's workspace home (e.g. Sales → Clients) when the user can open
//     it, else its raw list at /model/<name>.
// Many surfaces open records with a bare `/model/<name>/<id>` link; before the
// trail, record pages fell back to the raw model list, which is not where the
// user was.

export interface TrailEntry {
  /** One entry per page: a record and its tabs/sub-pages/?generic share a key. */
  key: string;
  /** The latest URL seen for that page, query included (filters, open tab). */
  url: string;
}

const STORAGE_KEY = 'navigation:page-trail';
const MAX_TRAIL = 30;
const PUBLIC_PREFIXES = ['/login', '/auth/', '/public/', '/share/', '/rate/', '/brokers/', '/v/', '/privacy'];

let trail: TrailEntry[] | null = null;

/** A record's own page (`/model/<name>/<id>`, `/new`, and sub-pages). The
 *  conversation split view is a workspace, not a record page. */
export function isRecordPagePath(pathname: string): boolean {
  const parts = pathname.split('/').filter(Boolean);
  return parts[0] === 'model' && parts.length >= 3 && parts[1] !== 'chats';
}

export function isTrackedPath(pathname: string): boolean {
  return !PUBLIC_PREFIXES.some((prefix) => pathname === prefix.replace(/\/$/, '') || pathname.startsWith(prefix));
}

export function pageKey(pathname: string): string {
  const parts = pathname.split('/').filter(Boolean);
  if (parts[0] === 'model' && parts[1] === 'chats') return '/model/chats';
  if (parts[0] === 'sales-workspace' && parts[1] === 'whatsapp') return '/sales-workspace/whatsapp';
  if (parts[0] === 'whatsapp-workspace' && parts[1] === 'inbox') return '/whatsapp-workspace/inbox';
  if (isRecordPagePath(pathname)) return `/model/${parts[1]}/${parts[2]}`;
  return `/${parts.join('/')}`;
}

function recordModel(key: string): string | null {
  const parts = key.split('/');
  return parts[1] === 'model' && parts.length === 4 && parts[2] !== 'chats' ? parts[2] ?? null : null;
}

/** The trail after visiting `pathname + search`. Pure; the caller persists it.
 *  - same page (tab, filter, ?generic): its URL is updated in place;
 *  - a page already in the trail (Back, or a link to it): later entries drop;
 *  - a history replace (redirects), prev/next to another record of the same
 *    model, or leaving a /new form: replaces the current entry, so Back never
 *    lands on a redirect, a sibling or a draft;
 *  - anything else is pushed. */
export function applyVisit(current: TrailEntry[], pathname: string, search = '', replace = false): TrailEntry[] {
  if (!isTrackedPath(pathname)) return current;
  const key = pageKey(pathname);
  const entry = { key, url: pathname + search };
  const next = [...current];
  const top = next[next.length - 1];
  if (top?.key === key) {
    next[next.length - 1] = entry;
    return next;
  }
  const earlier = next.map((e) => e.key).lastIndexOf(key);
  if (earlier >= 0) return [...next.slice(0, earlier), entry];
  const topModel = top ? recordModel(top.key) : null;
  if (top && (replace || (topModel && (top.key.endsWith('/new') || topModel === recordModel(key))))) {
    next[next.length - 1] = entry;
    return next;
  }
  next.push(entry);
  return next.slice(-MAX_TRAIL);
}

function isTrailEntry(value: unknown): value is TrailEntry {
  const e = value as TrailEntry | null;
  return !!e && typeof e.key === 'string' && isSafeReturnPath(e.url);
}

function loadTrail(): TrailEntry[] {
  if (trail) return trail;
  trail = [];
  try {
    const parsed: unknown = JSON.parse(appSessionStorage.getItem(STORAGE_KEY) ?? '[]');
    if (Array.isArray(parsed)) trail = parsed.filter(isTrailEntry).slice(-MAX_TRAIL);
  } catch {
    // Storage blocked or unreadable — start a fresh in-memory trail.
  }
  return trail;
}

export function recordVisit(pathname: string, search = '', replace = false): void {
  trail = applyVisit(loadTrail(), pathname, search, replace);
  try {
    appSessionStorage.setItem(STORAGE_KEY, JSON.stringify(trail));
  } catch {
    // Storage blocked (private mode / quota) — the in-memory trail still works.
  }
}

/** The page before `pathname` in the trail. Works during render too, before the
 *  router root has recorded this location. */
export function previousPageFor(pathname: string, search = '', replace = false): string | null {
  const t = applyVisit(loadTrail(), pathname, search, replace);
  return t[t.length - 2]?.url ?? null;
}

/** Only same-app paths: rejects `https://…`, `//host` and `/\host` redirects. */
export function isSafeReturnPath(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith('/') && !value.startsWith('//') && !value.startsWith('/\\');
}

/** The return address the opening link passed, in any of its shapes. */
export function readReturnAddress(search: string, state: unknown): string | null {
  const s = state as { backTo?: unknown; nav?: { from?: unknown } } | null;
  const candidates = [new URLSearchParams(search).get('returnTo'), s?.backTo, s?.nav?.from];
  return candidates.find(isSafeReturnPath) ?? null;
}

/** `path` with an explicit return address — the one way to write one. Only
 *  needed when Back should go somewhere other than the current page. */
export function withReturnTo(path: string, returnTo: string): string {
  const [base, query = ''] = path.split('?');
  const params = new URLSearchParams(query);
  params.set('returnTo', returnTo);
  return `${base}?${params}`;
}

/** Workspace sections that list each model's records, with the page access
 *  needed to open them. Models without one fall back to /model/<name>. */
export const MODEL_WORKSPACE_HOMES: Record<string, { path: string; pages: string[] }> = {
  clients: { path: '/sales-workspace/clients', pages: ['sales_workspace', 'sw_clients'] },
  followups: { path: '/sales-workspace/work-queue', pages: ['sales_workspace', 'sw_work_queue'] },
  appointments: { path: '/sales-workspace/work-queue', pages: ['sales_workspace', 'sw_work_queue'] },
  phone_calls: { path: '/sales-workspace/dashboard', pages: ['sales_workspace', 'sw_dashboard'] },
  all_projects: { path: '/projects-inventory/projects', pages: ['projects_inventory', 'pi_portfolio'] },
  units: { path: '/projects-inventory/units', pages: ['projects_inventory', 'pi_portfolio'] },
};

export function modelHomePath(modelName: string | undefined, canAccessPage: (pageId: string) => boolean): string {
  if (!modelName) return '/';
  const home = MODEL_WORKSPACE_HOMES[modelName];
  return home && home.pages.every(canAccessPage) ? home.path : `/model/${modelName}`;
}

/** Mount once inside the router: records each page the user visits. */
export function useTrackPageTrail(): void {
  const { pathname, search } = useLocation();
  const replace = useNavigationType() === 'REPLACE';
  useEffect(() => {
    recordVisit(pathname, search, replace);
  }, [pathname, search, replace]);
}

/** Test hook: forget the in-memory trail. */
export function resetPageTrailForTests(): void {
  trail = null;
}
