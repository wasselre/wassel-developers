import type { ReactNode } from 'react';

export function Num({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <bdi dir="auto" className={className || undefined}>{children}</bdi>;
}
