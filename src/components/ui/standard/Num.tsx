import type { ReactNode } from 'react';

/** A value that keeps its own direction. A riyal amount also takes the app's font, which draws the symbol (B6.2),
 *  also where a page's English text is still in the old one. */
export function Num({ children, className = '' }: { children: ReactNode; className?: string }) {
  const riyal = typeof children === 'string' && /^SAR\u00a0|ر\.س\u061c\u2069$/.test(children) ? 'riyal-amount' : '';
  return <bdi dir="auto" className={[riyal, className].filter(Boolean).join(' ') || undefined}>{children}</bdi>;
}
