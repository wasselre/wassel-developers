/**
 * Field sales representatives (owner, 2026-10-19): reps who work from the
 * project site with only a phone. They open the app on My Work and the Sales
 * workspace shows them two tabs, My Work and WhatsApp (docs/sales/field-rep-view.md).
 *
 * Decided by the person's Sales roles: every role they hold covers «sales»
 * (app_role_coverage). Customer service, the manager (coverage «none»), an
 * owner or an administrator keep the full view. Nothing here grants or removes
 * access; it only chooses which screens open first and which tabs show.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { create } from 'zustand';
import { supabase } from '@/lib/supabase';
import { useAppStore } from '@/stores/appStore';
import { useCanAccessPage, useIsAdmin } from '@/hooks/usePermission';
import { useAccessStore } from './useAccess';

/** A role with no coverage row counts as not field (the full view is the safe default). */
export function isFieldRepCoverage(coverages: Array<string | null | undefined>): boolean {
  return coverages.length > 0 && coverages.every((c) => c === 'sales');
}

export interface MyWorkspaceRole { workspace_id: string; role_id: string; name_en: string; name_ar: string; coverage: string | null }

/** The signed-in person's active workspace roles (Sales, Marketing, …), with Sales coverage. */
export async function loadMyWorkspaceRoles(userId: string): Promise<MyWorkspaceRole[]> {
  if (!supabase) return [];
  const members = await supabase.from('app_workspace_members').select('id, workspace_id')
    .eq('user_id', userId).eq('status', 'active');
  if (members.error) throw new Error(members.error.message);
  const workspaceOf = new Map((members.data ?? []).map((m) => [m.id as string, m.workspace_id as string]));
  if (!workspaceOf.size) return [];
  const links = await supabase.from('app_workspace_member_roles').select('member_id, role_id').in('member_id', [...workspaceOf.keys()]);
  if (links.error) throw new Error(links.error.message);
  const roleIds = [...new Set((links.data ?? []).map((r) => r.role_id as string))];
  if (!roleIds.length) return [];
  const [roles, coverage] = await Promise.all([
    supabase.from('app_workspace_roles').select('id, name_en, name_ar').in('id', roleIds),
    supabase.from('app_role_coverage').select('role_id, coverage').in('role_id', roleIds),
  ]);
  if (roles.error) throw new Error(roles.error.message);
  if (coverage.error) throw new Error(coverage.error.message);
  const roleById = new Map((roles.data ?? []).map((r) => [r.id as string, r]));
  const coverageOf = new Map((coverage.data ?? []).map((c) => [c.role_id as string, c.coverage as string]));
  return (links.data ?? []).map((l) => {
    const role = roleById.get(l.role_id as string);
    return { workspace_id: workspaceOf.get(l.member_id as string) ?? '', role_id: l.role_id as string,
      name_en: String(role?.name_en ?? ''), name_ar: String(role?.name_ar ?? ''), coverage: coverageOf.get(l.role_id as string) ?? null };
  });
}

/**
 * What the person's own roles say. A workspace's default role reaches every active person, so it
 * never counts here: «in Sales» means holding a Sales role of one's own (coordinator, 2026-12-08;
 * docs/sales/field-rep-view.md). Nothing here grants or removes access.
 */
export interface MyRoleFacts {
  /** Every Sales role they hold covers «sales». */
  fieldRep: boolean;
  /** They hold at least one Sales role of their own. */
  salesRole: boolean;
  /** The workspaces where they hold a role of their own, by id. */
  workspaces: string[];
}

const NO_ROLES: MyRoleFacts = { fieldRep: false, salesRole: false, workspaces: [] };

/** Pure, for tests: the facts from the person's own roles and the Sales workspace's id. */
export function roleFacts(roles: MyWorkspaceRole[], salesWorkspaceId: string | null): MyRoleFacts {
  const sales = salesWorkspaceId ? roles.filter((r) => r.workspace_id === salesWorkspaceId) : [];
  return {
    fieldRep: isFieldRepCoverage(sales.map((r) => r.coverage ?? 'none')),
    salesRole: sales.length > 0,
    workspaces: [...new Set(roles.map((r) => r.workspace_id).filter(Boolean))].sort(),
  };
}

// Kept on the device so the answer is known at once on the next app open.
const cacheKey = (userId: string) => `alk.myRoles.${userId}`;
/** The field-rep answer alone, kept before 2026-12-08: still read once so a field rep does not wait after the update. */
const oldCacheKey = (userId: string) => `alk.fieldRep.${userId}`;
function readCache(userId: string): MyRoleFacts | null {
  try {
    const raw = localStorage.getItem(cacheKey(userId));
    if (raw) {
      const v = JSON.parse(raw) as Partial<MyRoleFacts>;
      if (typeof v.fieldRep === 'boolean' && typeof v.salesRole === 'boolean' && Array.isArray(v.workspaces)) {
        return { fieldRep: v.fieldRep, salesRole: v.salesRole, workspaces: v.workspaces.filter((w): w is string => typeof w === 'string') };
      }
    }
    // A field rep holds a Sales role; which other workspaces they hold is read again in the background.
    if (localStorage.getItem(oldCacheKey(userId)) === '1') return { fieldRep: true, salesRole: true, workspaces: [] };
  } catch { /* private mode or a damaged value: read again */ }
  return null;
}
function writeCache(userId: string, facts: MyRoleFacts) {
  try {
    localStorage.setItem(cacheKey(userId), JSON.stringify(facts));
    localStorage.removeItem(oldCacheKey(userId));
  } catch { /* private mode */ }
}

