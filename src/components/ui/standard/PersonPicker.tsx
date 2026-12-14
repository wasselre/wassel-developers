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
 * The current choice is always visible without opening anything (P4.5). With fewer than two choices there is nothing to
 * choose, and nothing is drawn. It only says whose items to show: what a person may see is already decided by the
 * database (their role's own / team / all), never here.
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
  /** The choice of no one in particular («كل من في نطاقي»), drawn first; without it one person is always chosen. */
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
  const choices: PersonChoice[] = [...(everyone ? [{ id: EVERYONE, name: everyone }] : []), ...people];
  if (choices.length < 2) return null;
  // A chosen person who is no longer in the list (left the team, out of scope) falls back to everyone.
  const current = value !== null && people.some((person) => person.id === value) ? value : everyone ? EVERYONE : null;
  const pick = (id: string) => onChange(id === EVERYONE ? null : id);
  const classes = `standard-person-picker ${className}`.trim();

  if (phone) {
    return (
      <div className={`${classes} standard-person-picker--chips`} role="group" aria-label={label} dir={standardDirection(language)}>
        {choices.map((choice) => (
          <FilterChip key={choice.id || 'everyone'} pressed={current === choice.id}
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
