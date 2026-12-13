import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent, type FocusEvent, type HTMLAttributes, type KeyboardEvent, type ReactNode, type Ref } from 'react';
import { Check } from 'lucide-react';
import { amountInWords } from './money';
import { COUNTRY_CODES, DEFAULT_COUNTRY_CODE, normalizePhone, splitPhone } from '@/lib/phone';
import { latinDigits, number, riyalAffix } from './format';
import { SearchPicker, type SearchOption } from './SearchPicker';
import { standardDirection, useStandardLanguage } from './language';
import './tokens.css';
import './Field.css';

interface FieldCheck {
  check: () => string | undefined;
  focus: () => void;
}

interface FormContextValue {
  register: (id: string, field: FieldCheck) => () => void;
}

const FormContext = createContext<FormContextValue | null>(null);

export interface StandardFormHandle {
  /** Shows every box's error at once and focuses the first invalid box; true when the form can be saved (G8). */
  check: () => boolean;
  /** For StandardForm. */
  context: FormContextValue;
}

/** A form whose save can show all errors, including boxes nobody has touched yet (P7.4, UI-B3-09). */
export function useStandardForm(): StandardFormHandle {
  const fields = useRef(new Map<string, FieldCheck>());
  const order = useRef<string[]>([]);
  const register = useCallback((id: string, field: FieldCheck) => {
    fields.current.set(id, field);
    if (!order.current.includes(id)) order.current.push(id);
    return () => {
      fields.current.delete(id);
      order.current = order.current.filter((key) => key !== id);
    };
  }, []);
  const context = useMemo(() => ({ register }), [register]);
  const check = useCallback(() => {
    let first: FieldCheck | null = null;
    for (const id of order.current) {
      const field = fields.current.get(id);
      if (field && field.check() && !first) first = field;
    }
    first?.focus();
    return !first;
  }, []);
  return useMemo(() => ({ check, context }), [check, context]);
}

/** Provides the form to its boxes; submitting (Enter in a box) checks first and calls onSubmit only when valid. */
export function StandardForm({ form, onSubmit, children, className = '' }: {
  form: StandardFormHandle;
  onSubmit?: () => void;
  children: ReactNode;
  className?: string;
}) {
  return (
    <FormContext.Provider value={form.context}>
      <form
        className={className || undefined}
        noValidate
        onSubmit={(event: FormEvent<HTMLFormElement>) => {
          event.preventDefault();
          if (form.check()) onSubmit?.();
        }}
      >
        {children}
      </form>
    </FormContext.Provider>
  );
}

/**
 * The boxes of a short form that lives inside another form (a quick add inside a picker): the same "show every error on
 * save" check as StandardForm, without a nested <form> element, which HTML does not allow.
 */
export function StandardFieldGroup({ form, children, className = '' }: {
  form: StandardFormHandle;
  children: ReactNode;
  className?: string;
}) {
  return (
    <FormContext.Provider value={form.context}>
      <div role="group" className={className || undefined}>{children}</div>
    </FormContext.Provider>
  );
}

