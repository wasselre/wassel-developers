import { createContext, useCallback, useContext } from 'react';
import { useAccessStore } from '@/lib/access/useAccess';
import type { CostReportApi } from '@/lib/campaignResults/client';
import type { MetaConnectionStatus } from '@/lib/metaConnection/types';
import type { Freshness, WorkspaceApi } from './api';
import { pathAllowed } from './nav';

/** What the workspace's own pages share. The old pages keep reading the Studio context. */
export interface WorkspaceShared {
  api: WorkspaceApi;
  costReport: CostReportApi;
  /** Meta's switches and connection for this company (a marketing administrator's read; others are refused). */
  metaConnection: () => Promise<MetaConnectionStatus>;
  /** Freshness of every approved content item, by id; empty until read, never guessed. */
  freshness: Record<string, Freshness>;
  freshnessRead: boolean;
  refreshFreshness: () => Promise<void>;
}
export const Workspace = createContext<WorkspaceShared | null>(null);
export function useWorkspace(): WorkspaceShared {
  const ctx = useContext(Workspace);
  if (!ctx) throw new Error('Marketing workspace context required');
  return ctx;
}
/** For components that also render under the old shell (the content page). */
export const useOptionalWorkspace = () => useContext(Workspace);

/** Whether the person's role opens an address; until access has loaded, everything shows. */
export function useCanOpen(): (to: string) => boolean {
  const me = useAccessStore((s) => s.me);
  const ready = useAccessStore((s) => s.status) === 'ready';
  return useCallback((to: string) => !ready || pathAllowed(me, to), [me, ready]);
}
