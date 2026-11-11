export const PLAN_AND_USAGE_PATH = '/settings/plan';

export function planAndUsageLabel(isAr: boolean): string {
  return isAr ? 'الباقة والاستخدام' : 'Plan and usage';
}

export function walletBudgetText(isAr: boolean, canTopUp: boolean): string {
  if (isAr) {
    return canTopUp
      ? 'المحفظة فارغة. اشحنها من صفحة الباقة؛ تستأنف الأعمال المنتظرة تلقائيًا.'
      : 'المحفظة فارغة. اطلب من وصل شحن المحفظة. تستأنف الأعمال المنتظرة تلقائيًا.';
  }
  return canTopUp
    ? 'The wallet is empty. Top it up on the Plan and usage page; waiting work resumes by itself.'
    : 'The wallet is empty. Ask Wassel to top up the wallet. Waiting work resumes by itself.';
}
