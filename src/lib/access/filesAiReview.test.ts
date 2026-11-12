// AI-21: the Files AI review tab follows files.ai_review alone (migration 20261112500007), not
// files.manage. The database refuses the list and the buttons the same way (scripts/file-ai/test-database.mjs).
import { describe, expect, it } from 'vitest';
import { workspacePageGrant } from './pages';
import type { MyAccess } from './types';

const me = (permissions: Record<string, 'own' | 'team' | 'all'>, is_owner = false): MyAccess => ({
  user_id: 'u1', is_owner, kinds: [], model_grants: [],
  workspaces: [{ id: 'tech', kind: 'technical', name_en: 'Technical', name_ar: 'التقنية', member: true, can_configure: false, permissions }],
});

describe('the Files AI review tab', () => {
  it('opens with files.ai_review', () => {
    expect(workspacePageGrant(me({ 'files.ai_review': 'all' }), 'files_ai_review')).toBe(true);
  });
  it('stays shut for a role without it, even one that looks after files', () => {
    expect(workspacePageGrant(me({}), 'files_ai_review')).toBe(false);
    expect(workspacePageGrant(me({ 'files.manage': 'all', 'files.search': 'all' }), 'files_ai_review')).toBe(false);
  });
  it('a reviewer reaches the library the tab lives in (r1, BW-8)', () => {
    expect(workspacePageGrant(me({ 'files.ai_review': 'all' }), 'files_library')).toBe(true);
    expect(workspacePageGrant(me({ 'files.search': 'all' }), 'files_library')).toBe(true);
    expect(workspacePageGrant(me({ 'files.manage': 'all' }), 'files_library')).toBe(true);
    expect(workspacePageGrant(me({}), 'files_library')).toBe(false);
  });
  it('system owners pass', () => {
    expect(workspacePageGrant(me({}, true), 'files_ai_review')).toBe(true);
  });
});
