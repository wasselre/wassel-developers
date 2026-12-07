/** A money amount without its unit, for a value whose label carries «(ريال)» (P13.S3.3, S5.4). Undefined when unknown. */
export const plainAmount = (value: unknown): string | undefined => {
  const n = Number(value);
  return value === null || value === undefined || value === '' || !Number.isFinite(n) ? undefined : n.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 });
};
