/**
 * Field sales representatives (owner, 2026-10-19): reps who work from the
 * project site with only a phone. They open the app on My Work and the Sales
 * workspace shows them two tabs, My Work and WhatsApp (docs/sales/field-rep-view.md).
 *
 * Decided by the person's Sales roles: every role they hold covers «sales»
 * (alk_role_coverage). Customer service, the manager (coverage «none»), an
 * owner or an administrator keep the full view. Nothing here grants or removes
 * access; it only chooses which screens open first and which tabs show.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { create } from 'zustand';
import { supabase } from '@/lib/supabase';
import { useAppStore } from '@/stores/appStore';
import { useIsAdmin } from '@/hooks/usePermission';
import { useAccessStore } from './useAccess';

/** A role with no coverage row counts as not field (the full view is the safe default). */
export function isFieldRepCoverage(coverages: Array<string | null | undefined>): boolean {
  return coverages.length > 0 && coverages.every((c) => c === 'sales');
}

const cacheKey = (userId: string) => `alk.fieldRep.${userId}`;
function readCache(userId: string): boolean | null {
  try {
    const v = localStorage.getItem(cacheKey(userId));
    return v === '1' ? true : v === '0' ? false : null;
  } catch { return null; }
}
function writeCache(userId: string, value: boolean) {
  try { localStorage.setItem(cacheKey(userId), value ? '1' : '0'); } catch { /* private mode */ }
}

export interface MyWorkspaceRole { workspace_id: string; role_id: string; name_en: string; name_ar: string; coverage: string | null }

/** The signed-in person's active workspace roles (Sales, Marketing, …), with Sales coverage. */
export async function loadMyWorkspaceRoles(userId: string): Promise<MyWorkspaceRole[]> {
  if (!supabase) return [];
  const members = await supabase.from('alk_workspace_members').select('id, workspace_id')
    .eq('user_id', userId).eq('status', 'active');
  if (members.error) throw new Error(members.error.message);
  const workspaceOf = new Map((members.data ?? []).map((m) => [m.id as string, m.workspace_id as string]));
  if (!workspaceOf.size) return [];
  const links = await supabase.from('alk_workspace_member_roles').select('member_id, role_id').in('member_id', [...workspaceOf.keys()]);
  if (links.error) throw new Error(links.error.message);
  const roleIds = [...new Set((links.data ?? []).map((r) => r.role_id as string))];
  if (!roleIds.length) return [];
  const [roles, coverage] = await Promise.all([
    supabase.from('alk_workspace_roles').select('id, name_en, name_ar').in('id', roleIds),
    supabase.from('alk_role_coverage').select('role_id, coverage').in('role_id', roleIds),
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

interface FieldRepState {
  /** Per user: the answer, or undefined while unknown. */
  byUser: Record<string, boolean | undefined>;
  loading: Record<string, boolean>;
  load: (userId: string, workspaceId: string) => Promise<void>;
}

const useFieldRepStore = create<FieldRepState>((set, get) => ({
  byUser: {},
  loading: {},
  load: async (userId, workspaceId) => {
    if (get().loading[userId]) return;
    set((s) => ({ loading: { ...s.loading, [userId]: true } }));
    try {
      const roles = await loadMyWorkspaceRoles(userId);
      const value = isFieldRepCoverage(roles.filter((r) => r.workspace_id === workspaceId).map((r) => r.coverage ?? 'none'));
      writeCache(userId, value);
      set((s) => ({ byUser: { ...s.byUser, [userId]: value } }));
    } catch (e) {
      // Unknown stays the full view; the next app open tries again.
      console.error('[field rep] could not read Sales roles', e);
      set((s) => ({ byUser: { ...s.byUser, [userId]: s.byUser[userId] ?? false } }));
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

/**
 * `known` is false until the answer is available (from this device's last
 * answer or the database), so a landing redirect can wait instead of flashing.
 */
export function useFieldRep(): { fieldRep: boolean; known: boolean } {
  const userId = useAppStore((s) => s.currentUserId);
  const isAdmin = useIsAdmin();
  const me = useAccessStore((s) => s.me);
  const accessStatus = useAccessStore((s) => s.status);
  const loadAccess = useAccessStore((s) => s.load);
  const stored = useFieldRepStore((s) => (userId ? s.byUser[userId] : undefined));
  const load = useFieldRepStore((s) => s.load);
  const salesWorkspaceId = me?.workspaces.find((w) => w.kind === 'sales' && w.member)?.id ?? null;
  const exempt = isAdmin || me?.is_owner === true;

  useEffect(() => { void loadAccess(); }, [loadAccess]);
  useEffect(() => {
    if (previewValue !== null || !userId || exempt || !salesWorkspaceId) return;
    void load(userId, salesWorkspaceId);
  }, [userId, exempt, salesWorkspaceId, load]);
  // An installed app stays open for days: a role given or taken while it was in
  // the background applies when it comes back to the screen (owner, 2026-10-19).
  useEffect(() => {
    if (previewValue !== null || !userId) return;
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || Date.now() - lastRecheck < RECHECK_MS) return;
      lastRecheck = Date.now();
      void useAccessStore.getState().load(true).then(() => {
        const access = useAccessStore.getState().me;
        const ws = access?.workspaces.find((w) => w.kind === 'sales' && w.member)?.id;
        if (ws && !access?.is_owner) void useFieldRepStore.getState().load(userId, ws);
        else if (access) { writeCache(userId, false); useFieldRepStore.setState((s) => ({ byUser: { ...s.byUser, [userId]: false } })); }
      });
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [userId]);

  if (previewValue !== null) return { fieldRep: previewValue, known: true };
  if (!userId || exempt) return { fieldRep: false, known: true };
  if (stored !== undefined) return { fieldRep: stored, known: true };
  const cached = readCache(userId);
  if (cached !== null) return { fieldRep: cached, known: true };
  // Access loaded and the person is not in Sales: never a field rep.
  if (accessStatus === 'error' || (me && !salesWorkspaceId)) return { fieldRep: false, known: true };
  return { fieldRep: false, known: false };
}

// ---------------------------------------------------------------- the view on this device
/**
 * The simple Sales view per device (owner, 2026-10-19): on a phone everyone in
 * Sales gets it (customer service included), on a computer the full view, and
 * a field rep the simple view everywhere. Each device can override this
 * (Tools → switch view, or Profile), remembered on that device only.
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
  const { fieldRep, known: fieldKnown } = useFieldRep();
  const phone = useIsPhone();
  const stored = useViewModeStore((s) => (userId ? s.byUser[userId] : undefined));
  const setStored = useViewModeStore((s) => s.set);
  const mode = stored ?? readMode(userId);
  const preview = previewValue !== null;
  const exempt = !preview && (isAdmin || me?.is_owner === true);
  const salesMember = preview || !!me?.workspaces.some((w) => w.kind === 'sales' && w.member);
  const autoSimple = autoSimpleView({ exempt, fieldRep, salesMember, phone });
  // On a phone the answer needs workspace access (or a field rep answer kept on this device).
  const autoKnown = exempt || preview || (fieldKnown && fieldRep) || (phone ? !!me : fieldKnown);
  const simple = mode === 'simple' ? true : mode === 'full' ? false : autoSimple;
  const known = mode !== 'auto' || autoKnown;
  const setMode = (m: SalesViewMode) => { if (userId) setStored(userId, m); };
  const toggle = () => {
    const next = !simple;
    setMode(next === autoSimple ? 'auto' : next ? 'simple' : 'full');
  };
  return { simple, known, mode, autoSimple, setMode, toggle };
}
