import { Link } from 'react-router-dom';
import { useCan } from '@/lib/access/useAccess';
import { serviceOn } from '@/lib/services';
import { PLAN_AND_USAGE_PATH, planAndUsageLabel, walletBudgetText } from './wallet';

export default function WalletBudgetNotice({ isAr, low = false, className }: { isAr: boolean; low?: boolean; className?: string }) {
  const canPay = useCan('technical', 'ai.billing_pay') !== 'none';
  const canTopUp = canPay && serviceOn('/api/billing/pay');
  const message = walletBudgetText(isAr, canTopUp, low, canPay);
  if (!canTopUp) return <span className={className}>{message}</span>;
  const label = planAndUsageLabel(isAr);
  const at = message.indexOf(label);
  return <span className={className}>
    {message.slice(0, at)}
    <Link to={PLAN_AND_USAGE_PATH} className="font-bold underline underline-offset-2" style={{ color: '#6B4226' }}>{label}</Link>
    {message.slice(at + label.length)}
  </span>;
}