interface RoleFactsState {
  /** Per user: the answer, or undefined while unknown. */
  byUser: Record<string, MyRoleFacts | undefined>;
  loading: Record<string, boolean>;
  load: (userId: string, salesWorkspaceId: string | null) => Promise<void>;
}

const useRoleFactsStore = create<RoleFactsState>((set, get) => ({
  byUser: {},
  loading: {},
  load: async (userId, salesWorkspaceId) => {
    if (get().loading[userId]) return;
    set((s) => ({ loading: { ...s.loading, [userId]: true } }));
    try {
      const facts = roleFacts(await loadMyWorkspaceRoles(userId), salesWorkspaceId);
      writeCache(userId, facts);
      set((s) => ({ byUser: { ...s.byUser, [userId]: facts } }));
    } catch (e) {
      // This device's last answer stays; with none, the full view and the home page. The next app open tries again.
      console.error('[field rep] could not read workspace roles', e);
      set((s) => ({ byUser: { ...s.byUser, [userId]: s.byUser[userId] ?? readCache(userId) ?? NO_ROLES } }));
    } finally {
      set((s) => ({ loading: { ...s.loading, [userId]: false } }));
    }
  },
}));

const RECHECK_MS = 30_000;
let lastRecheck = Date.now();

let previewValue: boolean | null = null;
/** Dev-only synthetic previews. */
export function installFieldRepPreview(value: boolean) {
  if (!import.meta.env.DEV && import.meta.env.MODE !== 'test') throw new Error('Preview fixtures are development-only');
  previewValue = value;
}
let previewFacts: MyRoleFacts | null = null;
/** Dev-only synthetic previews: the person's own roles, without reading the database. */
export function installRoleFactsPreview(facts: MyRoleFacts) {
  if (!import.meta.env.DEV && import.meta.env.MODE !== 'test') throw new Error('Preview fixtures are development-only');
  previewFacts = facts;
}

/**
 * The signed-in person's own roles: `known` is false until the answer is available (from this
 * device's last answer or the database), so a landing redirect can wait instead of flashing.
 * Owners and administrators are exempt: they keep the full view and the home page.
 */
export function useMyRoleFacts(): { facts: MyRoleFacts; known: boolean; exempt: boolean } {
  const userId = useAppStore((s) => s.currentUserId);
  const isAdmin = useIsAdmin();
  const me = useAccessStore((s) => s.me);
  const accessStatus = useAccessStore((s) => s.status);
  const loadAccess = useAccessStore((s) => s.load);
  const stored = useRoleFactsStore((s) => (userId ? s.byUser[userId] : undefined));
  const load = useRoleFactsStore((s) => s.load);
  const accessLoaded = !!me;
  const salesWorkspaceId = me?.workspaces.find((w) => w.kind === 'sales')?.id ?? null;
  const exempt = isAdmin || me?.is_owner === true;

  useEffect(() => { void loadAccess(); }, [loadAccess]);
  // Read once per session; a tab coming back to the screen reads again (below).
  useEffect(() => {
    if (previewValue !== null || previewFacts || !userId || exempt || !accessLoaded) return;
    if (useRoleFactsStore.getState().byUser[userId] !== undefined) return;
    void load(userId, salesWorkspaceId);
  }, [userId, exempt, accessLoaded, salesWorkspaceId, load]);
  // An installed app stays open for days: a role given or taken while it was in
  // the background applies when it comes back to the screen (owner, 2026-10-19).
  useEffect(() => {
    if (previewValue !== null || previewFacts || !userId) return;
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || Date.now() - lastRecheck < RECHECK_MS) return;
      lastRecheck = Date.now();
      void useAccessStore.getState().load(true).then(() => {
        const access = useAccessStore.getState().me;
        if (access && !access.is_owner) void useRoleFactsStore.getState().load(userId, access.workspaces.find((w) => w.kind === 'sales')?.id ?? null);
        else if (access) { writeCache(userId, NO_ROLES); useRoleFactsStore.setState((s) => ({ byUser: { ...s.byUser, [userId]: NO_ROLES } })); }
      });
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [userId]);

  if (previewValue !== null) return { facts: { fieldRep: previewValue, salesRole: true, workspaces: [] }, known: true, exempt: false };
  if (!userId || exempt) return { facts: NO_ROLES, known: true, exempt: true };
  if (previewFacts) return { facts: previewFacts, known: true, exempt: false };
  if (stored !== undefined) return { facts: stored, known: true, exempt: false };
  const cached = readCache(userId);
  if (cached !== null) return { facts: cached, known: true, exempt: false };
  if (accessStatus === 'error') return { facts: NO_ROLES, known: true, exempt: false };
  return { facts: NO_ROLES, known: false, exempt: false };
}

