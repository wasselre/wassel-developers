import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { standardDirection, useStandardLanguage } from './language';
import './tokens.css';
import './ChoiceButtons.css';

export interface ChoiceOption {
  value: string;
  label: string;
  disabled?: boolean;
}

interface ChoiceButtonsBase {
  label: string;
  options: ChoiceOption[];
}

export type ChoiceButtonsProps = ChoiceButtonsBase & (
  | { multiple?: false; value: string; onChange: (value: string) => void }
  | { multiple: true; value: string[]; onChange: (value: string[]) => void }
);

export function ChoiceButtons(props: ChoiceButtonsProps) {
  const { label, options } = props;
  const language = useStandardLanguage();
  const buttons = useRef<Array<HTMLButtonElement | null>>([]);
  const firstEnabled = options.findIndex((option) => !option.disabled);
  const selectedSingle = !props.multiple && options.some((option) => option.value === props.value && !option.disabled)
    ? props.value
    : options[firstEnabled]?.value;
  const [activeValue, setActiveValue] = useState(selectedSingle ?? '');

  useEffect(() => {
    if (import.meta.env.DEV && options.length > 7) {
      console.error('ChoiceButtons: use SearchPicker when there are more than 7 options.');
    }
  }, [options.length]);

  const choose = (option: ChoiceOption) => {
    if (option.disabled) return;
    if (props.multiple) {
      const selected = props.value.includes(option.value);
      props.onChange(selected
        ? props.value.filter((value) => value !== option.value)
        : [...props.value, option.value]);
    } else {
      props.onChange(option.value);
    }
  };
  const selected = (option: ChoiceOption) => props.multiple
    ? props.value.includes(option.value)
    : props.value === option.value;
  const focusOption = (index: number) => {
    const option = options[index];
    if (!option) return;
    setActiveValue(option.value);
    buttons.current[index]?.focus();
    if (!props.multiple) choose(option);
  };
  const keydown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let next = index;
    if (event.key === 'Home') next = firstEnabled;
    else if (event.key === 'End') next = options.length - 1;
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') next = index + 1;
    else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') next = index - 1;
    else return;
    event.preventDefault();
    const direction = next < index ? -1 : 1;
    while (next >= 0 && next < options.length) {
      if (!options[next]?.disabled) {
        focusOption(next);
        return;
      }
      next += direction;
    }
  };

  return (
    <div
      className="standard-choice-buttons"
      role={props.multiple ? 'group' : 'radiogroup'}
      aria-label={label}
      dir={standardDirection(language)}
    >
      {options.map((option, index) => (
        <button
          key={option.value}
          ref={(element) => { buttons.current[index] = element; }}
          type="button"
          role={props.multiple ? undefined : 'radio'}
          aria-checked={props.multiple ? undefined : selected(option)}
          aria-pressed={props.multiple ? selected(option) : undefined}
          disabled={option.disabled}
          tabIndex={props.multiple
            ? option.disabled ? -1 : 0
            : (selectedSingle ?? activeValue) === option.value ? 0 : -1}
          className="standard-choice-buttons__choice"
          onFocus={() => setActiveValue(option.value)}
          onKeyDown={(event) => keydown(event, index)}
          onClick={() => choose(option)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
