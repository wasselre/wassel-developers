import { createContext, useContext } from 'react';
import type { CostReportApi } from '@/lib/campaignResults/client';
import type { Freshness, WorkspaceApi } from './api';

/** What the workspace's own pages share. The old pages keep reading the Studio context. */
export interface WorkspaceShared {
  api: WorkspaceApi;
  costReport: CostReportApi;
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
