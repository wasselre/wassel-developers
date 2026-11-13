import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { MarketingComplianceContext } from '@/lib/marketingCompliance/client';

const preflight = vi.hoisted(() => ({ context: null as MarketingComplianceContext | null, enabled: [] as boolean[] }));
vi.mock('../StudioWorkspace', () => ({
  useStudio: () => ({ text: (arabic: string, english: string) => `${arabic} | ${english}`, ar: true }),
}));
vi.mock('./usePreflight', () => ({
  usePreflight: ({ enabled }: { enabled: boolean }) => {
    preflight.enabled.push(enabled);
    return { context: enabled ? preflight.context : null, result: null, loading: false, error: null, reload: vi.fn(), ok: true };
  },
}));

import { useCampaignSpendCheck, type CampaignSpendCheckInput } from './CampaignSpendCheck';

// A first campaign of SAR 40,000 with no REGA licence recorded anywhere and no Wassel review.
const firstCampaign = (patch: Partial<MarketingComplianceContext> = {}): MarketingComplianceContext => ({
  kind: 'campaign', campaignId: 'campaign-1', captionText: 'افتتاح المشروع', amountSar: 40000,
  settings: { banned_phrases: [] }, ...patch,
});

function run(input: Partial<CampaignSpendCheckInput>, context = firstCampaign()) {
  preflight.context = context;
  preflight.enabled.length = 0;
  let blocked = true;
  function Probe() {
    const check = useCampaignSpendCheck({ campaignId: 'campaign-1', spends: true, amountSar: 40000, dailyBudget: false, turningOn: true, ...input });
    blocked = check.blocked;
    return <>{check.view}</>;
  }
  const html = renderToStaticMarkup(<Probe />);
  return { blocked, html };
}

describe('useCampaignSpendCheck (owner decision, 13 November 2026)', () => {
  it('lets a first campaign of SAR 40,000 be turned on with no licence and no Wassel review', () => {
    const { blocked, html } = run({});
    expect(blocked).toBe(false);
    for (const gone of ['ترخيص', 'licence', 'REGA', 'مراجعة', 'review', '/m/ad-reviews']) expect(html).not.toContain(gone);
  });

  it('keeps the wallet hold explanation and the daily-budget notice', () => {
    const { html } = run({ dailyBudget: true });
    expect(html).toContain('تُحجز الميزانية مع رسوم خدمة وصل من المحفظة');
    expect(html).toContain('An ad account your company owns pays Meta directly, and nothing is held.');
    expect(html).toContain('Wassel supports lifetime budgets only');
    expect(html).toContain('فحص قبل النشر');
  });

  it('still refuses a banned phrase in the campaign copy', () => {
    expect(run({}, firstCampaign({ captionText: 'عائد مضمون' })).blocked).toBe(true);
  });

  it('runs no check on a budget raise, as the server does, and leaves the hold to the dialog own notice', () => {
    const { blocked, html } = run({ turningOn: false }, firstCampaign({ captionText: 'عائد مضمون' }));
    expect(preflight.enabled).toEqual([false]);
    expect(blocked).toBe(false);
    // The budget dialog shows its own hold warning; this muted note would only repeat it.
    expect(html).not.toContain('تُحجز الميزانية');
    expect(html).not.toContain('فحص قبل النشر');
  });

  it('needs the Meta campaign matched to a Wassel campaign, so its spending is recorded', () => {
    const { blocked, html } = run({ campaignId: null });
    expect(blocked).toBe(true);
    expect(html).toContain('so its designs can be checked and its results linked to it');
  });
});
