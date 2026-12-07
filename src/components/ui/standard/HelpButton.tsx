import { useState, type ReactNode } from 'react';
import { Info } from 'lucide-react';
import { IconButton } from './Button';
import { Overlay } from './Overlay';
import { useStandardLanguage } from './language';
import './tokens.css';
import './HelpButton.css';

/**
 * P13.S7.1 (owner approved 7 Dec 2026): a page's or card's explanation sits behind an ⓘ button beside its title, never
 * in a card or a whole sentence row. The button is named for what it explains («شرح الإقفال الشهري»); the explanation
 * opens in the standard pop-up, a sheet on a phone. Text that decides what is allowed, or a warning that applies now,
 * stays on the page as one compact line instead (P13.S7.4), and a greyed action's reason stays beside it (P13.S7.2).
 */
export interface HelpButtonProps {
  /** What it explains, as the pop-up's title: the page's or card's name («الإقفال الشهري»). */
  topic: string;
  /** The explanation: a short paragraph or two, or a short list. */
  children: ReactNode;
  className?: string;
}

export function HelpButton({ topic, children, className = '' }: HelpButtonProps) {
  const language = useStandardLanguage();
  const [open, setOpen] = useState(false);
  return (
    <>
      <IconButton
        label={language === 'ar' ? `شرح ${topic}` : `About ${topic}`}
        icon={<Info />}
        className={`standard-help-button ${className}`.trim()}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      />
      <Overlay open={open} onClose={() => setOpen(false)} title={topic} phonePresentation="sheet">
        <div className="standard-help-button__text">{children}</div>
      </Overlay>
    </>
  );
}
