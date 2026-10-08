import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { appSessionStorage } from '../isolation/storage';

// Where a record page's Back button returns when the link that opened it did
// not say (no ?returnTo= / state.backTo / state.nav.from). Many workspace
// surfaces open records with a bare `/model/<name>/<id>` link; without this the
// page fell back to its raw model list (e.g. /model/clients), which is not where
// the user was. The router root records the last page the user was actually on
// that is not itself a record page — a workspace section, a list, a chat — and
// record pages return there instead. Explicit origins still win.

const STORAGE_KEY = 'navigation:return-origin';
const PUBLIC_PREFIXES = ['/login', '/auth/', '/public/', '/share/', '/rate/', '/brokers/', '/v/', '/careers/'];

let current: string | null = null;

/** A record's own page (`/model/<name>/<id>`, `/new`, and sub-pages). The
 *  conversation split view is a workspace, not a record page, so it counts as
 *  a place to return to. */
export function isRecordPagePath(pathname: string): boolean {
  const parts = pathname.split('/').filter(Boolean);
  return parts[0] === 'model' && parts.length >= 3 && parts[1] !== 'chats';
}

export function isReturnOriginPath(pathname: string): boolean {
  if (isRecordPagePath(pathname)) return false;
  return !PUBLIC_PREFIXES.some((prefix) => pathname === prefix.replace(/\/$/, '') || pathname.startsWith(prefix));
}

export function rememberReturnOrigin(pathname: string, search = ''): void {
  if (!isReturnOriginPath(pathname)) return;
  current = pathname + search;
  try {
    appSessionStorage.setItem(STORAGE_KEY, current);
  } catch {
    // Storage blocked (private mode / quota) — the in-memory value still works.
  }
}

export function getReturnOrigin(): string | null {
  if (current) return current;
  try {
    const stored = appSessionStorage.getItem(STORAGE_KEY);
    const pathname = stored?.split('?')[0] ?? '';
    if (stored && stored.startsWith('/') && isReturnOriginPath(pathname)) current = stored;
  } catch {
    // Storage blocked — fall through to the caller's default.
  }
  return current;
}

/** Default list for client pages: the Sales workspace Clients view when the
 *  user can open it, else the raw clients list (which every client viewer can). */
export function clientsHomePath(canOpenSalesClients: boolean): string {
  return canOpenSalesClients ? '/sales-workspace/clients' : '/model/clients';
}

/** The explicit origin if given, else the last workspace/list page, else `fallback`. */
export function resolveReturnTarget(explicit: string | null | undefined, fallback: string): string {
  return explicit || getReturnOrigin() || fallback;
}

/** Mount once inside the router: records each non-record page the user visits. */
export function useTrackReturnOrigin(): void {
  const { pathname, search } = useLocation();
  useEffect(() => {
    rememberReturnOrigin(pathname, search);
  }, [pathname, search]);
}

/** Test hook: forget the in-memory origin. */
export function resetReturnOriginForTests(): void {
  current = null;
}
