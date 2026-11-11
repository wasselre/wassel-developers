import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/stores/appStore', async () => (await import('./planTestUtils')).appStoreModule);
vi.mock('@/lib/access/useAccess', async () => (await import('./planTestUtils')).accessModule);
vi.mock('@/lib/services', async () => (await import('./planTestUtils')).servicesModule);
vi.mock('@/hooks/usePermission', async () => (await import('./planTestUtils')).permissionModule);
vi.mock('@/components/ui/Modal', async () => (await import('./planTestUtils')).modalModule);

import PlanUsagePage from './PlanUsagePage';
import { hasButton, makeApi, renderPlan, resetPlanTestEnvironment, summary, subscriptions, testEnvironment, text, usage } from './planTestUtils';

beforeEach(resetPlanTestEnvironment);

describe('Plan page tabs', () => {
  it('shows only tabs whose page keys are present and hides the optional editions tab until its grant exists', async () => {
    testEnvironment.pages = { settings_plan: true, settings_plan_contents: true };
    const api = makeApi({ summary: vi.fn().mockResolvedValue(summary) });
    const renderer = await renderPlan(<PlanUsagePage api={api} />, '/settings/plan?tab=usage');
    expect(hasButton(renderer, 'Overview')).toBe(true);
    for (const label of ['Subscriptions', 'Usage', 'Storage', 'Statements', 'Settings', "What's in your plan"]) {
      expect(renderer.root.findAll((node) => node.type === 'button' && node.props.role === 'tab' && node.children.includes(label))).toHaveLength(0);
    }
    expect(text(renderer)).toContain('Available');
  });

  it('opens the requested accessible tab and its own data', async () => {
    testEnvironment.pages = { settings_plan: true, settings_plan_usage: true };
    const api = makeApi({ usage: vi.fn().mockResolvedValue(usage) });
    const renderer = await renderPlan(<PlanUsagePage api={api} />, '/settings/plan?tab=usage');
    expect(buttonSelected(renderer, 'Usage')).toBe(true);
    expect(api.usage).toHaveBeenCalled();
    expect(text(renderer)).toContain('Usage by service');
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
});

function buttonSelected(renderer: Parameters<typeof hasButton>[0], label: string): boolean {
  return renderer.root.findAll((node) => node.type === 'button' && node.props.role === 'tab' && node.children.includes(label)).some((node) => node.props['aria-selected'] === true);
}
