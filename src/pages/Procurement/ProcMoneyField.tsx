import { DecimalMoneyField, decimalMoneyWords } from '@/components/ui/standard/DecimalMoneyField';
import type { TextFieldProps } from '@/components/ui/standard/Field';
import { asciiNumber } from './standardParts';

type Props = Omit<TextFieldProps, 'type' | 'inputMode'> & { inputMode?: 'decimal' };
/** Existing Procurement parsers and per-field validation remain authoritative, including four-place unit prices. */
export function ProcMoneyField({ inputMode: _inputMode, value, ...props }: Props) {
  return <DecimalMoneyField {...props} value={value} policy={{
    normalize: asciiNumber,
    validate: () => undefined,
    explain: (raw, language) => {
      const canonical = asciiNumber(raw), negative = canonical.startsWith('-'), absolute = canonical.replace(/^[+-]/, '');
      const words = decimalMoneyWords(absolute, language);
      if (words) return `${negative ? language === 'ar' ? 'سالب ' : 'minus ' : ''}${words}`;
      // Original unit-price contracts permit four decimals. Never round a valid price into a different amount.
      return /^\d+(?:\.\d{1,4})?$/.test(absolute) && Number.isFinite(Number(absolute))
        ? language === 'ar' ? `القيمة الدقيقة: ${canonical}\u00a0ر.س\u061c` : `Exact value: SAR\u00a0${canonical}` : undefined;
    },
  }} />;
}
