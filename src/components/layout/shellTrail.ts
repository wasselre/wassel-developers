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
import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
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
const NEW_CLIENT_WORDS = { ar: 'عميل جديد', en: 'New client' } as const;
const SALES = FRAMED_WORKSPACES[0]!;
/** A follow-up opens from My Work (DB-UI-2): Sales › My Work › the client. */
const MY_WORK = '/sales-workspace/work-queue';
const MY_WORK_WORDS = { ar: 'عملي', en: 'My Work' } as const;
/**
 * Models whose `/model/<name>` pages are not the records list and record form (RecordListPage, RecordFormPage): the
 * conversations, the clients' own pages (named above), the projects' pages and the chat-template editor keep their bar
 * title until they move to the standard.
 */
const NOT_RECORD_PAGES = new Set(['chats', 'clients', 'all_projects', 'our_projects', 'chat_templates']);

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

/**
 * The records pages on the standard (DB-UI-2): a model's list (`/model/<name>`), a record or a new one
 * (`/model/<name>/<id|new>`), and the follow-up workspace (`/model/followups/<id>`). Sub-pages
 * (`…/<id>/projects`) and the models in NOT_RECORD_PAGES are not.
 */
export function recordPageKind(path: string): { model: string; kind: 'list' | 'record' | 'new' | 'followup' } | null {
  const parts = clean(path).split('/').filter(Boolean);
  if (parts[0] !== 'model' || !parts[1] || parts.length > 3 || NOT_RECORD_PAGES.has(parts[1])) return null;
  const model = parts[1];
  if (parts.length === 2) return { model, kind: 'list' };
  if (parts[2] === 'new') return { model, kind: 'new' };
  return { model, kind: model === 'followups' ? 'followup' : 'record' };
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

// ---- The open page: its own name and its own back ----------------------------------------------------------------

/**
 * What a page on the standard tells the shell about itself (DB-UI-2): the name of the record it shows, for the last
 * crumb, and its own back, so the bar's back goes exactly where the page's did, through the page's guards (unsaved
 * changes). `leave` runs any other way out of the page (a breadcrumb) through the same guard.
 */
export interface ShellPage {
  /** The page's own path; a registration never names another page. */
  path: string;
  /** The current page's name: the record's name, or the job (`زيارة جديدة`). */
  name?: string;
  /** The page's own back; its name is the place it goes to, worked out by the shell when the page leaves it out. */
  back?: { href: string; name?: string; go: () => void };
  leave?: (go: () => void) => void;
}

let openPage: ShellPage | null = null;
let shellBars = 0;

function announce() {
  listeners.forEach((listener) => listener());
}

/**
 * Called by a page on the standard frame with its name and back; the registration lasts while the page is open. The
 * functions are read when used, so the newest ones run.
 */
export function useShellPage(page: ShellPage | null) {
  const latest = useRef(page);
  latest.current = page;
  const path = page ? clean(page.path) : null;
  const name = page?.name;
  const backHref = page?.back?.href;
  const backName = page?.back?.name;
  const hasBack = Boolean(page?.back);
  const hasLeave = Boolean(page?.leave);
  useLayoutEffect(() => {
    if (!path) return undefined;
    const entry: ShellPage = {
      path,
      name,
      back: hasBack ? { href: backHref!, name: backName, go: () => latest.current?.back?.go() } : undefined,
      leave: hasLeave ? (go) => { const guard = latest.current?.leave; if (guard) guard(go); else go(); } : undefined,
    };
    openPage = entry;
    announce();
    return () => {
      if (openPage === entry) {
        openPage = null;
        announce();
      }
    };
  }, [path, name, backHref, backName, hasBack, hasLeave]);
}

/** useShellPage for a page that decides what it registers after its early returns: render it with the page. */
export function ShellPageRegistration({ page }: { page: ShellPage }): null {
  useShellPage(page);
  return null;
}

/** The page open at `path`, as it registered itself (useShellPage), or null. */
export function useOpenShellPage(path: string): ShellPage | null {
  const page = useSyncExternalStore(subscribe, () => openPage, () => openPage);
  return page && page.path === clean(path) ? page : null;
}

/** Called by the app's top bar (Header) while it is shown: the bar carries back and the breadcrumb. */
export function useShellBar() {
  useLayoutEffect(() => {
    shellBars += 1;
    announce();
    return () => {
      shellBars -= 1;
      announce();
    };
  }, []);
}

/**
 * Whether the app's top bar carries this page's back and breadcrumb (DB-UI-2, DB-UI-3), so the page draws neither of
 * its own. False only where a page is shown alone, as in a design preview.
 */
export function useShellCarriesNavigation(): boolean {
  return useSyncExternalStore(subscribe, () => shellBars > 0, () => shellBars > 0);
}

/** For tests: forget the open page; `bars` is how many top bars are shown (a server render runs no effects). */
export function resetShellPage(bars = 0) {
  openPage = null;
  shellBars = bars;
  announce();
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

/** What the shell knows besides the path: the models' names, and the open page's own name (useShellPage). */
export interface PlaceContext {
  /** A model's name in the person's language, or null when the model is not loaded (its page is not shown yet). */
  modelLabel?: (model: string) => string | null;
  /** The open page's name: the record's own name, or the job. */
  pageName?: string | null;
}

/**
 * The shell's breadcrumb for a route on the standard frame, or null for a route that still shows its title in the
 * bar. `names` are the registered section names (useSectionNames).
 */
export function shellPlace(path: string, language: ShellLanguage, names: Record<string, string> = {}, context: PlaceContext = {}): ShellPlace | null {
  const at = clean(path);
  const word = (item: { ar: string; en: string }) => item[language];

  const client = clientPageKind(at);
  if (client) {
    const list = names[CLIENTS_LIST] ?? CLIENTS_WORDS[language];
    return {
      trail: [
        { label: word(SALES), href: SALES.route },
        { label: list, href: CLIENTS_LIST },
        // DB-UI-3: the new-client form's own breadcrumb is gone; the bar names it.
        ...(client === 'new' ? [{ label: word(NEW_CLIENT_WORDS) }] : []),
      ],
      framed: true,
      name: list,
      record: true,
    };
  }
  const records = recordPageKind(at);
  if (records) {
    const pageName = context.pageName?.trim() || null;
    if (records.kind === 'followup') {
      // DB-UI-2: Sales › My Work › the client, with back in the phone bar.
      const work = names[MY_WORK] ?? word(MY_WORK_WORDS);
      return {
        trail: [{ label: word(SALES), href: SALES.route }, { label: work, href: MY_WORK }, ...(pageName ? [{ label: pageName }] : [])],
        framed: true,
        name: word(SALES),
        record: true,
      };
    }
    const label = context.modelLabel?.(records.model) ?? null;
    if (!label) return null;
    if (records.kind === 'list') return { trail: [{ label }], framed: true, name: label, record: false };
    // A record or a new one: the model's list › the record's own name (or the job, «زيارة جديدة»).
    return {
      trail: [{ label, href: `/model/${records.model}` }, ...(pageName ? [{ label: pageName }] : [])],
      framed: true,
      name: label,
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

/** The name of the page at `href`, for "back to …" (F3): a registered section, a workspace, a records list, or null. */
export function placeName(href: string, language: ShellLanguage, names: Record<string, string> = {}, context: PlaceContext = {}): string | null {
  const at = clean(href);
  if (names[at]) return names[at]!;
  if (at === CLIENTS_LIST || under(at, '/sales/my-clients')) return CLIENTS_WORDS[language];
  if (at === MY_WORK) return MY_WORK_WORDS[language];
  if (at === '/') return language === 'ar' ? 'الرئيسية' : 'Home';
  // A model's records list, by the model's name.
  const records = recordPageKind(at);
  if (records?.kind === 'list') return context.modelLabel?.(records.model) ?? null;
  const workspace = [...FRAMED_WORKSPACES, PROJECTS_INVENTORY].find((item) => under(at, item.route));
  return workspace ? workspace[language] : null;
}
