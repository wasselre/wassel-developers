import { runAdsAccounts } from '../ads-accounts.mjs';

export async function planAdsAccountsOnboarding(ctx, runner = runAdsAccounts) {
  const plans = await runner({
    args: ['plan', '--company', ctx.slug],
    log: () => {},
  });
  return plans.map(plan => plan.summary).join(' ');
}

export const onboardingSteps = [{
  key: 'ads-accounts',
  label: 'Ad accounts (plan only)',
  after: 'ai-billing',
  run: async ctx => planAdsAccountsOnboarding(ctx),
}];
