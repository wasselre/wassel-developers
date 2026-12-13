/**
 * The Studio's cards and layouts, in the look of the WhatsApp settings (P13.K5, P13.S4): a white card with a thin border
 * and no shadow, 16 px between cards, 12 inside and 8 between small parts. Each piece holds layout only.
 */
import type { ReactNode } from 'react';
import { HelpButton } from '@/components/ui/standard/HelpButton';
import '@/components/ui/standard/tokens.css';
import './pieces.css';

const join = (...names: (string | false | undefined)[]) => names.filter(Boolean).join(' ');

export interface StudioCardProps {
  title?: ReactNode;
  /** The title's level: 2 is a section of the page (20 px), 3 a card inside one or in a grid (18 px, the default). */
  level?: 2 | 3;
  /** A lucide icon before the title. */
  icon?: ReactNode;
  /** The card's explanation, behind ⓘ beside the title (P13.S7.1). Warnings stay in the card, never here. */
  help?: { topic: string; text: ReactNode };
  /** A status chip and the card's own actions, at the end of the head (P13.S4.4). */
  tools?: ReactNode;
  /** The card's buttons. They stay at its foot, so in a StudioGrid row every card's buttons share one line. */
  foot?: ReactNode;
  children?: ReactNode;
  /** 24 px of padding instead of 16, for a settings card with fields. */
  roomy?: boolean;
  /** Names the card for screen readers when it has no title. */
  label?: string;
  className?: string;
}

export function StudioCard({ title, level = 3, icon, help, tools, foot, children, roomy, label, className }: StudioCardProps) {
  const Title = level === 2 ? 'h2' : 'h3';
  return (
    <section className={join('st-card', roomy && 'st-card--roomy', className)} aria-label={label}>
      {(title || tools || help) && (
        <div className="st-card__head">
          <div className="st-card__title">
            {icon && <span className="st-card__icon" aria-hidden="true">{icon}</span>}
            {title && <Title>{title}</Title>}
            {help && <HelpButton topic={help.topic}>{help.text}</HelpButton>}
          </div>
          {tools && <div className="st-card__tools">{tools}</div>}
        </div>
      )}
      {children}
      {foot && <div className="st-card__foot">{foot}</div>}
    </section>
  );
}

/** Two thirds and one third, side by side from a 1064 px screen (720 px of content beside the side menu); one column below that (P13.K1). */
export function StudioColumns({ main, side, stickySide, className }: {
  main: ReactNode;
  side: ReactNode;
  /** The side stays in view while the main column scrolls, such as a preview beside a long form. */
  stickySide?: boolean;
  className?: string;
}) {
  return (
    <div className={join('st-cols', className)}>
      <div className="st-cols__grid">
        <div className="st-stack">{main}</div>
        <div className={join('st-stack', stickySide && 'st-stack--sticky')}>{side}</div>
      </div>
    </div>
  );
}

/** Equal cards in rows, as many as fit; every card in a row is as tall as the tallest, with its foot on the same line. */
export function StudioGrid({ children, min = 'medium', label, className }: {
  children: ReactNode;
  /** The narrowest a card may be: small 200 px, medium 280 px, large 360 px. */
  min?: 'small' | 'medium' | 'large';
  label?: string;
  className?: string;
}) {
  return <div className={join('st-grid', min !== 'medium' && `st-grid--${min}`, className)} role={label ? 'group' : undefined} aria-label={label}>{children}</div>;
}

export interface StudioFact { label: string; value: ReactNode }
/** Labels with their values, in two columns where they fit (P13.S4.3). A fact with nothing to say is left out by the page. */
export function StudioFacts({ items, className }: { items: StudioFact[]; className?: string }) {
  if (!items.length) return null;
  return (
    <dl className={join('st-facts', className)}>
      {items.map((item) => <div key={item.label}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}
    </dl>
  );
}
