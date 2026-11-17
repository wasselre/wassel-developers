import { useEffect } from 'react';
import { create } from 'zustand';
import { loadMyAccess } from './client';
import { loadModules } from '@/lib/modules/useModules';
import type { GrantScope, MyAccess, Scope, WorkspaceKind } from './types';
import { atLeast } from './types';
import { movedTwin } from './movedKeys';

interface AccessState {
  me: MyAccess | null;
  status: 'idle' | 'loading' | 'ready' | 'error';
  error: string;
  load: (force?: boolean) => Promise<void>;
}

/** The signed-in person's workspace permissions, loaded once per session. */
export const useAccessStore = create<AccessState>((set, get) => ({
  me: null,
  status: 'idle',
  error: '',
  load: async (force = false) => {
    if (!force && (get().status === 'loading' || get().status === 'ready')) return;
    set({ status: 'loading', error: '' });
    try {
      const [me] = await Promise.all([loadMyAccess(), loadModules(force)]);
      set({ me, status: 'ready' });
    } catch (e) {
      set({ status: 'error', error: e instanceof Error ? e.message : String(e) });
    }
  },
}));

export function scopeFor(me: MyAccess | null, kind: WorkspaceKind, key: string): Scope {
  if (!me) return 'none';
  if (me.is_owner) return 'all';
  if (kind === 'any') {
    return me.workspaces.reduce<Scope>((best, workspace) => {
      const scope = workspace.permissions[key];
      return scope && atLeast(scope, best) ? scope : best;
    }, 'none');
  }
  const ws = me.workspaces.find((w) => w.kind === kind);
  const own = (ws?.permissions[key] as GrantScope | undefined) ?? 'none';
  // A permission that moved workspaces (movedKeys.ts) answers under either name, as the database does.
  const twin = movedTwin(kind, key);
  if (!twin) return own;
  const other = (me.workspaces.find((w) => w.kind === twin[0])?.permissions[twin[1]] as GrantScope | undefined) ?? 'none';
  return atLeast(other, own) ? other : own;
}

/** Visibility the person has for a permission: none / own / team / all. */
export function useCan(kind: WorkspaceKind, key: string): Scope {
  const me = useAccessStore((s) => s.me);
  const load = useAccessStore((s) => s.load);
  useEffect(() => { void load(); }, [load]);
  return scopeFor(me, kind, key);
}

export function useHas(kind: WorkspaceKind, key: string, need: Scope = 'own'): boolean {
  return atLeast(useCan(kind, key), need);
}
