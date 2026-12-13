import { number } from '@/components/ui/standard/format';

/**
 * Money inside a text that leaves the app: the management contract, the tenant's receipt and the rent reminder. These
 * keep the words they had («36,000 ريال» / "SAR 36,000") when the screens moved to «36,000.00 ر.س»: the owner reads the
 * exact wording of every text to a client before it changes, and a contract keeps the currency's name (13 December 2026).
 */
export const documentMoney = (value: number, language: 'ar' | 'en') =>
  language === 'ar' ? `${number(value)} ريال` : `SAR ${number(value)}`;
