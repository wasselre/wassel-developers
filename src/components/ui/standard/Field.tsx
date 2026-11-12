import { useEffect, useId, useLayoutEffect, useRef, useState, type ChangeEvent, type HTMLAttributes, type KeyboardEvent, type ReactNode, type Ref } from 'react';
import { Check } from 'lucide-react';
import { amountInWords } from './money';
import { latinDigits, number, phone, saudiPhoneE164 } from './format';
import { standardDirection, useStandardLanguage } from './language';
import './tokens.css';
import './Field.css';

export interface TextFieldProps {
  id?: string;
  name?: string;
  label: string;
  value: string;
  onChange: (value: string, event?: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => void;
  hint?: ReactNode;
  error?: string;
  validate?: (value: string) => string | undefined;
  textarea?: boolean;
  rows?: number;
  type?: 'text' | 'email' | 'search' | 'tel' | 'password' | 'url';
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
  onBlur?: () => void;
  onFocus?: () => void;
  'aria-describedby'?: string;
  inputRef?: Ref<HTMLInputElement>;
}

export function TextField({
  id: suppliedId,
  name,
  label,
  value,
  onChange,
  hint,
  error,
  validate,
  textarea = false,
  rows = 4,
  type = 'text',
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
  'aria-describedby': describedBy,
  inputRef,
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
  const currentError = validationError ?? error;
  const visibleError = blurred && !typing ? currentError : undefined;
  const descriptions = [describedBy, hint && hintId, visibleError && errorId, support && supportId].filter(Boolean).join(' ') || undefined;
  const shared = {
    id,
    name,
    value,
    placeholder,
    disabled,
    required,
    readOnly,
    autoComplete,
    inputMode,
    maxLength,
    dir,
    'aria-invalid': visibleError ? true : undefined,
    'aria-describedby': descriptions,
    onFocus: () => onFocus?.(),
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      setTyping(true);
      onChange(event.target.value, event);
    },
    onBlur: () => {
      setBlurred(true);
      setTyping(false);
      setValidationError(validate?.(value));
      onBlur?.();
    },
  };

  return (
    <div className={`standard-field ${className}`.trim()} dir={standardDirection(language)}>
      <div className={`standard-field__box${value ? ' standard-field__box--filled' : ''}${visibleError ? ' standard-field__box--error' : ''}${textarea ? ' standard-field__box--textarea' : ''}`}>
        <label htmlFor={id}>{label}{required && <span aria-hidden="true"> *</span>}</label>
        {prefix && <span className="standard-field__affix standard-field__affix--prefix">{prefix}</span>}
        {textarea
          ? <textarea {...shared} id={id} rows={rows} className="standard-field__input standard-field__textarea" />
          : <input {...shared} ref={inputRef} id={id} type={type} className="standard-field__input" />}
        {suffix && <span className="standard-field__affix standard-field__affix--suffix">{suffix}</span>}
      </div>
      {hint && <p id={hintId} className="standard-field__hint">{hint}</p>}
      {visibleError && <p id={errorId} className="standard-field__error" role="alert">{visibleError}</p>}
      {support && <div id={supportId} className="standard-field__support">{support}</div>}
    </div>
  );
}

export interface PhoneFieldProps extends Omit<TextFieldProps, 'value' | 'onChange' | 'type' | 'prefix' | 'dir' | 'inputMode'> {
  value: string;
  onChange: (e164: string) => void;
}

function partialPhone(value: string) {
  const local = value.startsWith('05') ? value : value.startsWith('5') ? `0${value}` : value;
  return `${local.slice(0, 3)}${local.length > 3 ? ` ${local.slice(3, 6)}` : ''}${local.length > 6 ? ` ${local.slice(6, 10)}` : ''}`;
}

export function PhoneField({ value, onChange, validate, ...props }: PhoneFieldProps) {
  const [display, setDisplay] = useState(() => value ? phone(value) : '');
  const previousValue = useRef(value);
  useEffect(() => {
    if (value === previousValue.current) return;
    previousValue.current = value;
    if (saudiPhoneE164(display) !== value) setDisplay(value ? phone(value) : '');
  }, [display, value]);

  return (
    <TextField
      {...props}
      type="tel"
      inputMode="tel"
      dir="ltr"
      autoComplete={props.autoComplete ?? 'tel-national'}
      prefix={<bdi dir="ltr">+966</bdi>}
      value={display}
      validate={validate ? (formatted) => validate(saudiPhoneE164(formatted)) : undefined}
      onChange={(raw) => {
        let digits = latinDigits(raw).replace(/\D/g, '');
        if (digits.startsWith('00966')) digits = digits.slice(5);
        else if (digits.startsWith('966')) digits = digits.slice(3);
        if (digits.startsWith('5')) digits = `0${digits}`;
        digits = digits.slice(0, 10);
        setDisplay(partialPhone(digits));
        onChange(saudiPhoneE164(digits));
      }}
    />
  );
}

export interface MoneyFieldProps extends Omit<TextFieldProps, 'value' | 'onChange' | 'type' | 'suffix' | 'support' | 'dir' | 'inputMode' | 'validate'> {
  value: number | null;
  onChange: (value: number | null) => void;
  validate?: (value: number | null) => string | undefined;
}

/** Digits typed for an amount: Arabic-Indic digits become Latin, and anything after a decimal mark is dropped (R1-04). */
export function moneyDigits(raw: string) {
  const whole = latinDigits(raw).split(/[.\u066B]/)[0] ?? '';
  return whole.replace(/\D/g, '').replace(/^0+(?=\d)/, '').slice(0, 12);
}

function caretAfterDigits(formatted: string, digits: number) {
  if (digits <= 0) return 0;
  let seen = 0;
  for (let index = 0; index < formatted.length; index += 1) {
    if (/\d/.test(formatted[index]!)) seen += 1;
    if (seen === digits) return index + 1;
  }
  return formatted.length;
}

export function MoneyField({ value, onChange, validate, ...props }: MoneyFieldProps) {
  const language = useStandardLanguage();
  const input = useRef<HTMLInputElement>(null);
  const caret = useRef<number | null>(null);
  const [edit, setEdit] = useState(0);
  const formatted = value === null ? '' : number(value, 0);

  // Separators are rewritten after each key; the caret goes back after the same number of digits (UI-B3-03).
  useLayoutEffect(() => {
    const digits = caret.current;
    caret.current = null;
    const element = input.current;
    if (digits === null || !element || document.activeElement !== element) return;
    const position = caretAfterDigits(formatted, digits);
    element.setSelectionRange(position, position);
  }, [edit, formatted]);

  return (
    <TextField
      {...props}
      inputRef={input}
      type="text"
      inputMode="numeric"
      dir="ltr"
      suffix={language === 'ar' ? 'ريال' : 'SAR'}
      value={formatted}
      support={value !== null ? amountInWords(value, language) : undefined}
      validate={validate ? (text) => validate(text ? Number(moneyDigits(text)) : null) : undefined}
      onChange={(raw, event) => {
        const digits = moneyDigits(raw);
        const at = event?.target.selectionStart;
        if (typeof at === 'number') {
          const before = moneyDigits(raw.slice(0, at)).length;
          caret.current = Math.min(before, digits.length);
        }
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
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') next = index + 1;
    else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') next = index - 1;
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
  label: string;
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
