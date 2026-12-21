import type { ReactNode } from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { WorkspaceConfig } from '@/lib/access/types';
import type { SalesCatalogState } from '@/lib/levelZero/nextAction';
import { DEFAULT_SALES_PROCESS } from '@/lib/salesProcess/config';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import WorkflowSection from './WorkflowSection';
import SalesNextActions from './SalesNextActions';

const api = vi.hoisted(() => ({ load: vi.fn(), versions: vi.fn(), restore: vi.fn() }));
vi.mock('@/stores/appStore', () => ({ useAppStore: (selector: (s: { language: string }) => unknown) => selector({ language: 'en' }) }));
vi.mock('@/components/ui/standard/Overlay', async (original) => ({
  ...await original<typeof import('@/components/ui/standard/Overlay')>(),
  // The confirmation's red button is the pop-up's own main action: the stand-in draws it.
  Overlay: ({ open, children, primary }: { open: boolean; children: ReactNode; primary?: { label: string; className?: string; onClick: () => unknown } }) => open ? <div>{children}{primary && <button className={primary.className} onClick={() => primary.onClick()}>{primary.label}</button>}</div> : null,
}));
vi.mock('./SalesProcessCanvas', () => ({ default: () => null }));
vi.mock('./SalesJourneyPanels', async (original) => ({
  ...await original<typeof import('./SalesJourneyPanels')>(),
  AppointmentRemindersPanel: () => null, CheckpointsPanel: () => null, HeldMessagesPanel: () => null,
  SequencesPanel: () => null,
}));
vi.mock('@/lib/levelZero/nextAction', async (original) => ({
  ...await original<typeof import('@/lib/levelZero/nextAction')>(),
  loadSalesCatalog: api.load, listCatalogVersions: api.versions, restoreCatalogVersion: api.restore,
}));

let renderer: ReactTestRenderer | null = null;
beforeEach(() => {
  vi.stubGlobal('window', { ...globalThis, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
  vi.clearAllMocks();
});
afterEach(() => { if (renderer) act(() => renderer!.unmount()); renderer = null; vi.unstubAllGlobals(); });
const text = (node: ReactTestInstance): string => node.children.map((c) => typeof c === 'string' ? c : text(c)).join('');
const root = () => renderer!.root;
const confirmation = () => root().findAllByType(ConfirmAction).find((n) => n.props.open)!;
const danger = () => confirmation().findByProps({ className: 'standard-confirm__action' });
const click = async (node: ReactTestInstance) => { await act(async () => { await node.props.onClick(); }); };
const config = () => ({
  workspace: { id: 'workspace-test', kind: 'marketing' }, my_permissions: { 'workspace.settings.manage': 'all' }, roles: [], members: [],
  task_types: [{ id: 'task-test', key: 'test', name_en: 'TEST task', name_ar: 'مهمة تجريبية', kind: 'work', duration_value: 1, duration_unit: 'days', active: true, sort: 0, role_ids: [] }],
  workflows: [{ id: 'workflow-test', key: 'test', name_en: 'TEST workflow', name_ar: 'مسار تجريبي', is_default: true, applies_to: [], steps: [] }],
} as unknown as WorkspaceConfig);

it.each(['task', 'workflow'] as const)('keeps the %s deletion and typed name after a refused save, then retries', async (kind) => {
  const save = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  await act(async () => { renderer = create(<WorkflowSection config={config()} save={save} busy={false} />); });
  const name = kind === 'task' ? 'Delete' : 'Delete workflow';
  await click(root().find((n) => n.type === 'button' && n.props['aria-label'] === name));
  expect(save).not.toHaveBeenCalled();
  const typed = `TEST ${kind}`;
  act(() => confirmation().findByType('input').props.onChange({ target: { value: typed } }));
  await click(danger());
  expect(save).toHaveBeenCalledWith(kind === 'task' ? 'task_type_delete' : 'workflow_delete', { id: `${kind}-test` });
  expect(confirmation()).toBeTruthy();
  expect(confirmation().findByType('input').props.value).toBe(typed);
  expect(confirmation().findByProps({ className: 'standard-failure-banner' }).props.role).toBe('alert');
  await click(danger());
  expect(save).toHaveBeenCalledTimes(2);
  expect(confirmation()).toBeUndefined();
});

it('keeps a failed catalog restore open without adopting a new version, then adopts the successful retry', async () => {
  const catalog = structuredClone(DEFAULT_SALES_PROCESS);
  catalog.followup_types = [{ ...catalog.followup_types[0]!, allowed_outcomes: [], system_outcomes: [] }];
  catalog.milestones = {};
  const state = {
    catalog, config: { live_response_types: [], live_response_new_only: [], default_contact_time: '10:00', coverage_by_role: {} },
    timezone: 'Asia/Riyadh', can_manage: true, current_version: 2, task_types: [], roles: [],
  } as unknown as SalesCatalogState;
  api.load.mockResolvedValue(state);
  api.versions.mockResolvedValue([{ id: 1, saved_at: '2026-11-19T08:00:00Z' }, { id: 2, saved_at: '2026-11-19T09:00:00Z' }]);
  api.restore.mockRejectedValueOnce(new Error('42501 permission denied: private database detail')).mockResolvedValueOnce({ ...state, current_version: 3 });
  await act(async () => { renderer = create(<SalesNextActions selectedType={null} onSelectType={() => undefined} />); });
  await click(root().find((n) => n.type === 'button' && text(n) === 'Restore'));
  expect(api.restore).not.toHaveBeenCalled();
  await click(danger());
  expect(confirmation()).toBeTruthy();
  const alert = confirmation().findByProps({ className: 'standard-failure-banner' });
  expect(text(alert)).toContain('permission');
  expect(text(alert)).not.toMatch(/42501|private database/);
  expect(api.versions).toHaveBeenCalledTimes(1);
  await click(danger());
  expect(api.restore).toHaveBeenNthCalledWith(2, 1, '');
  expect(api.versions).toHaveBeenCalledTimes(2);
  expect(confirmation()).toBeUndefined();
});
