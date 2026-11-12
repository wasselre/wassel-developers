/**
 * Where the person is, for the app shell (SPEC F2, F3): the breadcrumb on a computer and the back control's name on
 * a phone.
 *
 * Routes on the standard frame draw their own page title (one `h1`, B2.4), so the shell shows a breadcrumb there
 * instead of a second title. Every other route keeps its title in the bar until its screen moves to the standard.
 *
 * The workspace bars (WorkspaceFrame) tell the shell their section names as they draw, so the names come from the
 * workspace's own list and the shell imports none of the workspace screens.
 */
import { useSyncExternalStore } from 'react';
import { FINANCE_HEADER } from '@/lib/finance/navigation';
import { HR_HEADER } from '@/lib/hr/navigation';
import { LEGAL_HEADER } from '@/lib/legal/navigation';

export type ShellLanguage = 'ar' | 'en';

export interface ShellCrumb {
  label: string;
  /** Leave out for the current page. */
  href?: string;
}

interface Named { route: string; ar: string; en: string }

/** The workspaces on the standard frame; each section bar is the shared WorkspaceFrame. */
export const FRAMED_WORKSPACES: Named[] = [
  { route: '/sales-workspace', ar: 'المبيعات', en: 'Sales' },
  { route: '/property-management', ar: 'إدارة الأملاك', en: 'Property management' },
  { route: HR_HEADER.route, ar: HR_HEADER.ar, en: HR_HEADER.en },
  { route: LEGAL_HEADER.route, ar: LEGAL_HEADER.ar, en: LEGAL_HEADER.en },
  { route: FINANCE_HEADER.route, ar: FINANCE_HEADER.ar, en: FINANCE_HEADER.en },
];

/** Projects & Inventory draws its own title and workspace frame (InventoryHome); the shell names it (UI-SI-15). */
export const PROJECTS_INVENTORY: Named = { route: '/projects-inventory', ar: 'المشاريع والمخزون', en: 'Projects & Inventory' };

const CLIENTS_LIST = '/sales-workspace/clients';
const CLIENTS_WORDS = { ar: 'العملاء', en: 'Clients' } as const;
const SALES = FRAMED_WORKSPACES[0]!;

function under(path: string, route: string) {
  return path === route || path.startsWith(`${route}/`);
}

function clean(path: string) {
  return (path.split(/[?#]/)[0] || '/').replace(/(.)\/+$/, '$1');
}

/** The client record page (ClientDetailPage) and the new-client form (ManualClientPage), both on the standard. */
export function clientPageKind(path: string): 'record' | 'new' | null {
  const parts = clean(path).split('/').filter(Boolean);
  if (parts[0] !== 'model' || parts[1] !== 'clients' || parts.length !== 3) return null;
  return parts[2] === 'new' ? 'new' : 'record';
}

// ---- The section names the workspace bars register ------------------------------------------------------------

interface Registered { labels: Record<string, string>; language: ShellLanguage | null }

let registered: Registered = { labels: {}, language: null };
const listeners = new Set<() => void>();

/**
 * Called by a workspace bar with its sections' links and names. Names are remembered for the visit, so a record page
 * opened from a section can name the section it goes back to.
 */
export function registerSectionNames(language: ShellLanguage, names: Record<string, string>) {
  const base = registered.language === language ? registered.labels : {};
  const changed = registered.language !== language || Object.entries(names).some(([href, label]) => base[href] !== label);
  if (!changed) return;
  registered = { labels: { ...base, ...names }, language };
  listeners.forEach((listener) => listener());
}

/** For tests: forget every registered name. */
export function resetSectionNames() {
  registered = { labels: {}, language: null };
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useSectionNames(language: ShellLanguage): Record<string, string> {
  const snapshot = useSyncExternalStore(subscribe, () => registered, () => registered);
  return snapshot.language === language ? snapshot.labels : {};
}

// ---- The trail ------------------------------------------------------------------------------------------------

export interface ShellPlace {
  /** The breadcrumb; the last crumb without a link is the current page. */
  trail: ShellCrumb[];
  /** The page draws its own `h1`; the bar shows no title (B2.4). */
  framed: true;
  /** The phone bar's short name for where the person is (the workspace). */
  name: string;
  /** A record or form page: the phone bar carries back instead of the menu (F3). */
  record: boolean;
}

/**
 * The shell's breadcrumb for a route on the standard frame, or null for a route that still shows its title in the
 * bar. `names` are the registered section names (useSectionNames).
 */
export function shellPlace(path: string, language: ShellLanguage, names: Record<string, string> = {}): ShellPlace | null {
  const at = clean(path);
  const word = (item: { ar: string; en: string }) => item[language];

  const client = clientPageKind(at);
  if (client) {
    const list = names[CLIENTS_LIST] ?? CLIENTS_WORDS[language];
    return {
      trail: [{ label: word(SALES), href: SALES.route }, { label: list, href: CLIENTS_LIST }],
      framed: true,
      name: list,
      record: true,
    };
  }
  if (under(at, '/sales/my-clients')) {
    return {
      trail: [{ label: word(SALES), href: SALES.route }, { label: names[CLIENTS_LIST] ?? CLIENTS_WORDS[language] }],
      framed: true,
      name: word(SALES),
      record: false,
    };
  }
  if (under(at, PROJECTS_INVENTORY.route)) {
    return { trail: [{ label: word(PROJECTS_INVENTORY) }], framed: true, name: word(PROJECTS_INVENTORY), record: false };
  }
  const workspace = FRAMED_WORKSPACES.find((item) => under(at, item.route));
  if (!workspace) return null;
  // The section is the route's second part; a WhatsApp conversation (/sales-workspace/whatsapp/<id>) is in WhatsApp.
  const section = at.split('/').filter(Boolean)[1];
  const sectionHref = section ? `${workspace.route}/${section}` : undefined;
  const sectionName = sectionHref ? names[sectionHref] : undefined;
  return {
    trail: sectionName
      ? [{ label: word(workspace), href: workspace.route }, { label: sectionName }]
      : [{ label: word(workspace) }],
    framed: true,
    name: word(workspace),
    record: false,
  };
}

/** The name of the page at `href`, for "back to …" (F3): a registered section, a workspace, or null. */
export function placeName(href: string, language: ShellLanguage, names: Record<string, string> = {}): string | null {
  const at = clean(href);
  if (names[at]) return names[at]!;
  if (at === CLIENTS_LIST || under(at, '/sales/my-clients')) return CLIENTS_WORDS[language];
  if (at === '/') return language === 'ar' ? 'الرئيسية' : 'Home';
  const workspace = [...FRAMED_WORKSPACES, PROJECTS_INVENTORY].find((item) => under(at, item.route));
  return workspace ? workspace[language] : null;
}
