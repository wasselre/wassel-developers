import { describe, expect, it, vi } from 'vitest';
vi.mock('@/lib/marketingCompliance/client', () => ({ complianceErrorText: vi.fn(), confirmCampaignRega: vi.fn(), requestReview: vi.fn() }));
import { approvalCovers } from './CampaignSpendCheck';
import type { MarketingComplianceContext } from '@/lib/marketingCompliance/client';

const context = (patch: Partial<MarketingComplianceContext>): MarketingComplianceContext => ({
  kind: 'campaign', captionText: '', settings: { first_campaign_review: true, review_threshold_sar: 5000, banned_phrases: [] }, ...patch,
});

describe('approvalCovers', () => {
  it('judges the platform budget against the approved amount', () => {
    expect(approvalCovers(context({ hasApprovedReview: true, approvedAmountSar: 40000 }), 40000)).toBe(true);
    expect(approvalCovers(context({ hasApprovedReview: true, approvedAmountSar: 40000 }), 40001)).toBe(false);
  });
  it('lets an approval without an amount cover only an amount below the threshold', () => {
    expect(approvalCovers(context({ hasApprovedReview: true, approvedAmountSar: null }), 3000)).toBe(true);
    expect(approvalCovers(context({ hasApprovedReview: true, approvedAmountSar: null }), 5000)).toBe(false);
  });
  it('covers nothing without an approval', () => {
    expect(approvalCovers(context({ hasApprovedReview: false, approvedAmountSar: null }), 10)).toBe(false);
  });
});
