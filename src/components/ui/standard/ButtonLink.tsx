/**
 * A link that looks like the standard button (directions, a phone number, an outside map): the same classes and inner
 * spans as `Button`, so the icon and words sit on one line and the tap height is the standard one. Use it only where
 * the action really is a link (an address or `tel:`); an action inside the app stays a `Button`.
 */
import type { AnchorHTMLAttributes, ReactNode } from 'react';
import './tokens.css';
import './Button.css';

export interface ButtonLinkProps extends AnchorHTMLAttributes<HTMLAnchorElement> {
  href: string;
  icon?: ReactNode;
  tone?: 'main' | 'secondary' | 'quiet';
  fullWidth?: boolean;
  /** Opens in a new tab (an outside address), with `noreferrer`. */
  outside?: boolean;
}

export function ButtonLink({ href, icon, tone = 'secondary', fullWidth = false, outside = false, className, children, ...props }: ButtonLinkProps) {
  const classes = ['standard-button', `standard-button--${tone}`, fullWidth && 'standard-button--full', 'no-underline', className].filter(Boolean).join(' ');
  return (
    <a {...props} href={href} className={classes} {...(outside ? { target: '_blank', rel: 'noreferrer' } : {})}>
      <span className="standard-button__content">
        {icon && <span className="standard-button__icon" aria-hidden="true">{icon}</span>}
        <span>{children}</span>
      </span>
    </a>
  );
}
