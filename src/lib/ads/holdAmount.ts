/** The wallet hold before a Wassel-paid campaign turns on: budget × (1 + fee), to the halala. Platform-neutral. */
export function exactHoldAmount(budget: number, feePct: number): string {
  return (Math.round((budget * (1 + feePct / 100) + Number.EPSILON) * 100) / 100).toFixed(2);
}

/** Wassel's fee on that budget, the same rounding, so fee + budget always equals the hold shown. */
export function exactFeeAmount(budget: number, feePct: number): string {
  return (Math.round((Number(exactHoldAmount(budget, feePct)) - budget + Number.EPSILON) * 100) / 100).toFixed(2);
}