export interface TextFieldProps {
  id?: string;
  name?: string;
  label: string;
  /** Keep the label for screen readers only, through the shared `standard-visually-hidden` class (for a search box
   * whose icon and placeholder already say what it is, such as the list bar's search). */
  hideLabel?: boolean;
  value: string;
  onChange: (value: string, event?: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => void;
  hint?: ReactNode;
  error?: string;
  validate?: (value: string) => string | undefined;
  textarea?: boolean;
  rows?: number;
  type?: 'text' | 'email' | 'search' | 'tel' | 'password' | 'url' | 'number';
  min?: number | string;
  max?: number | string;
  step?: number | string;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  readOnly?: boolean;
  autoComplete?: string;
  inputMode?: HTMLAttributes<HTMLInputElement>['inputMode'];
  maxLength?: number;
  dir?: 'ltr' | 'rtl' | 'auto';
  prefix?: ReactNode;
  suffix?: ReactNode;
  support?: ReactNode;
  className?: string;
  onBlur?: (event: FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => void;
  onFocus?: (event: FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => void;
  onKeyDown?: (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => void;
  autoFocus?: boolean;
  'aria-describedby'?: string;
  /** The input, or the text area when `textarea` is set (so a sheet's initial-focus mark reaches either). */
  inputRef?: Ref<HTMLInputElement | HTMLTextAreaElement>;
  /** Draws the prefix, the input and the suffix as one group in this direction ("+966 050 000 1234"). */
  groupDir?: 'ltr' | 'rtl';
  /** Writes «اختياري» / "Optional" inside the empty box (rule B), unless a placeholder is given. */
  optional?: boolean;
}

export function TextField({
  id: suppliedId,
  name,
  label,
  hideLabel = false,
  value,
  onChange,
  hint,
  error,
  validate,
  textarea = false,
  rows = 4,
  type = 'text',
  min,
  max,
  step,
  placeholder,
  disabled = false,
  required = false,
  readOnly = false,
  autoComplete,
  inputMode,
  maxLength,
  dir,
  prefix,
  suffix,
  support,
  className = '',
  onBlur,
  onFocus,
  onKeyDown,
  autoFocus,
  'aria-describedby': describedBy,
  inputRef,
  groupDir,
  optional = false,
}: TextFieldProps) {
  const generatedId = useId();
  const id = suppliedId ?? generatedId;
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const supportId = `${id}-support`;
  const language = useStandardLanguage();
  const [blurred, setBlurred] = useState(false);
  const [typing, setTyping] = useState(false);
  const [validationError, setValidationError] = useState<string>();
  const form = useContext(FormContext);
  const element = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const latest = useRef({ value, validate, error, required, label, language });
  latest.current = { value, validate, error, required, label, language };
  const setInput = useCallback((node: HTMLInputElement | HTMLTextAreaElement | null) => {
    element.current = node;
    if (typeof inputRef === 'function') inputRef(node);
    else if (inputRef) (inputRef as { current: HTMLInputElement | HTMLTextAreaElement | null }).current = node;
  }, [inputRef]);

  useEffect(() => {
    if (!form) return;
    return form.register(id, {
      check: () => {
        const current = latest.current;
        const missing = current.required && !current.value.trim()
          ? (current.language === 'ar' ? `أدخل ${current.label}` : `Enter ${current.label}`)
          : undefined;
        const next = current.validate?.(current.value) ?? missing ?? current.error;
        setValidationError(next);
        setBlurred(true);
        setTyping(false);
        return next;
      },
      focus: () => element.current?.focus(),
    });
  }, [form, id]);
  const currentError = validationError ?? error;
  const visibleError = blurred && !typing ? currentError : undefined;
  const descriptions = [describedBy, hint && hintId, visibleError && errorId, support && supportId].filter(Boolean).join(' ') || undefined;
  const shared = {
    id,
    name,
    value,
    placeholder: placeholder ?? (optional && !required ? (language === 'ar' ? 'اختياري' : 'Optional') : undefined),
    disabled,
    required,
    readOnly,
    autoComplete,
    inputMode,
    min,
    max,
    step,
    maxLength,
    dir,
    'aria-invalid': visibleError ? true : undefined,
    'aria-describedby': descriptions,
    autoFocus,
    onKeyDown,
    onFocus: (event: FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => onFocus?.(event),
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      setTyping(true);
      onChange(event.target.value, event);
    },
    onBlur: (event: FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      setBlurred(true);
      setTyping(false);
      setValidationError(validate?.(value));
      onBlur?.(event);
    },
  };

  return (
    <div className={`standard-field ${className}`.trim()} dir={standardDirection(language)}>
      <label htmlFor={id} className={`standard-field__label${hideLabel ? ' standard-visually-hidden' : ''}`}>{label}{required && <span aria-hidden="true"> *</span>}</label>
      <div className={`standard-field__box${value ? ' standard-field__box--filled' : ''}${visibleError ? ' standard-field__box--error' : ''}${textarea ? ' standard-field__box--textarea' : ''}`}>
        {(() => {
          const content = (
            <>
              {prefix && <span className={`standard-field__affix standard-field__affix--prefix${prefix === 'SAR' ? ' riyal-unit' : ''}`}>{prefix}</span>}
              {textarea
                ? <textarea {...shared} ref={setInput} id={id} rows={rows} className="standard-field__input standard-field__textarea" />
                : <input {...shared} ref={setInput} id={id} type={type} className="standard-field__input" />}
              {suffix && <span className={`standard-field__affix standard-field__affix--suffix${suffix === 'ر.س' ? ' riyal-unit' : ''}`}>{suffix}</span>}
            </>
          );
          return groupDir ? <span className="standard-field__group" dir={groupDir}>{content}</span> : content;
        })()}
      </div>
      {hint && <p id={hintId} className="standard-field__hint">{hint}</p>}
      {visibleError && <p id={errorId} className="standard-field__error" role="alert">{visibleError}</p>}
      {support && <div id={supportId} className="standard-field__support">{support}</div>}
    </div>
  );
}

export interface PhoneFieldProps extends Omit<TextFieldProps, 'value' | 'onChange' | 'type' | 'prefix' | 'dir' | 'inputMode' | 'groupDir'> {
  /** The stored phone: E.164 from normalizePhone, a partly typed "+96605…", or ''. */
  value: string;
  /** Receives normalizePhone's E.164 once the number is long enough, the partly typed value before that, and '' only
   *  when the person empties the box. */
  onChange: (value: string) => void;
  defaultCountry?: string;
  countryLabel?: string;
}

const PHONE_TEXT = {
  ar: { country: 'الدولة', search: 'اسم الدولة أو رمزها' },
  en: { country: 'Country', search: 'Country name or code' },
} as const;

/** True for a full Saudi mobile, or at least eight digits after another country code. */
export function phoneIsComplete(value: string) {
  const e164 = normalizePhone(latinDigits(value));
  if (!e164) return false;
  if (e164.startsWith('+966')) return /^\+9665\d{8}$/.test(e164);
  const country = COUNTRY_CODES.find((item) => e164.startsWith(item.code));
  return Boolean(country) && e164.length - country!.code.length >= 7;
}

/** The national digits shown in the box: 050 000 1234 for Saudi mobiles, plain digits elsewhere. */
function nationalDisplay(code: string, digits: string) {
  if (code !== '+966') return digits;
  const local = digits.startsWith('5') ? `0${digits}` : digits;
  return `${local.slice(0, 3)}${local.length > 3 ? ` ${local.slice(3, 6)}` : ''}${local.length > 6 ? ` ${local.slice(6, 10)}` : ''}`;
}

function nationalDigits(code: string, raw: string) {
  const digits = latinDigits(raw).replace(/\D/g, '');
  return code === '+966' ? digits.slice(0, digits.startsWith('0') ? 10 : 9) : digits.slice(0, 14);
}

function phoneParts(value: string, defaultCountry: string) {
  const latin = latinDigits(value ?? '').trim();
  const { code, rest } = splitPhone(latin, defaultCountry);
  const digits = latinDigits(rest).replace(/\D/g, '');
  // splitPhone drops a Saudi trunk 0 from local input; show it again as typed.
  const local = code === '+966' && !latin.startsWith('+') && latin.replace(/\D/g, '').startsWith('0') ? `0${digits}` : digits;
  return { code, digits: local };
}

function emitted(code: string, digits: string) {
  if (!digits) return '';
  const typed = `${code}${digits}`;
  return phoneIsComplete(typed) ? normalizePhone(typed) ?? typed : typed;
}

/**
 * P7.3 / G2: the country defaults to +966 and can be changed; the box shows "+966 050 000 1234" as one left-to-right
 * group, with the +966 hidden until the box is focused or filled so it never covers the label.
 */
export function PhoneField({ value, onChange, validate, defaultCountry = DEFAULT_COUNTRY_CODE, countryLabel, className = '', ...props }: PhoneFieldProps) {
  const language = useStandardLanguage();
  const text = PHONE_TEXT[language];
  const [parts, setParts] = useState(() => phoneParts(value, defaultCountry));
  const lastEmitted = useRef(value);

  useEffect(() => {
    if (value === lastEmitted.current) return;
    lastEmitted.current = value;
    setParts(phoneParts(value, defaultCountry));
  }, [defaultCountry, value]);

  const emit = (code: string, digits: string) => {
    setParts({ code, digits });
    const next = emitted(code, digits);
    lastEmitted.current = next;
    onChange(next);
  };

  const options: SearchOption[] = COUNTRY_CODES.map((country) => ({
    value: country.code,
    label: language === 'ar' ? country.name_ar : country.name_en,
    description: country.code,
    keywords: `${country.name_ar} ${country.name_en} ${country.code} ${country.code.slice(1)}`,
  }));

  return (
    <div className={`standard-phone-field ${className}`.trim()} dir={standardDirection(language)}>
      <div className="standard-phone-field__country">
        <SearchPicker
          label={countryLabel ?? text.country}
          options={options}
          value={parts.code}
          recentKey="standard-phone-country"
          searchPlaceholder={text.search}
          onChange={(code) => emit(code, parts.digits)}
        />
      </div>
      <TextField
        {...props}
        className="standard-phone-field__number"
        type="tel"
        inputMode="tel"
        dir="ltr"
        groupDir="ltr"
        autoComplete={props.autoComplete ?? 'tel'}
        prefix={<span className="standard-phone-field__code">{parts.code}</span>}
        value={nationalDisplay(parts.code, parts.digits)}
        validate={validate ? () => validate(emitted(parts.code, parts.digits)) : undefined}
        onChange={(raw) => {
          const latin = latinDigits(raw).trim();
          // A pasted international number chooses its own country.
          if (latin.startsWith('+') || latin.replace(/\s/g, '').startsWith('00')) {
            const pasted = phoneParts(latin.startsWith('+') ? latin : `+${latin.replace(/\s/g, '').slice(2)}`, defaultCountry);
            emit(pasted.code, pasted.digits);
            return;
          }
          emit(parts.code, nationalDigits(parts.code, raw));
        }}
      />
    </div>
  );
}

export interface MoneyFieldProps extends Omit<TextFieldProps, 'value' | 'onChange' | 'type' | 'suffix' | 'support' | 'dir' | 'inputMode' | 'validate'> {
  value: number | null;
  onChange: (value: number | null) => void;
  validate?: (value: number | null) => string | undefined;
}

const DECIMAL_MARK = /[.\u066B]/;
/** "1.340.000": dots that each start a group of exactly three digits, at least twice, are thousands separators (O-6). */
const DOTTED_THOUSANDS = /^\s*\d{1,3}(?:\.\d{3}){2,}\s*$/;

function withoutDottedThousands(raw: string) {
  const latin = latinDigits(raw);
  return DOTTED_THOUSANDS.test(latin) ? latin.replace(/\./g, '') : latin;
}

/**
 * Digits typed for an amount: Arabic-Indic digits become Latin, dotted thousands ("1.340.000") are read as
 * separators, and anything after a decimal mark is dropped (R1-04).
 */
export function moneyDigits(raw: string) {
  const whole = withoutDottedThousands(raw).split(DECIMAL_MARK)[0] ?? '';
  return whole.replace(/\D/g, '').replace(/^0+(?=\d)/, '').slice(0, 12);
}

/** The decimal mark the person typed ('.' or '٫'), or null when the amount has none. */
export function moneyDecimalMark(raw: string) {
  const match = DECIMAL_MARK.exec(withoutDottedThousands(raw));
  return match ? match[0] : null;
}

const MONEY_TEXT = {
  ar: { wholeOnly: 'المبلغ بالريال دون كسور' },
  en: { wholeOnly: 'Whole riyals only' },
} as const;

function caretAfterDigits(formatted: string, digits: number) {
  if (digits <= 0) return 0;
  let seen = 0;
  for (let index = 0; index < formatted.length; index += 1) {
    if (/\d/.test(formatted[index]!)) seen += 1;
    if (seen === digits) return index + 1;
  }
  return formatted.length;
}

/**
 * An amount in whole riyals. Once a decimal mark is typed it stays in the box and the digits after it are ignored,
 * with a hint saying the amount is whole riyals, until the mark is deleted (R1-04); the digits never join the whole
 * number.
 */
export function MoneyField({ value, onChange, validate, hint, ...props }: MoneyFieldProps) {
  const language = useStandardLanguage();
  const text = MONEY_TEXT[language];
  const input = useRef<HTMLInputElement>(null);
  const caret = useRef<number | 'end' | null>(null);
  const [edit, setEdit] = useState(0);
  const [mark, setMark] = useState<string | null>(null);
  const formatted = `${value === null ? '' : number(value, 0)}${mark ?? ''}`;

  // Separators are rewritten after each key; the caret goes back after the same number of digits (UI-B3-03).
  // With a decimal mark it stays at the end, so a further digit can never land in the whole number.
  useLayoutEffect(() => {
    const digits = caret.current;
    caret.current = null;
    const element = input.current;
    if (digits === null || !element || document.activeElement !== element) return;
    const position = digits === 'end' ? formatted.length : caretAfterDigits(formatted, digits);
    element.setSelectionRange(position, position);
  }, [edit, formatted]);

  return (
    <TextField
      {...props}
      inputRef={input}
      type="text"
      inputMode="numeric"
      dir="ltr"
      {...riyalAffix(language)}
      value={formatted}
      hint={mark ? text.wholeOnly : hint}
      support={value !== null ? amountInWords(value, language) : undefined}
      validate={validate ? (typed) => validate(moneyDigits(typed) ? Number(moneyDigits(typed)) : null) : undefined}
      onChange={(raw, event) => {
        const digits = moneyDigits(raw);
        const typedMark = moneyDecimalMark(raw);
        const at = event?.target.selectionStart;
        if (typedMark) caret.current = 'end';
        else if (typeof at === 'number') {
          const before = moneyDigits(raw.slice(0, at)).length;
          caret.current = Math.min(before, digits.length);
        }
        setMark(typedMark);
        setEdit((count) => count + 1);
        onChange(digits ? Number(digits) : null);
      }}
    />
  );
}

export interface ChoiceCardOption {
  value: string;
  label: string;
  description?: string;
  disabled?: boolean;
}

export function ChoiceCards({ label, options, value, onChange }: {
  label: string;
  options: ChoiceCardOption[];
  value: string;
  onChange: (value: string) => void;
}) {
  const language = useStandardLanguage();
  const labelId = useId();
  const buttons = useRef<Array<HTMLButtonElement | null>>([]);
  const [active, setActive] = useState(value || options.find((option) => !option.disabled)?.value || '');
  useEffect(() => {
    if (import.meta.env.DEV && (options.length < 2 || options.length > 3)) {
      console.error('ChoiceCards: provide two or three exclusive choices.');
    }
  }, [options.length]);
  const choose = (option: ChoiceCardOption) => {
    if (!option.disabled) onChange(option.value);
  };
  const keydown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let next = index;
    if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = options.length - 1;
    // The next item is to the left in Arabic and to the right in English (R1-06).
    else if (event.key === (language === 'ar' ? 'ArrowLeft' : 'ArrowRight') || event.key === 'ArrowDown') next = index + 1;
    else if (event.key === (language === 'ar' ? 'ArrowRight' : 'ArrowLeft') || event.key === 'ArrowUp') next = index - 1;
    else return;
    event.preventDefault();
    const step = next < index ? -1 : 1;
    while (next >= 0 && next < options.length) {
      const option = options[next]!;
      if (!option.disabled) {
        setActive(option.value);
        buttons.current[next]?.focus();
        choose(option);
        return;
      }
      next += step;
    }
  };
  return (
    <div className="standard-choice-cards" dir={standardDirection(language)}>
      <span id={labelId} className="standard-choice-cards__label">{label}</span>
      <div className="standard-choice-cards__grid" role="radiogroup" aria-labelledby={labelId}>
        {options.map((option, index) => (
          <button
            key={option.value}
            ref={(element) => { buttons.current[index] = element; }}
            type="button"
            role="radio"
            aria-checked={value === option.value}
            disabled={option.disabled}
            tabIndex={(value || active) === option.value ? 0 : -1}
            className="standard-choice-cards__card"
            onFocus={() => setActive(option.value)}
            onKeyDown={(event) => keydown(event, index)}
            onClick={() => choose(option)}
          >
            <span className="standard-choice-cards__title">{option.label}</span>
            {option.description && <span className="standard-choice-cards__description">{option.description}</span>}
            <span className="standard-choice-cards__mark" aria-hidden="true">{value === option.value && <Check />}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function Switch({ id: suppliedId, label, description, checked, onChange, disabled = false }: {
  id?: string;
  label: string;
  description: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  const generatedId = useId();
  const id = suppliedId ?? generatedId;
  const language = useStandardLanguage();
  return (
    <div className="standard-switch" dir={standardDirection(language)}>
      <div className="standard-switch__copy">
        <label htmlFor={id}>{label}</label>
        <p id={`${id}-description`}>{description}</p>
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-describedby={`${id}-description`}
        className="standard-switch__control"
        disabled={disabled}
        onClick={() => onChange(!checked)}
      >
        <span className="standard-switch__thumb" aria-hidden="true" />
      </button>
    </div>
  );
}

export function Tick({ id: suppliedId, label, description, checked, onChange, disabled = false, className = '' }: {
  id?: string;
  label: ReactNode;
  description?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  className?: string;
}) {
  const generatedId = useId();
  const id = suppliedId ?? generatedId;
  const language = useStandardLanguage();
  return (
    <label htmlFor={id} className={`standard-tick ${className}`.trim()} dir={standardDirection(language)}>
      <input
        id={id}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        aria-describedby={description ? `${id}-description` : undefined}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="standard-tick__box" aria-hidden="true">{checked && <Check />}</span>
      <span className="standard-tick__copy">
        <span>{label}</span>
        {description && <span id={`${id}-description`} className="standard-tick__description">{description}</span>}
      </span>
    </label>
  );
}

export function FormRow({ children, keepTogether = false, className = '' }: {
  children: ReactNode;
  keepTogether?: boolean;
  className?: string;
}) {
  return <div className={`standard-form-row${keepTogether ? ' standard-form-row--together' : ''} ${className}`.trim()}>{children}</div>;
}
