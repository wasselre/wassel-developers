export const PLAN_AND_USAGE_PATH = '/settings/plan';

export function planAndUsageLabel(isAr: boolean): string {
  return isAr ? 'الباقة والاستخدام' : 'Plan and usage';
}

export function walletBudgetText(isAr: boolean, canTopUp: boolean, low = false, canPay = true): string {
  const balance = isAr
    ? low ? 'رصيد المحفظة منخفض.' : 'المحفظة فارغة.'
    : low ? 'The wallet balance is low.' : 'The wallet is empty.';
  // Someone who cannot pay is never sent to the top-up, even when the payment service is on.
  const next = !canPay
    ? isAr ? 'اطلب من أحد المشرفين شحنها. تُستأنف الأعمال المنتظرة تلقائيًا.' : 'Ask an admin to top it up. Waiting work resumes by itself.'
    : canTopUp
      ? isAr
        ? `اشحنها من ${planAndUsageLabel(isAr)}؛ تُستأنف الأعمال المنتظرة تلقائيًا.`
        : `Top it up on ${planAndUsageLabel(isAr)}; waiting work resumes by itself.`
      : isAr ? 'اطلب من وصل شحن المحفظة. تُستأنف الأعمال المنتظرة تلقائيًا.' : 'Ask Wassel to top up the wallet. Waiting work resumes by itself.';
  return `${balance} ${next}`;
}
