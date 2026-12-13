import type { ReactNode } from 'react';

/** A value that keeps its own direction. An English riyal amount also takes the app's font, which draws the symbol (B6.2),
 *  on the few pages whose English text is still in the old one. */
export function Num({ children, className = '' }: { children: ReactNode; className?: string }) {
  const riyal = typeof children === 'string' && children.startsWith('SAR\u00a0') ? 'riyal-amount' : '';
  return <bdi dir="auto" className={[riyal, className].filter(Boolean).join(' ') || undefined}>{children}</bdi>;
}
