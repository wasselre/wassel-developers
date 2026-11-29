import type { FrameBadge } from './frameLinks';

/** A menu item's count: the number is shown, its meaning is read out ("New: 2"). Sand with earth text (B1.3). */
export function MenuBadge({ badge }: { badge: FrameBadge }) {
  return (
    <span className="standard-menu-badge">
      <span aria-hidden="true">{badge.text}</span>
      <span className="sr-only">{badge.label}</span>
    </span>
  );
}
