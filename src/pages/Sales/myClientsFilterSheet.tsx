import { useId } from 'react';
import { X } from 'lucide-react';
import type { FilterOption } from '@/pages/Clients/components/ClientsFilterBar';
import { IconButton } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import type { StandardLanguage } from '@/components/ui/standard/language';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { EMPTY_CONDITION, conditionIsActive, type FieldCondition, type FieldKey } from './lib/salesClientFilters';

/*
 * The «المزيد من التصفية» sheet on My Clients, kept simple (owner, 2026-11-16: "the how it matches field" was the
 * confusing part). A field is only its values: picking values means the client matches any of them. There is no
 * per-field matching method and no AND / OR control; every field must match.
 *
 * What an older saved view or link may still hold — "excludes", "includes all", "has a value", "has no value", or
 * "any one condition is enough" — keeps applying exactly as before. The sheet and the list's active chips name it in
 * plain words, with a ✕ to remove it, so nothing is lost or hidden.
 */

/**
 * «غير محدد» as one more value, never stored as a value: choosing it is the condition "has no value" (`empty:` in the
 * URL, as before). It is offered only on projects: a client not yet tied to any project is the one a rep acts on.
 */
export const NOT_SET = '__not_set__';
export const NOT_SET_FIELDS: ReadonlySet<FieldKey> = new Set<FieldKey>(['projects']);

export const SHEET_TEXT = {
  ar: {
    notSet: 'غير محدد',
    any: 'الكل',
    addAnother: 'أضف قيمة أخرى',
    replace: 'استبدال بقيمة',
    findValue: 'ابحث في القيم…',
    remove: (label: string) => `إزالة ${label}`,
    clearAll: 'مسح الكل',
    hideClosed: 'بدون المغلقين',
    /** A saved view's "any one condition is enough", said once. */
    anyCondition: 'يكفي أن يطابق العميل شرطاً واحداً',
    anyPreference: 'تفضيلات العميل: يكفي تفضيل واحد',
  },
  en: {
    notSet: 'Not set',
    any: 'Any',
    addAnother: 'Add another value',
    replace: 'Replace with a value',
    findValue: 'Find a value…',
    remove: (label: string) => `Remove ${label}`,
    clearAll: 'Clear all',
    hideClosed: 'Hide closed',
    anyCondition: 'Matching any one condition is enough',
    anyPreference: 'Client preferences: any one is enough',
  },
} as const;

/** True when the sheet's value chips can show the condition as it is: any of some values, or «غير محدد». */
export function isPlainCondition(c: FieldCondition, key: FieldKey): boolean {
  if (c.op === 'any') return true;
  return c.op === 'empty' && NOT_SET_FIELDS.has(key);
}

/** The values the sheet shows as chosen. An older condition the chips cannot show chooses none; it shows as its own chip. */
export function chosenValues(c: FieldCondition, key: FieldKey): string[] {
  if (c.op === 'any') return c.values;
  if (c.op === 'empty' && NOT_SET_FIELDS.has(key)) return [NOT_SET];
  return [];
}

/**
 * The condition after the person changes the chosen values. «غير محدد» and real values never apply together:
 * choosing «غير محدد» clears the values, and choosing a value clears «غير محدد». Choosing anything replaces an older
 * condition the chips could not show.
 */
export function conditionFromChoice(before: readonly string[], after: readonly string[]): FieldCondition {
  const notSetNow = after.includes(NOT_SET) && !before.includes(NOT_SET);
  if (notSetNow) return { op: 'empty', values: [] };
  const values = after.filter((value) => value !== NOT_SET);
  if (values.length) return { op: 'any', values };
  return after.includes(NOT_SET) ? { op: 'empty', values: [] } : EMPTY_CONDITION;
}

/**
 * A condition in plain words, for the list's active chip ("<field>: <words>") and the sheet's own chip:
 * "Villa, Apartment" / "not Villa" / "all of A, B" / "not set" / "any value set". Names, never ids (BW-4).
 */
