import { lateWords } from './dates';
import { Num } from './Num';
import { standardDirection, useStandardLanguage } from './language';
import './tokens.css';
import './Chips.css';

export type StatusTone = 'danger' | 'success' | 'sand' | 'quiet';

export function StatusChip({ children, tone = 'quiet', late, className = '' }: {
  children: React.ReactNode;
  tone?: StatusTone;
  late?: number;
  className?: string;
}) {
  const language = useStandardLanguage();
  const lateness = late ? lateWords(late, language) : '';
  return (
    <span className={`standard-status-chip standard-status-chip--${tone} ${className}`.trim()} data-tone={tone} dir={standardDirection(language)}>
      <span>{children}</span>
      {lateness && <Num className="standard-status-chip__late">{lateness}</Num>}
    </span>
  );
}

export function FilterChip({ children, pressed, onChange, disabled = false, className = '' }: {
  children: React.ReactNode;
  pressed: boolean;
  onChange: (pressed: boolean) => void;
  disabled?: boolean;
  className?: string;
}) {
  const language = useStandardLanguage();
  return (
    <button
      type="button"
      className={`standard-filter-chip ${className}`.trim()}
      aria-pressed={pressed}
      disabled={disabled}
      dir={standardDirection(language)}
      onClick={() => onChange(!pressed)}
    >
      {children}
    </button>
  );
}
