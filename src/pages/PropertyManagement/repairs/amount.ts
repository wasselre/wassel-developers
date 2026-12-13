import { amountOnly } from '@/components/ui/standard/format';

/** A money amount without its unit, for a value whose label carries «(ر.س)» (P13.S3.3, S5.4). Undefined when unknown. */
export const plainAmount = (value: unknown): string | undefined => {
  const n = Number(value);
  return value === null || value === undefined || value === '' || !Number.isFinite(n) ? undefined : amountOnly(n);
};
