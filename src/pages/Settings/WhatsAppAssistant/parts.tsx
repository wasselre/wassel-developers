/** Small pieces of the assistant's settings screen, built from the standard components. */
import { useState, type ReactNode } from 'react';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { PhoneField, TextField, phoneIsComplete } from '@/components/ui/standard/Field';
import { normalizePhone, splitPhone } from '@/lib/phone';
import { icons } from '@/components/ui/standard/icons';
import { HelpButton } from '@/components/ui/standard/HelpButton';
import { cleanWords, MAX_RULE_WORDS, phraseOk } from '@/lib/whatsappAgent/rules';

export type T = (en: string, ar: string) => string;

/** One step of the assistant, top to bottom. */
export function StepCard({ step, id, title, hint, children }: { step?: number; id: string; title: string; hint: string; children: ReactNode }) {
  return <section className="wa-assistant-card" aria-labelledby={`${id}-title`} id={id}>
    <div className="wa-assistant-card__head">
      {step !== undefined && <span className="wa-assistant-card__step" aria-hidden="true">{step}</span>}
      <div className="wa-assistant-card__titles"><h2 id={`${id}-title`}>{title}</h2><p className="wa-assistant-card__hint">{hint}</p></div>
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
 * each removable, and a box to add one more. A word is a plain phrase, never a pattern. `anywhere`
 * lists match a word wherever it stands as a whole word, so they need three letters or two words.
 */
export function WordList({ t, label, heading, words, locked = [], anywhere = false, onChange, disabled, disabledReason }: {
  t: T; label: string; heading?: string; words: string[]; locked?: readonly string[]; anywhere?: boolean; onChange: (words: string[]) => void; disabled: boolean; disabledReason?: string;
}) {
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const own = words.filter((w) => !locked.includes(w));
  const full = own.length >= MAX_RULE_WORDS;
  const add = () => {
    const word = draft.trim();
    if (!word) { setError(t('Type a word or phrase first.', 'اكتب كلمة أو عبارة أولاً.')); return; }
    if (anywhere && !phraseOk(word)) { setError(t('Too short: a word you add needs at least three letters, or two words, or it would match too much.', 'قصيرة: الكلمة المضافة تحتاج ثلاثة أحرف على الأقل أو كلمتين، وإلا طابقت أكثر مما تريد.')); return; }
    const next = cleanWords([...words, word]);
    // A built-in word is already on, so adding it leaves nothing to save.
    if (!locked.includes(word) && next.length !== words.length) onChange(next);
    setDraft(''); setError('');
  };
  const addReason = disabled ? disabledReason : full ? t(`At most ${MAX_RULE_WORDS} words.`, `${MAX_RULE_WORDS} كلمة كحد أقصى.`) : undefined;
  return <div className="wa-words">
    {heading && <p className="wa-words__heading">{heading}</p>}
    {(locked.length > 0 || own.length > 0) && <ul className="wa-words__chips" aria-label={heading ?? label}>
      {locked.map((w) => <li key={`l-${w}`} className="wa-word wa-word--locked"><span aria-hidden="true">{icons.lock({ size: 14 })}</span><span className="wa-word__text">{w}</span><span className="standard-visually-hidden">{t('(built in, always on)', '(مدمجة، تعمل دائماً)')}</span></li>)}
      {own.map((w) => <li key={`o-${w}`} className="wa-word"><span className="wa-word__text">{w}</span>
        <IconButton label={t(`Remove ${w}`, `إزالة ${w}`)} icon={icons.close({ size: 18 })} disabled={disabled} onClick={() => onChange(words.filter((x) => x !== w))} /></li>)}
    </ul>}
    {anywhere && <p className="wa-note">{t('Matched as a whole word: «stop» does not match «stopped».', 'تُطابق ككلمة كاملة: «وقف» لا تطابق «موقف».')}</p>}
    {/* Enter in the box adds the word: a form of its own, never the page's save. */}
    <form className="wa-words__add" onSubmit={(e) => { e.preventDefault(); if (!addReason) add(); }}>
      <TextField label={label} value={draft} maxLength={60} disabled={disabled} onChange={(v) => { setDraft(v); if (error) setError(''); }} />
      <Button type="submit" tone="secondary" icon={icons.plus({ size: 20 })} disabledReason={addReason}>{t('Add', 'إضافة')}</Button>
    </form>
    {error && <p role="alert" className="wa-problem">{error}</p>}
  </div>;
}

/**
 * A test number the same way for every country (head review, 12 Dec 2026): international, the country code, then the
 * number in groups from its end ("+966 50 000 0001", "+962 70 000 0000").
 */
export function testPhoneLabel(e164: string): string {
  const { code, rest } = splitPhone(e164);
  const digits = rest.replace(/\D/g, '');
  if (!digits) return e164;
  const groups: string[] = [];
  let left = digits;
  for (const size of [4, digits.length > 8 ? 3 : 4]) {
    if (left.length <= size) break;
    groups.unshift(left.slice(-size));
    left = left.slice(0, -size);
  }
  return [code, left, ...groups].join(' ');
}

/** The server keeps at most this many test numbers, each "+" and 8 to 15 digits. */
export const MAX_TEST_PHONES = 100;
const E164 = /^\+[1-9]\d{7,14}$/;

/**
 * Test numbers (owner review, 12 Dec 2026: no free-text box): pick the country, type the number, press «إضافة»; each
 * number becomes a chip with its remove button. A number is checked before it is added, so nothing wrong is saved.
 */
export function TestNumbers({ t, phones, onChange, disabled, disabledReason }: {
  t: T; phones: string[]; onChange: (phones: string[]) => void; disabled: boolean; disabledReason?: string;
}) {
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const full = phones.length >= MAX_TEST_PHONES;
  const add = () => {
    const number = normalizePhone(draft) ?? draft;
    if (!draft.replace(/\D/g, '')) { setError(t('Type the number first.', 'اكتب الرقم أولاً.')); return; }
    if (!phoneIsComplete(draft) || !E164.test(number)) { setError(t('This number is not complete: check the country and the digits.', 'الرقم غير مكتمل: تأكد من الدولة والأرقام.')); return; }
    if (phones.includes(number)) { setError(t('This number is already in the list.', 'هذا الرقم موجود في القائمة.')); return; }
    onChange([...phones, number]);
    setDraft(''); setError('');
  };
  const addReason = disabled ? disabledReason : full ? t(`At most ${MAX_TEST_PHONES} numbers.`, `${MAX_TEST_PHONES} رقم كحد أقصى.`) : undefined;
  return <div className="wa-words wa-phones">
    {phones.length > 0
      ? <ul className="wa-words__chips" aria-label={t('Test numbers', 'أرقام التجربة')}>
        {phones.map((n) => <li key={n} className="wa-word"><span className="wa-word__text" dir="ltr"><bdi>{testPhoneLabel(n)}</bdi></span>
          <IconButton label={t(`Remove ${n}`, `إزالة ${n}`)} icon={icons.close({ size: 18 })} disabled={disabled} onClick={() => onChange(phones.filter((x) => x !== n))} /></li>)}
      </ul>
      : <p className="wa-problem">{t('No test number yet: in test mode the assistant answers nobody.', 'لا يوجد رقم تجربة بعد: في وضع التجربة لن يرد المساعد على أحد.')}</p>}
    {/* Enter in the box adds the number: a form of its own, never the page's save. */}
    <form className="wa-words__add wa-phones__add" onSubmit={(e) => { e.preventDefault(); if (!addReason) add(); }}>
      <PhoneField label={t('New number', 'رقم جديد')} value={draft} disabled={disabled} onChange={(v) => { setDraft(v); if (error) setError(''); }} />
      <Button type="submit" tone="secondary" icon={icons.plus({ size: 20 })} disabledReason={addReason}>{t('Add', 'إضافة')}</Button>
    </form>
    {error && <p role="alert" className="wa-problem">{error}</p>}
  </div>;
}

/** A whole number in a box; the draft keeps what was typed, and a problem shows in words after leaving the box (P7.4). */
export function NumberField({ t, label, value, min, max, onChange, disabled, hint, prefix, suffix }: {
  t: T; label: string; value: number; min: number; max: number; onChange: (n: number) => void; disabled: boolean; hint?: string; prefix?: string; suffix?: string;
}) {
  const [text, setText] = useState(String(value));
  const [left, setLeft] = useState(false);
  const shown = Number(text) === value ? text : String(value);
  const out = !/^\d+$/.test(shown) || Number(shown) < min || Number(shown) > max;
  return <TextField label={label} value={shown} inputMode="numeric" dir="ltr" disabled={disabled} hint={hint} prefix={prefix} suffix={suffix}
    error={left && out ? t(`Write a whole number from ${min} to ${max}.`, `اكتب رقماً صحيحاً من ${min} إلى ${max}.`) : undefined}
    onBlur={() => setLeft(true)}
    onChange={(v) => { const digits = v.replace(/[^\d]/g, '').slice(0, 9); setText(digits); if (digits) onChange(Number(digits)); }} />;
}

/**
 * v2 (9 Dec 2026, owner review): a compact settings card (P13.K5): a title, its explanation behind ⓘ (P13.S7.1),
 * then one row per setting.
 */
export function SettingsCard({ id, title, help, children }: { id: string; title: string; help?: ReactNode; children: ReactNode }) {
  return <section className="wa-assistant-card wa-assistant-card--compact" aria-labelledby={`${id}-title`} id={id}>
    <div className="wa-assistant-card__head"><h2 id={`${id}-title`}>{title}</h2>{help && <HelpButton topic={title}>{help}</HelpButton>}</div>
    {children}
  </section>;
}

/** One setting on one row: its name (and a few words under it), then its control (P13.K5, L7.2). */
export function SettingRow({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <div className="wa-setting">
    <div className="wa-setting__text"><span className="wa-setting__label">{label}</span>{hint && <span className="wa-note">{hint}</span>}</div>
    <div className="wa-setting__control">{children}</div>
  </div>;
}

/** Details that stay on the page but folded (P13.S8.1): a quiet button that opens them in place. */
export function More({ label, openLabel, children }: { label: string; openLabel: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return <div className="wa-more">
    <Button tone="quiet" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? openLabel : label}</Button>
    {open && <div className="wa-more__body">{children}</div>}
  </div>;
}
