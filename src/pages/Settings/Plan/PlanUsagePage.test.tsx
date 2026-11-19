import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/stores/appStore', async () => (await import('./planTestUtils')).appStoreModule);
vi.mock('@/components/ui/standard/SearchPicker', async () => (await import('./planTestUtils')).searchModule);
vi.mock('@/components/ui/standard/Overlay', async () => (await import('./planTestUtils')).overlayModule);
vi.mock('@/lib/access/useAccess', async () => (await import('./planTestUtils')).accessModule);
vi.mock('@/lib/services', async () => (await import('./planTestUtils')).servicesModule);
vi.mock('@/hooks/usePermission', async () => (await import('./planTestUtils')).permissionModule);
vi.mock('@/components/ui/Modal', async () => (await import('./planTestUtils')).modalModule);

import PlanUsagePage from './PlanUsagePage';
import { hasButton, instanceText, makeApi, renderPlan, resetPlanTestEnvironment, settings, storage, storageHistory, subscriptions, summary, testEnvironment, text, usage } from './planTestUtils';

beforeEach(resetPlanTestEnvironment);

describe('Plan page tabs', () => {
  it('shows only tabs whose page keys are present and hides the optional editions tab without its grant', async () => {
    testEnvironment.pages = { settings_plan: true, settings_plan_usage: true };
    const api = makeApi({ summary: vi.fn().mockResolvedValue(summary) });
    const renderer = await renderPlan(<PlanUsagePage api={api} />, '/settings/plan');
    expect(hasButton(renderer, 'Overview')).toBe(true);
    expect(hasButton(renderer, 'Usage')).toBe(true);
    for (const label of ['Subscriptions', 'Storage', 'Statements', 'Settings', "What's in your plan"]) {
      expect(renderer.root.findAll((node) => node.type === 'button' && node.props.role === 'tab' && instanceText(node) === label)).toHaveLength(0);
    }
    expect(text(renderer)).toContain('Available');
  });

  it('opens the requested accessible tab and labels the panel with only the visible tab', async () => {
    testEnvironment.pages = { settings_plan: true, settings_plan_usage: true };
    const api = makeApi({ usage: vi.fn().mockResolvedValue(usage) });
    const renderer = await renderPlan(<PlanUsagePage api={api} />, '/settings/plan?tab=usage');
    expect(buttonSelected(renderer, 'Usage')).toBe(true);
    expect(api.usage).toHaveBeenCalled();
    expect(text(renderer)).toContain('Usage by service');
    const panel = renderer.root.find((node) => node.type === 'div' && node.props.role === 'tabpanel');
    const selectedTab = renderer.root.find((node) => node.type === 'button' && node.props.role === 'tab' && node.props['aria-selected'] === true);
    expect(panel.props['aria-labelledby']).toBe(selectedTab.props.id);
    expect(panel.props['aria-labelledby'].split(' ')).toHaveLength(1);
  });

  it('keeps subscriptions and settings behind their distinct keys', async () => {
    testEnvironment.pages = { settings_plan: true, settings_plan_subscriptions: true, settings_plan_settings: true };
    const api = makeApi({ subscriptions: vi.fn().mockResolvedValue(subscriptions) });
    const renderer = await renderPlan(<PlanUsagePage api={api} />, '/settings/plan?tab=subscriptions');
    expect(hasButton(renderer, 'Subscriptions')).toBe(true);
    expect(hasButton(renderer, 'Settings')).toBe(true);
    expect(hasButton(renderer, 'Storage')).toBe(false);
    expect(text(renderer)).toContain('Your subscriptions');
  });

  it('opens Storage first for a storage-only person without reading the billing summary', async () => {
    testEnvironment.pages = { settings_plan: true, settings_plan_storage: true };
    const api = makeApi({ summary: vi.fn(), storage: vi.fn().mockResolvedValue(storage), storageHistory: vi.fn().mockResolvedValue(storageHistory), subscriptions: vi.fn().mockResolvedValue(subscriptions) });
    const renderer = await renderPlan(<PlanUsagePage api={api} />, '/settings/plan?tab=overview');
    expect(buttonSelected(renderer, 'Storage')).toBe(true);
    expect(hasButton(renderer, 'Overview')).toBe(false);
    expect(api.summary).not.toHaveBeenCalled();
    expect(api.subscriptions).not.toHaveBeenCalled();
    expect(text(renderer)).toContain('Storage used');
  });

  it('opens Settings first for someone with only billing.manage', async () => {
    testEnvironment.pages = { settings_plan: true, settings_plan_settings: true };
    const api = makeApi({ alertSettings: vi.fn().mockResolvedValue(settings) });
    const renderer = await renderPlan(<PlanUsagePage api={api} />, '/settings/plan?tab=storage');
    expect(buttonSelected(renderer, 'Settings')).toBe(true);
    expect(hasButton(renderer, 'Overview')).toBe(false);
    expect(api.alertSettings).toHaveBeenCalled();
  });

  it('puts Overview, Statements and Storage first on a phone', async () => {
    testEnvironment.phone = true;
    testEnvironment.pages = { settings_plan: true, settings_plan_usage: true, settings_plan_subscriptions: true, settings_plan_storage: true, settings_plan_statements: true, settings_plan_settings: true };
    const renderer = await renderPlan(<PlanUsagePage api={makeApi({ summary: vi.fn().mockResolvedValue(summary) })} />);
    const mobileTabs = renderer.root.findAll((node) => node.type === 'button' && node.props.role === 'tab');
    expect(mobileTabs.map(instanceText)).toEqual(['Overview', 'Statements', 'Storage']);
    expect(hasButton(renderer, 'More')).toBe(true);
  });
});

function buttonSelected(renderer: Parameters<typeof hasButton>[0], label: string): boolean {
  return renderer.root.findAll((node) => node.type === 'button' && node.props.role === 'tab' && instanceText(node) === label).some((node) => node.props['aria-selected'] === true);
}
