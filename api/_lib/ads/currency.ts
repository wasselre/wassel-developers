export class CurrencyConversionError extends RangeError {
  constructor(message: string) {
    super(message);
    this.name = 'CurrencyConversionError';
  }
}

function scaledSar(value: number | string, scale: 100 | 1_000_000): number {
  if (typeof value === 'number' && (!Number.isFinite(value) || value < 0)) throw new CurrencyConversionError('SAR amount must be a finite, non-negative number.');
  const text = String(value).trim();
  const match = /^(0|[1-9]\d*)(?:\.(\d+))?$/.exec(text);
  if (!match) throw new CurrencyConversionError('SAR amount must be a non-negative decimal without exponent notation.');
  const decimals = match[2] ?? '';
  const digits = String(scale).length - 1;
  if (decimals.length > digits && /[1-9]/.test(decimals.slice(digits))) {
    throw new CurrencyConversionError(`SAR amount has more than ${digits} fractional digits.`);
  }
  const units = BigInt(match[1]!) * BigInt(scale) + BigInt((decimals.slice(0, digits) + '0'.repeat(digits)).slice(0, digits) || '0');
  if (units > BigInt(Number.MAX_SAFE_INTEGER)) throw new CurrencyConversionError('SAR amount exceeds the safe integer range.');
  return Number(units);
}

function units(value: number | bigint): bigint {
  if (typeof value === 'number' && (!Number.isSafeInteger(value) || value < 0)) throw new CurrencyConversionError('Currency units must be a non-negative safe integer.');
  if (typeof value === 'bigint' && value < 0) throw new CurrencyConversionError('Currency units must be non-negative.');
  const result = BigInt(value);
  if (result > BigInt(Number.MAX_SAFE_INTEGER)) throw new CurrencyConversionError('Currency units exceed the safe integer range.');
  return result;
}

export const sarToMinorUnits = (amountSar: number | string): number => scaledSar(amountSar, 100);
export const sarToMicroUnits = (amountSar: number | string): number => scaledSar(amountSar, 1_000_000);
export const minorUnitsToSar = (amount: number | bigint): number => Number(units(amount)) / 100;
export const microUnitsToSar = (amount: number | bigint): number => Number(units(amount)) / 1_000_000;
