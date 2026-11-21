import { useId } from 'react';
import { standardDirection, useStandardLanguage } from './language';
import './tokens.css';
import './RangeField.css';

/** Native keyboard semantics with the same visible label, focus ring and hit area as other standard fields. */
export function RangeField({ label, value, min, max, step, valueText, minText, maxText, onChange, disabled = false }: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  valueText: string;
  minText: string;
  maxText: string;
  onChange: (value: number) => void;
  disabled?: boolean;
}) {
  const id = useId(), language = useStandardLanguage();
  return <div className="standard-range-field" dir={standardDirection(language)}>
    <label htmlFor={id}>{label}</label>
    <input id={id} type="range" min={min} max={max} step={step} value={value} aria-valuetext={valueText}
      disabled={disabled} onChange={(event) => onChange(Number(event.target.value))} />
    <div className="standard-range-field__limits" aria-hidden="true"><bdi>{minText}</bdi><bdi>{maxText}</bdi></div>
  </div>;
}