export function conditionWords(c: FieldCondition, nameOf: (value: string) => string, language: StandardLanguage): string {
  const isAr = language === 'ar';
  const names = c.values.map(nameOf);
  const list = names.length > 2
    ? `${names.slice(0, 2).join(isAr ? '، ' : ', ')} +${names.length - 2}`
    : names.join(isAr ? '، ' : ', ');
  switch (c.op) {
    case 'none':
      return isAr ? `ليس ${list}` : `not ${list}`;
    case 'all':
      return isAr ? `كل من ${list}` : `all of ${list}`;
    case 'empty':
      return isAr ? 'غير محدد' : 'not set';
    case 'not_empty':
      return isAr ? 'أي قيمة مسجلة' : 'any value set';
    case 'any':
    default:
      return list;
  }
}

function sentence(words: string): string {
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : words;
}

/**
 * A removable chip in the sheet: an older condition, or the saved view's "any one is enough". It is drawn as the list's
 * own active-filter chip (ListControls), so the same filter looks the same in both places, and a long line wraps.
 */
export function SheetNote({ text, onRemove, language }: { text: string; onRemove: () => void; language: StandardLanguage }) {
  return (
    <span className="standard-list-controls__active-chip self-start" data-sheet-note="">
      <span>{text}</span>
      <IconButton label={SHEET_TEXT[language].remove(text)} icon={<X />} onClick={onRemove} />
    </span>
  );
}

/** What an empty picker box says: «الكل», «أضف قيمة أخرى» once values are chosen, «استبدال بقيمة» over an older condition. */
export function pickerPlaceholder(plain: boolean, chosenCount: number, language: StandardLanguage): string {
  const t = SHEET_TEXT[language];
  if (!plain) return t.replace;
  return chosenCount ? t.addAnother : t.any;
}

/**
 * One field (K3 / BW-2): a heading, then its values as buttons (up to 7, P4.1) or a search picker (P4.2). The heading
 * names the picker (FF-UI-1), so its box shows only «الكل» (or what to do next): the field's name is said once.
 * A field with no values is not drawn.
 */
export function ConditionFilter({ fieldKey, label, condition, options, nameOf, onChange, language }: {
  fieldKey: FieldKey;
  label: string;
  condition: FieldCondition;
  /** The field's values; `NOT_SET` among them offers «غير محدد». */
  options: FilterOption[];
  nameOf: (value: string) => string;
  onChange: (next: FieldCondition) => void;
  language: StandardLanguage;
}) {
  const t = SHEET_TEXT[language];
  const headingId = useId();
  if (options.length === 0 && !conditionIsActive(condition)) return null;
  const plain = isPlainCondition(condition, fieldKey);
  const chosen = chosenValues(condition, fieldKey);
  const name = (value: string) => (value === NOT_SET ? t.notSet : nameOf(value));
  const choose = (after: string[]) => onChange(conditionFromChoice(chosen, after));
  return (
    <section className="flex flex-col gap-3" aria-label={label}>
      <h3 id={headingId} className="text-base font-bold text-brand-shade">{label}</h3>
      {!plain && (
        <SheetNote text={sentence(conditionWords(condition, nameOf, language))} onRemove={() => onChange(EMPTY_CONDITION)} language={language} />
      )}
      {options.length > 0 && (options.length <= 7 ? (
        <ChoiceButtons
          multiple
          label={label}
          options={options.map((o) => ({ value: o.value, label: o.label }))}
          value={chosen}
          onChange={choose}
        />
      ) : (
        <>
          <SearchPicker
            label={label}
            labelledBy={headingId}
            placeholder={pickerPlaceholder(plain, chosen.length, language)}
            options={options.filter((o) => !chosen.includes(o.value)).map((o) => ({ value: o.value, label: o.label, keywords: o.keywords }))}
            value=""
            onChange={(value) => choose([...chosen.filter((v) => v !== value), value])}
            recentKey={`sales-clients-filter-${fieldKey}`}
            searchPlaceholder={t.findValue}
          />
          {chosen.length > 0 && (
            <ul className="flex flex-wrap items-center gap-2" aria-label={label}>
              {chosen.map((value) => (
                <li key={value} className="inline-flex items-center gap-1">
                  <StatusChip tone="sand">{name(value)}</StatusChip>
                  <IconButton
                    label={t.remove(name(value))}
                    icon={<X />}
                    onClick={() => choose(chosen.filter((v) => v !== value))}
                  />
                </li>
              ))}
            </ul>
          )}
        </>
      ))}
    </section>
  );
}
