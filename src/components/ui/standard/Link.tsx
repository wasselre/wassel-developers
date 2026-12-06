/**
 * Owner UI rule 7 (6 Dec 2026): links and breadcrumbs use colour and weight with a hover background, never an
 * underline. Use `StandardLink` for an in-app route, or put `standardLinkClass` on an `<a>` or a link-like `<button>`.
 */
import { forwardRef } from 'react';
import { Link, type LinkProps } from 'react-router-dom';
import './tokens.css';
import './Link.css';

export const standardLinkClass = 'standard-link';

export function standardLinkClassName(className?: string, tap = false): string {
  return [standardLinkClass, tap ? 'standard-link--tap' : '', className ?? ''].filter(Boolean).join(' ');
}

export interface StandardLinkProps extends LinkProps {
  /** Give a bare inline link the standard tap height (40 px computer, 44 px phone). */
  tap?: boolean;
}

export const StandardLink = forwardRef<HTMLAnchorElement, StandardLinkProps>(function StandardLink({ tap, className, ...props }, ref) {
  return <Link ref={ref} {...props} className={standardLinkClassName(typeof className === 'string' ? className : undefined, tap)} />;
});
