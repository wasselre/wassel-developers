import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { TextField, type TextFieldProps } from './Field';
import { latinDigits, riyalAffix } from './format';
import { amountInWords } from './money';
import { useStandardLanguage } from './language';

export interface DecimalMoneyPolicy {
  /** Explicit compatibility for an existing business parser/validator. Default cent semantics stay unchanged. */
  normalize: (raw: string) => string;
  validate: (value: string) => string | undefined;
  explain?: (value: string, language: 'ar' | 'en') => ReactNode;
}
interface Props extends Omit<TextFieldProps, 'value' | 'onChange' | 'type' | 'inputMode' | 'inputRef' | 'suffix' | 'support' | 'dir'> {
  /** Canonical numeric text. Keeping it as text preserves valid cents and a partially entered decimal point. */
  value: string;
  onChange: (value: string) => void;
  policy?: DecimalMoneyPolicy;
}
function canonical(raw: string): string {
  const latin = latinDigits(raw).replace(/\u066c/g, ',').replace(/\u066b/g, '.');
  // A malformed group such as 1,23 stays invalid. Never turn an ambiguous decimal into 123.
  return /^[+-]?\d{1,3}(?:,\d{3})+(?:\.\d*)?$/.test(latin) ? latin.replace(/,/g, '') : latin;
}
function grouped(value: string): string {
  const match = /^([+-]?)(\d*)(\.\d*)?$/.exec(value);
  return match ? match[1] + (match[2] ?? '').replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (match[3] ?? '') : value;
}
export function decimalMoneyWords(value: string, language: 'ar' | 'en'): string | undefined {
  const ar = language === 'ar', parts = /^\+?(\d*)(?:\.(\d*))?$/.exec(value), whole = Number(parts?.[1] || 0), fraction = (parts?.[2] ?? '').replace(/0+$/, ''), cents = Number(fraction.padEnd(2, '0') || 0);
  return value && parts && fraction.length <= 2 && Number.isSafeInteger(whole) && whole >= 0 && whole <= 999999999999
    ? `${amountInWords(whole, language)}${cents ? ` ${ar ? 'و' : 'and'} ${cents} ${ar ? 'هللة' : 'halalas'}` : ''}` : undefined;
}
/** Financial amounts with valid cents. The existing whole-riyal MoneyField and its R1-04 behavior are unchanged. */
export function DecimalMoneyField({ value, onChange, name, validate, policy, ...props }: Props) {
  const language = useStandardLanguage(), ar = language === 'ar', input = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null), caret = useRef<number | null>(null), [edit, setEdit] = useState(0);
  const formatted = grouped(value), words = policy?.explain ? policy.explain(value, language) : decimalMoneyWords(value, language);
  useLayoutEffect(() => {
    if (caret.current === null || !input.current || typeof document === 'undefined' || document.activeElement !== input.current) return;
    const wanted = caret.current; caret.current = null; let seen = 0, at = 0;
    for (; at < formatted.length && seen < wanted; at++) if (formatted[at] !== ',') seen++;
    input.current.setSelectionRange(at, at);
  }, [formatted, edit]);
  const invalid = () => {
    const specific = validate?.(value); if (specific) return specific;
    if (policy) return policy.validate(value);
    const amount = Number(value);
    return value && (!Number.isFinite(amount) || Math.abs(amount * 100 - Math.round(amount * 100)) > .000001)
      ? ar ? 'أدخل مبلغاً صحيحاً، بمنزلتين عشريتين كحد أقصى.' : 'Enter a valid amount with at most two decimal places.' : undefined;
  };
  return <><TextField {...props} inputRef={input} value={formatted} validate={invalid} type="text" inputMode="decimal" dir="ltr" {...riyalAffix(ar ? 'ar' : 'en')} support={words}
    onChange={(raw, event) => { const at = event?.target.selectionStart ?? raw.length; caret.current = raw.slice(0, at).replace(/[,\u066c]/g, '').length; setEdit((n) => n + 1); onChange((policy?.normalize ?? canonical)(raw)); }} />
    {name && <input type="hidden" name={name} value={value} disabled={props.disabled} />}</>;
}
