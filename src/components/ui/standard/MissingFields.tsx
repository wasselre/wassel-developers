import { ArrowLeft, ArrowRight, CircleAlert } from 'lucide-react';
import { Overlay } from './Overlay';
import { useStandardLanguage } from './language';
import './tokens.css';
import './MissingFields.css';

export interface MissingField {
  /** The id of the box to jump to (its input, picker or group). */
  id: string;
  label: string;
  /** The part of the form it is in («Owner», «Unit 2»). */
  where?: string;
}

/**
 * What a save still needs, listed in one pop-up (owner decision 6 Dec 2026: no asterisks; the save says what is missing).
 * Each line jumps to its box: the pop-up closes, the page scrolls to the box, focuses it and marks it until it is filled.
 */
export function MissingFields({ items, onClose, title }: { items: readonly MissingField[]; onClose: () => void; title?: string }) {
  const ar = useStandardLanguage() === 'ar';
  const Arrow = ar ? ArrowLeft : ArrowRight;
  const go = (id: string) => {
    onClose();
    // After the pop-up has closed and given focus back, move to the box.
    window.setTimeout(() => jumpToField(id), 220);
  };
  return (
    <Overlay open={items.length > 0} onClose={onClose} title={title ?? (ar ? 'بقيت تفاصيل مطلوبة' : 'Some details are still needed')}
      primary={items[0] ? { label: ar ? 'الذهاب إلى أولها' : 'Go to the first one', onClick: () => go(items[0]!.id) } : undefined}>
      <p className="standard-missing-fields__lead">
        {ar ? `لم يُحفظ ولم يُرسل شيء بعد. أكمل ${items.length === 1 ? 'هذا الحقل' : `هذه الحقول (${items.length})`} ثم أعد المحاولة؛ ما كتبته باقٍ.` : `Nothing was saved or sent yet. Fill ${items.length === 1 ? 'this box' : `these ${items.length} boxes`}, then try again; what you typed is kept.`}
      </p>
      <ul className="standard-missing-fields__list">
        {items.map((item) => (
          <li key={item.id}>
            <button type="button" className="standard-missing-fields__item" onClick={() => go(item.id)}>
              <CircleAlert aria-hidden="true" />
              <span className="standard-missing-fields__text"><span>{item.label}</span>{item.where && <small>{item.where}</small>}</span>
              <Arrow aria-hidden="true" className="standard-missing-fields__go" />
            </button>
          </li>
        ))}
      </ul>
    </Overlay>
  );
}

/** Scrolls a box into view, focuses its first control and marks it (data-flagged) until the person changes it. */
export function jumpToField(id: string) {
  const box = document.getElementById(id);
  if (!box) return;
  const holder = (box.closest('[data-field-holder]') as HTMLElement | null) ?? box;
  holder.scrollIntoView({ block: 'center', behavior: 'smooth' });
  holder.setAttribute('data-flagged', 'true');
  const control = box.matches('input,textarea,button') ? box : box.querySelector<HTMLElement>('input,textarea,button:not([disabled])');
  (control as HTMLElement | null)?.focus({ preventScroll: true });
  const clear = () => { holder.removeAttribute('data-flagged'); holder.removeEventListener('input', clear); holder.removeEventListener('click', clear); };
  holder.addEventListener('input', clear);
  holder.addEventListener('click', clear);
}
