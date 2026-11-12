/**
 * Stand-ins for the follow-up screens' server reads in the development-only sample-data preview
 * (src/dev/screens/followups). Nothing here runs in a build: installing outside development throws, and with nothing
 * installed every screen uses its real client.
 */
import type { ClientSummaryApi } from '../components/ClientContextCard';
import type { ProjectSendApi } from '@/lib/projectSend/client';
import type { FetchFinderArgs, FinderResponse } from '@/lib/matching/projectFinder';
import type { AppRecord } from '@/types';

export interface FollowupPreviewApis {
  summary?: ClientSummaryApi;
  send?: ProjectSendApi;
  finder?: (args: FetchFinderArgs, signal?: AbortSignal) => Promise<FinderResponse>;
  /** Reads a follow-up back after a server action (the workspace's read-back). */
  readRecord?: (recordId: string) => Promise<AppRecord | null>;
}

export const followupPreviewApis: FollowupPreviewApis = {};

export function installFollowupPreviewApis(apis: FollowupPreviewApis) {
  if (!import.meta.env.DEV && import.meta.env.MODE !== 'test') throw new Error('Preview fixtures are development-only');
  Object.assign(followupPreviewApis, apis);
}
