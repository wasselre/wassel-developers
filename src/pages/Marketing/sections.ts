import { scopeFor } from '@/lib/access/useAccess';
import type { MyAccess, WorkspaceKind } from '@/lib/access/types';

/**
 * Marketing's seven sections live in ./workspace/nav.ts (WORKSPACE_TABS). This file keeps the settings gear's rule:
 * the gear opens when the person holds one of its blocks.
 */
const SETTINGS: [WorkspaceKind, string][] = [
  ['marketing', 'campaigns.view'], ['marketing', 'workspace.settings.view'], ['marketing', 'studio.brand'],
  ['technical', 'connections.view'], ['technical', 'connections.manage'], ['technical', 'ai.manage'],
];
export const settingsVisible = (me: MyAccess | null) => SETTINGS.some(([kind, key]) => scopeFor(me, kind, key) !== 'none');
