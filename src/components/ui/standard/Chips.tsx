import { lateWords } from './dates';
import { Num } from './Num';
import { standardDirection, useStandardLanguage } from './language';
import './tokens.css';
import './Chips.css';

export type StatusTone = 'danger' | 'success' | 'sand' | 'quiet';

/**
 * A chip is one line of 28 px (P11.1), never two. In a list its column widens to fit it, as a heading's does
 * (P13.S5.1). Only where a box cannot give it the room does its label end in «…», and the lateness stays whole
 * (P11.2). Pointing at a cut chip then shows its whole text; a chip that is whole gets no tooltip.
 */
function showWhole(event: React.PointerEvent<HTMLSpanElement>) {
  const chip = event.currentTarget;
  const parts = [...chip.children] as HTMLElement[];
  const cut = chip.scrollWidth > chip.clientWidth + 1 || parts.some((part) => part.scrollWidth > part.clientWidth + 1);
  if (cut) chip.title = parts.map((part) => part.textContent?.trim()).filter(Boolean).join(' ');
  else chip.removeAttribute('title');
}

export function StatusChip({ children, tone = 'quiet', late, className = '' }: {
  children: React.ReactNode;
  tone?: StatusTone;
  late?: number;
  className?: string;
}) {
  const language = useStandardLanguage();
  const lateness = late ? lateWords(late, language) : '';
  return (
    <span className={`standard-status-chip standard-status-chip--${tone} ${className}`.trim()} data-tone={tone} dir={standardDirection(language)} onPointerEnter={showWhole}>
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
