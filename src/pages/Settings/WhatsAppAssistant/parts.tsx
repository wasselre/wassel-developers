/** Small pieces of the assistant's settings screen, built from the standard components. */
import { useState, type ReactNode } from 'react';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { TextField } from '@/components/ui/standard/Field';
import { icons } from '@/components/ui/standard/icons';
import { cleanWords, MAX_RULE_WORDS } from '@/lib/whatsappAgent/rules';

export type T = (en: string, ar: string) => string;

/** One step of the assistant, top to bottom. */
export function StepCard({ step, id, title, hint, children }: { step?: number; id: string; title: string; hint: string; children: ReactNode }) {
  return <section className="wa-card" aria-labelledby={`${id}-title`} id={id}>
    <div className="wa-card__head">
      {step !== undefined && <span className="wa-card__step" aria-hidden="true">{step}</span>}
      <div className="wa-card__titles"><h2 id={`${id}-title`}>{title}</h2><p className="wa-card__hint">{hint}</p></div>
    </div>
    {children}
  </section>;
}

export function Group({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <div className="wa-group" role="group" aria-label={label}>
    <h3 className="wa-group__label">{label}</h3>
    {hint && <p className="wa-note">{hint}</p>}
    {children}
  </div>;
}

/**
 * A short list of words: the locked ones first (built in, never removed), then the company's own,
 * each removable, and a box to add one more. A word is a plain phrase, never a pattern.
 */
export function WordList({ t, label, words, locked = [], onChange, disabled, disabledReason }: {
  t: T; label: string; words: string[]; locked?: readonly string[]; onChange: (words: string[]) => void; disabled: boolean; disabledReason?: string;
}) {
  const [draft, setDraft] = useState('');
  const own = words.filter((w) => !locked.includes(w));
  const full = own.length >= MAX_RULE_WORDS;
  const add = () => {
    const next = cleanWords([...words, draft]);
    if (next.length !== words.length) onChange(next);
    setDraft('');
  };
  const addReason = disabled ? disabledReason : full ? t(`At most ${MAX_RULE_WORDS} words.`, `${MAX_RULE_WORDS} كلمة كحد أقصى.`) : !draft.trim() ? t('Type a word or phrase first.', 'اكتب كلمة أو عبارة أولاً.') : undefined;
  return <div className="wa-words">
    {(locked.length > 0 || own.length > 0) && <ul className="wa-words__chips" aria-label={label}>
      {locked.map((w) => <li key={`l-${w}`} className="wa-word wa-word--locked"><span aria-hidden="true">{icons.lock({ size: 14 })}</span><span className="wa-word__text">{w}</span><span className="standard-visually-hidden">{t('(built in, always on)', '(مدمجة، تعمل دائماً)')}</span></li>)}
      {own.map((w) => <li key={`o-${w}`} className="wa-word"><span className="wa-word__text">{w}</span>
        <IconButton label={t(`Remove ${w}`, `إزالة ${w}`)} icon={icons.close({ size: 18 })} disabled={disabled} onClick={() => onChange(words.filter((x) => x !== w))} /></li>)}
    </ul>}
    {/* Enter in the box adds the word: a form of its own, never the page's save. */}
    <form className="wa-words__add" onSubmit={(e) => { e.preventDefault(); if (!addReason) add(); }}>
      <TextField label={label} value={draft} maxLength={60} disabled={disabled} onChange={(v) => setDraft(v)} />
      <Button type="submit" tone="secondary" icon={icons.plus({ size: 20 })} disabledReason={addReason}>{t('Add', 'إضافة')}</Button>
    </form>
  </div>;
}

/** A whole number in a box; the draft keeps what was typed until it is a number. */
export function NumberField({ label, value, min, max, onChange, disabled, hint, suffix }: {
  label: string; value: number; min: number; max: number; onChange: (n: number) => void; disabled: boolean; hint?: string; suffix?: string;
}) {
  const [text, setText] = useState(String(value));
  const shown = Number(text) === value ? text : String(value);
  const out = !/^\d+$/.test(shown) || Number(shown) < min || Number(shown) > max;
  return <TextField label={label} value={shown} inputMode="numeric" dir="ltr" disabled={disabled} hint={hint} suffix={suffix}
    error={out ? `${min} – ${max}` : undefined}
    onChange={(v) => { const digits = v.replace(/[^\d]/g, '').slice(0, 9); setText(digits); if (digits) onChange(Number(digits)); }} />;
}
