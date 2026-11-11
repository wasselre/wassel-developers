import { Link } from 'react-router-dom';
import { serviceOn } from '@/lib/services';
import { PLAN_AND_USAGE_PATH, planAndUsageLabel, walletBudgetText } from './wallet';

export default function WalletBudgetNotice({ isAr, className }: { isAr: boolean; className?: string }) {
  const canTopUp = serviceOn('/api/billing/pay');
  return <span className={className}>
    {walletBudgetText(isAr, canTopUp)}
    {canTopUp && <> <Link to={PLAN_AND_USAGE_PATH} className="text-copper font-bold underline underline-offset-2">{planAndUsageLabel(isAr)}</Link></>}
  </span>;
}
