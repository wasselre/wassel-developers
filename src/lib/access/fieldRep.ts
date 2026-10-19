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
import { useEffect } from 'react';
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

async function loadSalesCoverages(userId: string, workspaceId: string): Promise<string[]> {
  if (!supabase) return [];
  const members = await supabase.from('alk_workspace_members').select('id')
    .eq('user_id', userId).eq('workspace_id', workspaceId).eq('status', 'active');
  if (members.error) throw new Error(members.error.message);
  const memberIds = (members.data ?? []).map((m) => m.id as string);
  if (!memberIds.length) return [];
  const roles = await supabase.from('alk_workspace_member_roles').select('role_id').in('member_id', memberIds);
  if (roles.error) throw new Error(roles.error.message);
  const roleIds = [...new Set((roles.data ?? []).map((r) => r.role_id as string))];
  if (!roleIds.length) return [];
  const coverage = await supabase.from('alk_role_coverage').select('role_id, coverage').in('role_id', roleIds);
  if (coverage.error) throw new Error(coverage.error.message);
  const byRole = new Map((coverage.data ?? []).map((c) => [c.role_id as string, c.coverage as string]));
  return roleIds.map((id) => byRole.get(id) ?? 'none');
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
      const value = isFieldRepCoverage(await loadSalesCoverages(userId, workspaceId));
      writeCache(userId, value);
      set((s) => ({ byUser: { ...s.byUser, [userId]: value } }));
    } catch (e) {
      // Unknown stays the full view; the next app open tries again.
      console.error('[field rep] could not read Sales roles', e);
      set((s) => ({ byUser: { ...s.byUser, [userId]: s.byUser[userId] ?? false } }));
    }
  },
}));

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

  if (previewValue !== null) return { fieldRep: previewValue, known: true };
  if (!userId || exempt) return { fieldRep: false, known: true };
  if (stored !== undefined) return { fieldRep: stored, known: true };
  const cached = readCache(userId);
  if (cached !== null) return { fieldRep: cached, known: true };
  // Access loaded and the person is not in Sales: never a field rep.
  if (accessStatus === 'error' || (me && !salesWorkspaceId)) return { fieldRep: false, known: true };
  return { fieldRep: false, known: false };
}
