import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type MouseEventHandler, type ReactNode } from 'react';
import { Check } from 'lucide-react';
import './tokens.css';
import './Button.css';

export type ButtonTone = 'main' | 'secondary' | 'quiet' | 'danger';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  tone?: ButtonTone;
  busy?: boolean;
  disabledReason?: string;
  icon?: ReactNode;
  fullWidth?: boolean;
  result?: 'saved';
  onResultEnd?: () => void;
}

export function Button({
  tone = 'main',
  busy = false,
  disabledReason,
  icon,
  fullWidth = false,
  result,
  onResultEnd,
  type = 'button',
  disabled = false,
  children,
  className = '',
  onClick,
  'aria-describedby': describedBy,
  ...props
}: ButtonProps) {
  const reasonId = useId();
  const reason = disabledReason?.trim();
  const [showResult, setShowResult] = useState(false);
  const resultEnd = useRef(onResultEnd);
  resultEnd.current = onResultEnd;
  const isDisabled = disabled || busy || Boolean(reason);
  const classes = [
    'standard-button',
    `standard-button--${tone}`,
    fullWidth && 'standard-button--full',
    busy && 'standard-button--busy',
    className,
  ].filter(Boolean).join(' ');

  useEffect(() => {
    if (result !== 'saved') {
      setShowResult(false);
      return;
    }
    setShowResult(true);
    const timer = window.setTimeout(() => {
      setShowResult(false);
      resultEnd.current?.();
    }, 2000);
    return () => window.clearTimeout(timer);
  }, [result]);

  const handleClick: MouseEventHandler<HTMLButtonElement> = (event) => {
    if (isDisabled) {
      event.preventDefault();
      return;
    }
    onClick?.(event);
  };

  return (
    <span className={`standard-button-wrap${fullWidth ? ' standard-button-wrap--full' : ''}`}>
      <button
        {...props}
        type={type}
        className={classes}
        disabled={isDisabled}
        aria-busy={busy || undefined}
        aria-describedby={[describedBy, reason && reasonId].filter(Boolean).join(' ') || undefined}
        aria-live="polite"
        data-tone={tone}
        data-result={showResult ? 'saved' : undefined}
        onClick={handleClick}
      >
        <span className="standard-button__content" aria-hidden={showResult || undefined}>
          {icon && <span className="standard-button__icon" aria-hidden="true">{icon}</span>}
          <span>{children}</span>
        </span>
        <span className="standard-button__result" aria-hidden={!showResult}>
          <Check aria-hidden="true" />
          <span>تم الحفظ</span>
        </span>
        {busy && <span className="standard-button__spinner" aria-hidden="true" />}
      </button>
      {reason && <span id={reasonId} className="standard-button__reason">{reason}</span>}
    </span>
  );
}

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  label: string;
  icon: ReactNode;
  tone?: 'quiet' | 'danger';
}

export function IconButton({
  label,
  icon,
  tone = 'quiet',
  type = 'button',
  className = '',
  ...props
}: IconButtonProps) {
  return (
    <button
      {...props}
      type={type}
      aria-label={label}
      className={`standard-button standard-button--${tone} standard-icon-button ${className}`.trim()}
      data-tone={tone}
    >
      <span className="standard-button__icon" aria-hidden="true">{icon}</span>
    </button>
  );
}
