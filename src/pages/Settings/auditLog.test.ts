import { describe, expect, it } from 'vitest';
import { inOrder, workspaceTone, type Timed } from './auditLog';

const row = (source: Timed['source'], at: string) => ({ source, at, id: `${source}:${at}` });
const both = ['accounts', 'workspaces'] as const;

describe('the merged Audit Log', () => {
  it('shows both logs newest first once both are fully loaded', () => {
    const rows = [row('accounts', '2026-11-01T10:00:00Z'), row('workspaces', '2026-11-02T10:00:00Z'), row('accounts', '2026-11-03T10:00:00Z')];
    expect(inOrder(rows, {}, both).map((r) => r.id)).toEqual(['accounts:2026-11-03T10:00:00Z', 'workspaces:2026-11-02T10:00:00Z', 'accounts:2026-11-01T10:00:00Z']);
  });

  it('holds back rows older than the oldest loaded row of a log that has more', () => {
    // Workspaces has more rows to load, all older than its oldest loaded one (Nov 2), so the
    // Nov 1 account change waits for "Load more" rather than showing above them.
    const rows = [row('workspaces', '2026-11-03T10:00:00Z'), row('workspaces', '2026-11-02T10:00:00Z'), row('accounts', '2026-11-01T10:00:00Z')];
    expect(inOrder(rows, { workspaces: true }, both).map((r) => r.source)).toEqual(['workspaces', 'workspaces']);
    expect(inOrder(rows, { workspaces: false }, both)).toHaveLength(3);
  });

  it('shows one log on its own without waiting for the other', () => {
    const rows = [row('workspaces', '2026-11-03T10:00:00Z'), row('accounts', '2026-11-01T10:00:00Z')];
    expect(inOrder(rows, { workspaces: true }, ['accounts']).map((r) => r.source)).toEqual(['accounts']);
  });

  it('reads a workspace change as added, removed or changed', () => {
    expect(workspaceTone('role_delete')).toBe('deleted');
    expect(workspaceTone('member_remove')).toBe('deleted');
    expect(workspaceTone('owner_add')).toBe('created');
    expect(workspaceTone('role_save')).toBe('updated');
  });
});
