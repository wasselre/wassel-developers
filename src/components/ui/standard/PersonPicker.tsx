import { useEffect, useLayoutEffect, useRef } from 'react';
import { ChoiceButtons } from './ChoiceButtons';
import { FilterChip } from './Chips';
import { standardDirection, useStandardLanguage } from './language';
import { SearchPicker } from './SearchPicker';
import './tokens.css';
import './PersonPicker.css';

/**
 * Choosing whose work a board shows: the manager's board, Collections, Paid ads (the shared pieces Sales needs first,
 * after the owner approved the design-fit study on 14 Dec 2026). Moved from the Sales manager board's own person choice
 * (ManagerBoard.tsx, L3.2) so every board draws it the same way:
 *   - on a phone, one row of chips that swipes sideways inside itself, «everyone» first (L3.2, P8.3);
 *   - on a computer, up to 7 choices («everyone» included) as buttons, all visible, the current one filled (P4.1);
 *   - on a computer, more than 7 open a picker with a search box, the most recent choices first (P4.2), as a list card
 *     under the field (P4.3).
 * The current choice is always visible without opening anything (P4.5): on a phone the pressed chip is scrolled into the
 * row's view. What it shows is always the filter applied (UI-PP-1): a chosen person who is no longer in `people` (left
 * the team, out of scope) is reported back as everyone, or as the first person when there is no everyone; so pass
 * `people` once it has loaded. With fewer than two choices there is nothing to choose, and nothing is drawn. It only
 * says whose items to show: what a person may see is already decided by the database (their role's own / team / all),
 * never here.
 */
export interface PersonChoice {
  id: string;
  /** The person's name in the screen's language. */
  name: string;
}

export interface PersonPickerProps {
  /** Names the choice («الموظف»). */
  label: string;
  people: readonly PersonChoice[];
  /** The choice of no one in particular («كل من في نطاقي»), drawn first; without it one person is always chosen (the
   *  first, reported through onChange, when none is). */
  everyone?: string;
  /** The chosen person's id, or null for everyone. */
  value: string | null;
  onChange: (id: string | null) => void;
  /** Keeps this person's recent choices first in the computer's picker (P4.2), per company and signed-in person. */
  recentKey?: string;
  /** A phone: chips in one swiping row instead of buttons or a picker. */
  phone?: boolean;
  className?: string;
}

/** The value «everyone» takes inside the buttons and the picker; never a person's id. */
const EVERYONE = '';
/** P4.1: up to 7 choices show at once. */
export const PEOPLE_SHOWN_AT_ONCE = 7;

export function PersonPicker({ label, people, everyone, value, onChange, recentKey, phone = false, className = '' }: PersonPickerProps) {
  const language = useStandardLanguage();
  const row = useRef<HTMLDivElement>(null);
  const choices: PersonChoice[] = [...(everyone ? [{ id: EVERYONE, name: everyone }] : []), ...people];
  const known = value !== null && people.some((person) => person.id === value);
  // What is drawn is what the board is told (UI-PP-1, UI-PP-2): a person no longer in the list, or no one without an
  // everyone, falls back to everyone or the first person, and the board hears it at once.
  const fallback = known || (value === null && everyone) ? null : everyone ? EVERYONE : people[0]?.id ?? null;
  const current = known ? value : everyone ? EVERYONE : fallback;
  useEffect(() => {
    if (fallback !== null && people.length > 0) onChange(fallback === EVERYONE ? null : fallback);
  }, [fallback, people.length, onChange]);
  // P4.5 on a phone: the pressed chip is moved into the row's view, sideways only (never the page).
  useLayoutEffect(() => {
    const element = row.current;
    const chip = element?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!element || !chip) return;
    const box = element.getBoundingClientRect();
    const at = chip.getBoundingClientRect();
    if (at.left < box.left) element.scrollLeft -= box.left - at.left + 8;
    else if (at.right > box.right) element.scrollLeft += at.right - box.right + 8;
  }, [current, phone]);
  if (choices.length < 2) return null;
  const pick = (id: string) => onChange(id === EVERYONE ? null : id);
  const classes = `standard-person-picker ${className}`.trim();

  if (phone) {
    return (
      <div ref={row} className={`${classes} standard-person-picker--chips`} role="group" aria-label={label} dir={standardDirection(language)}>
        {choices.map((choice) => (
          <FilterChip key={choice.id === EVERYONE ? 'everyone' : `person-${choice.id}`} pressed={current === choice.id}
            // A pressed person's chip takes its filter off (P8.2): back to everyone, or kept when there is no everyone.
            onChange={(on) => pick(on || !everyone ? choice.id : EVERYONE)}>
            {choice.name}
          </FilterChip>
        ))}
      </div>
    );
  }
  if (choices.length > PEOPLE_SHOWN_AT_ONCE) {
    const chosen = choices.find((choice) => choice.id === current);
    return (
      <div className={`${classes} standard-person-picker--picker`}>
        <SearchPicker label={label} options={choices.map((choice) => ({ value: choice.id, label: choice.name }))}
          value={current ?? ''} valueLabel={chosen?.name} recentKey={recentKey} noRecent={!recentKey} onChange={pick} />
      </div>
    );
  }
  return (
    <div className={classes}>
      <ChoiceButtons label={label} options={choices.map((choice) => ({ value: choice.id, label: choice.name }))}
        value={current ?? ''} onChange={pick} />
    </div>
  );
}
