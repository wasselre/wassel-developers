import type { ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import { serviceOn } from '@/lib/services';

/** A page that only works through one /api path: while the path is off, an old link lands on the home page. */
export default function RequireService({ path, children }: { path: string; children: ReactNode }) {
  return serviceOn(path) ? <>{children}</> : <Navigate to="/" replace />;
}
