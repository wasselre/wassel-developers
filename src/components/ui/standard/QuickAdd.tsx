/**
 * Rule A (owner decision 6 Dec 2026): a field that points to a record searches first, and when the record is missing it
 * is added from the field itself. SearchPicker offers «إضافة … جديد «النص»», opens this short form inside its own panel
 * (never a pop-up over a pop-up, P3.6), and on save selects the new record and closes: the person is back in their form
 * with everything they typed still there.
 *
 * The form asks only what that record type requires. Before saving it shows records that look like the same one, with a
 * button to choose the existing record instead of making a copy. Whether the person may add the record is the record
 * type's own create permission; the browser only hides the button, the server refuses the save.
 */
import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { Button } from './Button';
import { RevealedFailureBanner } from './FailureBanner';
import { StandardFieldGroup, useStandardForm, type StandardFormHandle } from './Field';
import { standardDirection, useStandardLanguage } from './language';
import type { SearchOption } from './SearchPicker';
import { userFacingMessage } from './UserFacingError';
import './tokens.css';
import './QuickAdd.css';

export interface QuickAddContext {
  /** What the person typed in the search box, to fill in the matching box (a number goes to the mobile, a name to the name). */
  query: string;
  /** The record is saved: the picker selects it and closes. */
  done: (option: SearchOption) => void;
  /** Back to the search results, keeping what was typed in the search box. */
  back: () => void;
  /** The short form's own draft, kept by the picker while its panel is closed; read it on mount, write it on change. */
  draft?: { current: unknown };
}

export interface QuickAddConfig {
  /** The add button, without the typed text: «إضافة مالك جديد» / "Add new owner". */
  addLabel: string;
  /** May the signed-in person create this record type? The server checks again on save. */
  allowed: boolean;
  /** When not allowed: who can add it (W7). Shown in place of the button. */
  deniedReason?: string;
  /** The short form, drawn inside the picker's own panel. */
  form: (context: QuickAddContext) => ReactNode;
}

/** A record that looks like the one being added. */
export interface QuickAddMatch {
  option: SearchOption;
  /** Why it looks the same: «نفس رقم الجوال». */
  reason?: string;
  /** Visible but not choosable, with the reason (another person's record the role cannot use). */
  unavailable?: string;
}

/** «الجوال» when the typed text is a phone number, «الاسم» otherwise: where the typed text goes. */
export function typedKind(query: string): 'phone' | 'number' | 'text' {
  const latin = query.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 1632)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 1776)).trim();
  const digits = latin.replace(/[\s+()-]/g, '');
  if (/^\d+$/.test(digits) && /^(?:\+?966|0?5)/.test(digits) && digits.length >= 6) return 'phone';
  if (/^\d+$/.test(digits)) return 'number';
  return 'text';
}

export interface QuickAddFormProps {
  /** «مالك جديد» */
  title: string;
  /** One line under the title: where the record goes («يُضاف إلى الأشخاص ويُختار في الاتفاقية»). */
  description?: string;
  backLabel?: string;
  onBack: () => void;
  /** «إضافة المالك واختياره» */
  saveLabel: string;
  /**
   * Saves the record. Returns the option to select, or matches to show first (the save does not happen); a thrown
   * UserFacingError's message is shown in the failure banner. `confirmed` is true after the person chose to add anyway.
   */
  onSave: (confirmed: boolean) => Promise<SearchOption | { matches: QuickAddMatch[] }>;
  onDone: (option: SearchOption) => void;
  /** «يوجد شخص بنفس رقم الجوال أو الهوية» */
  matchesTitle?: string;
  /** Set when the person may still add a new record beside the matches (names alike); leave it out where the server
   *  refuses a copy (same phone or identity number), so the only way on is to choose the existing record. */
  addAnywayLabel?: string;
  /** Extra boxes the add-anyway path needs (the reason the existing record is not the same one). */
  addAnywayFields?: ReactNode;
  /** A form handle when the caller needs it (default: one of its own). */
  form?: StandardFormHandle;
  children: ReactNode;
}

