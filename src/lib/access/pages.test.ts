import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PAGE_GRANTS, workspacePageGrant } from './pages';
import type { MyAccess, MyWorkspace } from './types';

// The Sales menu row opens with a key, like every other row, never with membership alone
// (coordinator, 2026-12-08): a workspace's default role makes everyone a member.
const ws = (kind: string, permissions: MyWorkspace['permissions'] = {}): MyWorkspace =>
  ({ id: `ws-${kind}`, kind, name_en: kind, name_ar: kind, member: true, can_configure: false, permissions });
const holding = (kind: string, key: string): MyAccess => ({
  user_id: 'u', is_owner: false, kinds: [], model_grants: [],
  workspaces: ['sales', 'marketing', 'technical', 'brokers'].map((k) => ws(k, k === kind ? { [key]: 'own' } : {})),
});
const memberOnly = holding('none', 'none');
/** Every key that opens a page by itself: its key and each of its alternatives. */
const keysOf = (pageId: string): Array<[string, string]> => {
  const grant = PAGE_GRANTS[pageId];
  if (!grant) throw new Error(`${pageId} is not in PAGE_GRANTS`);
  return [...(grant.key ? [[grant.kind, grant.key] as [string, string]] : []), ...(grant.or ?? []).map(([k, key]) => [k, key] as [string, string])];
};
const source = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');

describe('sales_workspace opens with any key of its sections', () => {
  const salesWorkspace = source('src/pages/Sales/SalesWorkspace.tsx');
  const pages = [...salesWorkspace.matchAll(/useCanAccessPage\('([a-z_]+)'\)/g)].map((m) => m[1]!);
  const extraKeys = [...salesWorkspace.matchAll(/useHas\('sales', '([a-z_.]+)'\)/g)].map((m) => ['sales', m[1]!] as [string, string]);

  it('reads the sections from the Sales workspace itself', () => {
    expect(pages).toEqual(expect.arrayContaining(['sw_work_queue', 'sw_clients', 'sales_kit', 'sw_whatsapp', 'sw_settings', 'sw_assistant']));
  });
  it('opens for someone holding any one key a section opens with', () => {
    for (const [kind, key] of [...pages.flatMap(keysOf), ...extraKeys]) {
      expect(workspacePageGrant(holding(kind, key), 'sales_workspace'), `${kind} ${key}`).toBe(true);
    }
  });
  it('does not open for a member holding no Sales key', () => {
    expect(workspacePageGrant(memberOnly, 'sales_workspace')).toBe(false);
  });
});

describe('marketing_management stays open to every member (the documented assignee exception)', () => {
  // Assignees work from /m/content and /m/my-work (docs/workspaces-access.md rule 2), which sit behind this page.
  // Moving it onto keys is a known follow-up (docs/sales/field-rep-view.md «Where the app opens»).
  it('opens for a member holding no Marketing key', () => {
    expect(workspacePageGrant(memberOnly, 'marketing_management')).toBe(true);
  });
});
