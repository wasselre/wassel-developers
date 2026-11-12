import { describe, expect, it } from 'vitest';
import { PLAN_AND_USAGE_PATH, planAndUsageLabel, walletBudgetText } from './wallet';

describe('wallet budget wording', () => {
  it('names Plan and usage once, inside the sentence, and promises automatic queue resumption', () => {
    expect(PLAN_AND_USAGE_PATH).toBe('/settings/plan');
    expect(planAndUsageLabel(false)).toBe('Plan and usage');
    expect(planAndUsageLabel(true)).toBe('الباقة والاستخدام');
    expect(walletBudgetText(false, true)).toBe('The wallet is empty. Top it up on Plan and usage; waiting work resumes by itself.');
    expect(walletBudgetText(true, true)).toBe('المحفظة فارغة. اشحنها من الباقة والاستخدام؛ تُستأنف الأعمال المنتظرة تلقائيًا.');
  });

  it('says the balance is low for a wallet that is not yet empty', () => {
    expect(walletBudgetText(false, true, true)).toBe('The wallet balance is low. Top it up on Plan and usage; waiting work resumes by itself.');
    expect(walletBudgetText(true, true, true)).toBe('رصيد المحفظة منخفض. اشحنها من الباقة والاستخدام؛ تُستأنف الأعمال المنتظرة تلقائيًا.');
  });

  it('asks Wassel when the payment service is unavailable', () => {
    expect(walletBudgetText(false, false)).toBe('The wallet is empty. Ask Wassel to top up the wallet. Waiting work resumes by itself.');
    expect(walletBudgetText(true, false)).toBe('المحفظة فارغة. اطلب من وصل شحن المحفظة. تُستأنف الأعمال المنتظرة تلقائيًا.');
  });

  it('asks a person who cannot pay to ask an admin', () => {
    expect(walletBudgetText(false, false, false, false)).toBe('The wallet is empty. Ask an admin to top it up. Waiting work resumes by itself.');
    expect(walletBudgetText(true, false, false, false)).toBe('المحفظة فارغة. اطلب من أحد المشرفين شحنها. تُستأنف الأعمال المنتظرة تلقائيًا.');
    expect(walletBudgetText(false, true, false, false)).not.toContain('Top it up');
  });
});