export function QuickAddForm({
  title,
  description,
  backLabel,
  onBack,
  saveLabel,
  onSave,
  onDone,
  matchesTitle,
  addAnywayLabel,
  addAnywayFields,
  form: suppliedForm,
  children,
}: QuickAddFormProps) {
  const language = useStandardLanguage();
  const ownForm = useStandardForm();
  const form = suppliedForm ?? ownForm;
  const titleId = useId();
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  const [matches, setMatches] = useState<QuickAddMatch[] | null>(null);
  const attempts = useRef(0);
  const once = useRef(false);
  const section = useRef<HTMLElement>(null);
  const ar = language === 'ar';

  const save = async (confirmed = false) => {
    if (once.current) return;
    if (!form.check()) {
      // Focus lands on the first wrong box before its error line is drawn; once it is, bring the whole field (box and
      // error) into view so the sticky action row does not cover the error (P5.4).
      requestAnimationFrame(() => {
        const wrong = section.current?.querySelector('[aria-invalid="true"]');
        wrong?.closest('.standard-field, .standard-select-field')?.scrollIntoView({ block: 'nearest' });
      });
      return;
    }
    once.current = true;
    setSaving(true);
    setFailure(null);
    try {
      const result = await onSave(confirmed);
      if ('matches' in result) {
        setMatches(result.matches);
        return;
      }
      onDone(result);
    } catch (reason) {
      setFailure({
        attempt: ++attempts.current,
        message: userFacingMessage(reason, ar
          ? 'لم تتم الإضافة. ما كتبته ما زال هنا، ويمكنك إعادة المحاولة.'
          : 'Could not add it. What you typed is still here; you can try again.'),
      });
    } finally {
      once.current = false;
      setSaving(false);
    }
  };

  // Enter in a box saves this short form, never the form around the picker.
  const keydown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Enter' || event.defaultPrevented) return;
    const target = event.target as HTMLElement;
    if (target.tagName === 'TEXTAREA' || target.tagName === 'BUTTON') return;
    event.preventDefault();
    event.stopPropagation();
    if (target.tagName === 'INPUT') void save(Boolean(matches?.length && addAnywayLabel));
  };

  const BackIcon = standardDirection(language) === 'rtl' ? ArrowRight : ArrowLeft;
  return (
    <section ref={section} className="standard-quick-add" aria-labelledby={titleId} dir={standardDirection(language)} onKeyDown={keydown}>
      <Button tone="quiet" icon={<BackIcon />} className="standard-quick-add__back" onClick={onBack} disabled={saving}>
        {backLabel ?? (ar ? 'رجوع إلى نتائج البحث' : 'Back to the search results')}
      </Button>
      <h3 id={titleId} className="standard-quick-add__title">{title}</h3>
      {description && <p className="standard-quick-add__description">{description}</p>}
      {failure && (
        <RevealedFailureBanner
          message={failure.message}
          attempt={failure.attempt}
          onRetry={() => save(Boolean(matches?.length && addAnywayLabel))}
          onClose={() => setFailure(null)}
        />
      )}
      <StandardFieldGroup form={form} className="standard-quick-add__fields">
        {children}
        {matches && matches.length > 0 && addAnywayLabel && addAnywayFields}
      </StandardFieldGroup>
      {matches && matches.length > 0 && (
        <div className="standard-quick-add__matches" role="status">
          <p className="standard-quick-add__matches-title">{matchesTitle ?? (ar ? 'يوجد سجل مشابه' : 'A similar record exists')}</p>
          <ul>
            {matches.map((match) => (
              <li key={match.option.value}>
                <span className="standard-quick-add__match-text">
                  <bdi>{match.option.label}</bdi>
                  {(match.option.description || match.reason) && <small>{[match.option.description, match.reason].filter(Boolean).join(' · ')}</small>}
                  {match.unavailable && <small>{match.unavailable}</small>}
                </span>
                {!match.unavailable && (
                  <Button tone="secondary" disabled={saving} onClick={() => onDone(match.option)}>
                    {ar ? `اختيار ${match.option.label}` : `Choose ${match.option.label}`}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {matches && matches.length === 0 && (
        <p className="standard-quick-add__description" role="status">{ar ? 'لا يوجد سجل مشابه.' : 'No similar record.'}</p>
      )}
      <div className="standard-quick-add__actions">
        {/* With matches and no add-anyway path, saving again checks again: it goes through once the boxes no longer
            match an existing record (the person corrected a mistyped number). */}
        <Button busy={saving} onClick={() => save(Boolean(matches?.length && addAnywayLabel))}>
          {matches && matches.length > 0 && addAnywayLabel ? addAnywayLabel : saveLabel}
        </Button>
        <Button tone="quiet" disabled={saving} onClick={onBack}>{ar ? 'إلغاء' : 'Cancel'}</Button>
      </div>
    </section>
  );
}