/** Whether every Sales role the person holds covers «sales» (see the top of this file). */
export function useFieldRep(): { fieldRep: boolean; known: boolean } {
  const { facts, known } = useMyRoleFacts();
  return { fieldRep: facts.fieldRep, known };
}

// ---------------------------------------------------------------- the view on this device
/**
 * The simple Sales view per device (owner, 2026-10-19): on a phone everyone in
 * Sales gets it (customer service included), on a computer the full view, and
 * a field rep the simple view everywhere. Each device can override this
 * (Tools → switch view, or Profile), remembered on that device only. «In Sales»
 * is a Sales role of the person's own, never the Sales default role that reaches
 * everyone (coordinator, 2026-12-08).
 */
export type SalesViewMode = 'auto' | 'simple' | 'full';
const PHONE_QUERY = '(max-width: 767.98px)';
const modeKey = (userId: string) => `alk.salesView.${userId}`;
function readMode(userId: string | null): SalesViewMode {
  if (!userId) return 'auto';
  try {
    const v = localStorage.getItem(modeKey(userId));
    return v === 'simple' || v === 'full' ? v : 'auto';
  } catch { return 'auto'; }
}
const useViewModeStore = create<{ byUser: Record<string, SalesViewMode>; set: (userId: string, mode: SalesViewMode) => void }>((set) => ({
  byUser: {},
  set: (userId, mode) => {
    try { if (mode === 'auto') localStorage.removeItem(modeKey(userId)); else localStorage.setItem(modeKey(userId), mode); } catch { /* private mode */ }
    set((s) => ({ byUser: { ...s.byUser, [userId]: mode } }));
  },
}));

const subscribePhone = (cb: () => void) => {
  const mq = window.matchMedia(PHONE_QUERY);
  mq.addEventListener('change', cb);
  window.addEventListener('resize', cb);
  return () => { mq.removeEventListener('change', cb); window.removeEventListener('resize', cb); };
};
const isPhoneNow = () => typeof window !== 'undefined' && window.matchMedia(PHONE_QUERY).matches;
/** A phone-sized screen, in a browser tab or the installed app alike. */
export function useIsPhone(): boolean {
  return useSyncExternalStore(subscribePhone, isPhoneNow, () => false);
}

/** What «automatic» means for a person: pure, for tests. */
export function autoSimpleView(p: { exempt: boolean; fieldRep: boolean; salesMember: boolean; phone: boolean }): boolean {
  if (p.exempt) return false;
  return p.fieldRep || (p.phone && p.salesMember);
}

/**
 * The view shown now: pure, for tests. The simple view opens the Sales workspace, so it never
 * applies to someone who may not open it (the route would send them back to the home page,
 * which would send them on again).
 */
export function simpleViewNow(p: { mode: SalesViewMode; autoSimple: boolean; salesOpen: boolean }): boolean {
  if (!p.salesOpen) return false;
  return p.mode === 'simple' ? true : p.mode === 'full' ? false : p.autoSimple;
}

export interface SalesView {
  /** Show the simple view now. */
  simple: boolean;
  /** False until it is known (a landing redirect waits instead of flashing). */
  known: boolean;
  mode: SalesViewMode;
  /** What «automatic» gives on this device right now. */
  autoSimple: boolean;
  setMode: (mode: SalesViewMode) => void;
  /** Switch to the other view; back to «automatic» when that already gives it. */
  toggle: () => void;
}

export function useSalesView(): SalesView {
  const userId = useAppStore((s) => s.currentUserId);
  const isAdmin = useIsAdmin();
  const me = useAccessStore((s) => s.me);
  const accessStatus = useAccessStore((s) => s.status);
  const { facts, known: factsKnown } = useMyRoleFacts();
  const canOpenSales = useCanAccessPage('sales_workspace');
  const fieldRep = facts.fieldRep;
  const phone = useIsPhone();
  const stored = useViewModeStore((s) => (userId ? s.byUser[userId] : undefined));
  const setStored = useViewModeStore((s) => s.set);
  const mode = stored ?? readMode(userId);
  const preview = previewValue !== null;
  const exempt = !preview && (isAdmin || me?.is_owner === true);
  // A Sales role of their own: the Sales default role reaches every person in the company.
  const salesMember = preview || facts.salesRole;
  // The same page grant the Sales route and its menu row read.
  const salesOpen = preview || canOpenSales;
  const autoSimple = salesOpen && autoSimpleView({ exempt, fieldRep, salesMember, phone });
  // The answer needs the person's access and own roles, read once and kept on this device.
  const accessKnown = preview || !!me || accessStatus === 'error';
  const autoKnown = exempt || preview || factsKnown;
  const simple = simpleViewNow({ mode, autoSimple, salesOpen });
  const known = accessKnown && (mode !== 'auto' || autoKnown);
  const setMode = (m: SalesViewMode) => { if (userId) setStored(userId, m); };
  const toggle = () => {
    const next = !simple;
    setMode(next === autoSimple ? 'auto' : next ? 'simple' : 'full');
  };
  return { simple, known, mode, autoSimple, setMode, toggle };
}
