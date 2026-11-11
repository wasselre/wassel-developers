import { describe, expect, it } from 'vitest';
import { PLAN_AND_USAGE_PATH, planAndUsageLabel, walletBudgetText } from './wallet';

describe('wallet budget wording', () => {
  it('names Plan and usage and promises automatic queue resumption', () => {
    expect(PLAN_AND_USAGE_PATH).toBe('/settings/plan');
    expect(planAndUsageLabel(false)).toBe('Plan and usage');
    expect(planAndUsageLabel(true)).toBe('الباقة والاستخدام');
    expect(walletBudgetText(false, true)).toBe('The wallet is empty. Top it up on the Plan and usage page; waiting work resumes by itself.');
    expect(walletBudgetText(true, true)).toBe('المحفظة فارغة. اشحنها من صفحة الباقة؛ تستأنف الأعمال المنتظرة تلقائيًا.');
  });

  it('asks Wassel when the payment service is unavailable', () => {
    expect(walletBudgetText(false, false)).toBe('The wallet is empty. Ask Wassel to top up the wallet. Waiting work resumes by itself.');
    expect(walletBudgetText(true, false)).toBe('المحفظة فارغة. اطلب من وصل شحن المحفظة. تستأنف الأعمال المنتظرة تلقائيًا.');
  });
});
