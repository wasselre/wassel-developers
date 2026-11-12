import { describe, expect, it, vi } from 'vitest';

const runner = vi.hoisted(() => vi.fn(async () => [{ summary: 'Six platform plans; nothing was sent or written.' }]));
vi.mock('./ads-accounts.mjs', () => ({ runAdsAccounts: runner }));

const { onboardingSteps, planAdsAccountsOnboarding } = await import('./lib/adsOnboarding.mjs');

describe('ads account onboarding', () => {
  it('always plans and never executes even when onboarding itself is not a dry-run', async () => {
    const step = onboardingSteps[0];
    expect(step).toMatchObject({ key: 'ads-accounts', label: 'Ad accounts (plan only)', after: 'ai-billing' });
    await expect(step.run({ slug: 'example', dryRun: false })).resolves.toContain('nothing was sent or written');
    expect(runner).toHaveBeenCalledWith({ args: ['plan', '--company', 'example'], log: expect.any(Function) });
    const { args } = runner.mock.calls.at(-1)[0];
    expect(args[0]).toBe('plan');
    expect(args).not.toContain('--execute');
    expect(args).not.toContain('apply');
  });

  it('returns the safe plan summary', async () => {
    const customRunner = vi.fn(async () => [{ summary: 'First plan.' }, { summary: 'Second plan.' }]);
    await expect(planAdsAccountsOnboarding({ slug: 'example', dryRun: true }, customRunner)).resolves.toBe('First plan. Second plan.');
  });
});
